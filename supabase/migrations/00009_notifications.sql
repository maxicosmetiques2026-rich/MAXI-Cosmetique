-- =====================================================================
-- 00009 Notifications : historique, niveaux, préférences, envoi automatique
-- =====================================================================
-- Deux chemins, comme WhatsApp :
--   * les messages du chat : notification push directe (le compteur de non-lus
--     de la messagerie sert d'historique) ;
--   * tout le reste (transferts, alertes de stock, puis instructions, demandes,
--     commandes...) : une ligne dans « notifications » par destinataire, qui
--     sert d'historique dans l'app ET déclenche la notification push.
-- L'envoi part de la base elle-même (pg_net) : aucun webhook à configurer à la main.

create type public.categorie_notification as enum
  ('message','annonce','instruction','demande','transfert','stock','commande','emploi','concours','rappel','compte');
create type public.niveau_notification as enum ('information','important','urgent');

create table public.notifications (
  id              bigint generated always as identity primary key,
  destinataire_id uuid not null references public.profils(id) on delete cascade,
  categorie       public.categorie_notification not null,
  niveau          public.niveau_notification not null default 'information',
  titre           text not null check (length(titre) between 1 and 120),
  corps           text not null default '' check (length(corps) <= 300),
  -- Lien toujours interne à l'app : jamais une adresse extérieure.
  lien            text not null default '/' check (lien = '/' or lien ~ '^/[A-Za-z0-9]'),
  groupe          text check (length(groupe) <= 120),
  cree_le         timestamptz not null default now(),
  lu_le           timestamptz,
  archive_le      timestamptz
);
create index on public.notifications (destinataire_id, cree_le desc);

-- Préférences : aperçu du contenu (téléphone posé sur le comptoir) et catégories
-- dont on ne veut pas de notification push. L'historique, lui, reste complet.
create table public.preferences_notifications (
  profil_id          uuid primary key references public.profils(id) on delete cascade,
  apercu             boolean not null default true,
  categories_muettes public.categorie_notification[] not null default '{}',
  maj_le             timestamptz not null default now()
);

alter table public.notifications             enable row level security;
alter table public.preferences_notifications enable row level security;

create policy notifications_lecture on public.notifications for select to authenticated
  using (destinataire_id = (select auth.uid()) and public.est_actif());
create policy preferences_lecture on public.preferences_notifications for select to authenticated
  using (profil_id = (select auth.uid()));

revoke all on public.notifications, public.preferences_notifications from anon;
grant select on public.notifications, public.preferences_notifications to authenticated;

-- ---------------------------------------------------------------------
-- Réglages serveur, hors de l'API : schéma « prive », inaccessible aux clients.
-- ---------------------------------------------------------------------
create schema prive;
revoke all on schema prive from public, anon, authenticated;
create table prive.reglages (
  nom     text primary key,
  valeur  text not null,
  maj_le  timestamptz not null default now()
);
revoke all on prive.reglages from public, anon, authenticated;
-- Secret partagé entre la base et la fonction envoyer-push, tiré au hasard ici :
-- personne n'a besoin de le connaître ni de le recopier.
insert into prive.reglages (nom, valeur) values ('secret_push', gen_random_uuid()::text || gen_random_uuid()::text);

-- ---------------------------------------------------------------------
-- Destinataires types
-- ---------------------------------------------------------------------
-- Ceux qui décident pour une boutique : ses gérants et les responsables de son enseigne.
create function public.responsables_boutique(b uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.id), '{}') from public.profils p
    join public.boutiques bo on bo.id = b
   where p.actif and ((p.role = 'gerant' and p.boutique_id = b)
                   or (p.role = 'responsable_enseigne' and p.enseigne_id = bo.enseigne_id))
$$;

-- Toute l'équipe d'une boutique, plus ses responsables.
create function public.equipe_boutique(b uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select p.id as x from public.profils p where p.actif and p.boutique_id = b
    union all select unnest(public.responsables_boutique(b))
  ) t
$$;

-- Crée une notification par destinataire actif, sauf pour l'auteur de l'action.
create function public.notifier(
  p_destinataires uuid[], p_categorie public.categorie_notification, p_niveau public.niveau_notification,
  p_titre text, p_corps text, p_lien text, p_groupe text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  insert into public.notifications (destinataire_id, categorie, niveau, titre, corps, lien, groupe)
  select distinct p.id, p_categorie, p_niveau, left(p_titre, 120), left(coalesce(p_corps, ''), 300), coalesce(p_lien, '/'), left(p_groupe, 120)
    from public.profils p
   where p.id = any (p_destinataires) and p.actif
     and p.id is distinct from (select auth.uid());
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------------------------------------------------------------------
-- Envoi push : la base appelle la fonction envoyer-push (pg_net, asynchrone).
-- Sans pg_net ou sans adresse configurée, rien ne se passe : l'historique
-- reste enregistré. Une panne réseau ne bloque jamais un message ni une vente.
-- ---------------------------------------------------------------------
create function public.declencher_push(p_table text, p_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  if not exists (select 1 from pg_proc f join pg_namespace n on n.oid = f.pronamespace
                  where n.nspname = 'net' and f.proname = 'http_post') then
    return;
  end if;
  select valeur into v_url    from prive.reglages where nom = 'url_envoyer_push';
  select valeur into v_secret from prive.reglages where nom = 'secret_push';
  if v_url is null or v_secret is null then return; end if;
  -- Seuls la table et l'identifiant partent : aucun contenu de message dans la file réseau.
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
    using v_url, jsonb_build_object('table', p_table, 'id', p_id),
          jsonb_build_object('Content-Type', 'application/json', 'x-secret-webhook', v_secret);
exception when others then
  raise warning 'Notification push non envoyée : %', sqlerrm;
end $$;

create function public.push_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.supprime_le is null then perform public.declencher_push('messages', new.id::text); end if;
  return new;
end $$;
create trigger message_push after insert on public.messages
  for each row execute function public.push_message();

create function public.push_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.declencher_push('notifications', new.id::text);
  return new;
end $$;
create trigger notification_push after insert on public.notifications
  for each row execute function public.push_notification();

-- ---------------------------------------------------------------------
-- Événements métier -> notifications
-- ---------------------------------------------------------------------
create function public.notifier_transfert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_src text; v_dst text; v_n text := 'n° ' || new.numero; v_lien text := '/transferts/' || new.id;
begin
  if tg_op = 'UPDATE' and old.statut = new.statut then return new; end if;
  select nom into v_src from public.boutiques where id = new.source_id;
  select nom into v_dst from public.boutiques where id = new.destination_id;
  case new.statut
    when 'demande' then perform public.notifier(public.responsables_boutique(new.source_id), 'transfert', 'important',
      'Nouvelle demande de transfert', v_dst || ' vous demande des produits (' || v_n || ')', v_lien, v_lien);
    when 'expedie' then perform public.notifier(public.equipe_boutique(new.destination_id), 'transfert', 'information',
      'Transfert en route', v_src || ' a expédié votre demande ' || v_n, v_lien, v_lien);
    when 'refuse'  then perform public.notifier(public.responsables_boutique(new.destination_id) || new.demande_par, 'transfert', 'important',
      'Demande refusée', v_src || ' a refusé la demande ' || v_n || coalesce(' : ' || new.motif_refus, ''), v_lien, v_lien);
    when 'annule'  then perform public.notifier(public.responsables_boutique(new.source_id), 'transfert', 'information',
      'Demande annulée', v_dst || ' a annulé la demande ' || v_n, v_lien, v_lien);
    when 'recu'    then perform public.notifier(public.responsables_boutique(new.source_id), 'transfert', 'information',
      'Transfert reçu', v_dst || ' a bien reçu le transfert ' || v_n, v_lien, v_lien);
  end case;
  return new;
end $$;
create trigger transfert_notification after insert or update of statut on public.transferts
  for each row execute function public.notifier_transfert();

-- Alerte de stock : une seule fois, au moment où le seuil est franchi
-- (pas à chaque vente suivante), et à la rupture.
create function public.alerter_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_produit text; v_boutique text; v_rupture boolean;
begin
  v_rupture := old.quantite > 0 and new.quantite <= 0;
  if not v_rupture and not (new.seuil_alerte > 0 and old.quantite > new.seuil_alerte and new.quantite <= new.seuil_alerte) then
    return new;
  end if;
  select nom || coalesce(' ' || variante, '') into v_produit from public.produits where id = new.produit_id;
  select nom into v_boutique from public.boutiques where id = new.boutique_id;
  perform public.notifier(public.responsables_boutique(new.boutique_id), 'stock', 'important',
    case when v_rupture then 'Rupture de stock' else 'Stock bas' end,
    v_produit || ' : ' || greatest(new.quantite, 0) || ' restant(s) à ' || v_boutique,
    '/stock/' || new.produit_id, 'stock:' || new.boutique_id || ':' || new.produit_id);
  return new;
end $$;
create trigger stock_alerte after update of quantite on public.stocks
  for each row execute function public.alerter_stock();

-- ---------------------------------------------------------------------
-- RPC de l'app
-- ---------------------------------------------------------------------
create function public.marquer_notifications_lues(p_ids bigint[] default null) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update public.notifications set lu_le = now()
   where destinataire_id = (select auth.uid()) and lu_le is null
     and (p_ids is null or id = any (p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.archiver_notifications(p_ids bigint[]) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update public.notifications set archive_le = now(), lu_le = coalesce(lu_le, now())
   where destinataire_id = (select auth.uid()) and archive_le is null and id = any (p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.nb_notifications_non_lues() returns int
language sql stable security invoker set search_path = '' as $$
  select count(*)::int from public.notifications
   where destinataire_id = (select auth.uid()) and lu_le is null and archive_le is null
$$;

create function public.definir_preferences_notifications(p_apercu boolean, p_categories_muettes public.categorie_notification[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_actif() then raise exception 'Compte inactif' using errcode = '42501'; end if;
  insert into public.preferences_notifications (profil_id, apercu, categories_muettes, maj_le)
  values ((select auth.uid()), coalesce(p_apercu, true), coalesce(p_categories_muettes, '{}'), now())
  on conflict (profil_id) do update
    set apercu = excluded.apercu, categories_muettes = excluded.categories_muettes, maj_le = now();
end $$;

-- ---------------------------------------------------------------------
-- Clés VAPID (signature des notifications push) : générées une fois par la
-- fonction envoyer-push et gardées ici. La clé privée ne sort jamais du serveur ;
-- l'app lit la clé publique, qui n'a rien de secret.
-- ---------------------------------------------------------------------
create function public.cle_publique_push() returns text
language sql stable security definer set search_path = '' as $$
  select valeur from prive.reglages where nom = 'vapid_publique'
$$;

create function public.cles_vapid() returns table (publique text, privee text)
language sql stable security definer set search_path = '' as $$
  select (select valeur from prive.reglages where nom = 'vapid_publique'),
         (select valeur from prive.reglages where nom = 'vapid_privee')
$$;

-- Première génération seulement : si deux envois simultanés génèrent chacun une
-- paire, la première enregistrée gagne et les deux repartent avec elle.
create function public.enregistrer_cles_vapid(p_publique text, p_privee text)
returns table (publique text, privee text) language plpgsql security definer set search_path = '' as $$
begin
  insert into prive.reglages (nom, valeur) values ('vapid_publique', p_publique), ('vapid_privee', p_privee)
  on conflict (nom) do nothing;
  return query select * from public.cles_vapid();
end $$;

create function public.secret_push_valide(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_secret = (select valeur from prive.reglages where nom = 'secret_push'), false)
$$;

-- ---------------------------------------------------------------------
-- Droits : uniquement ce qui doit l'être.
-- ---------------------------------------------------------------------
revoke execute on function
  public.responsables_boutique(uuid), public.equipe_boutique(uuid),
  public.notifier(uuid[], public.categorie_notification, public.niveau_notification, text, text, text, text),
  public.declencher_push(text, text), public.push_message(), public.push_notification(),
  public.notifier_transfert(), public.alerter_stock(),
  public.marquer_notifications_lues(bigint[]), public.archiver_notifications(bigint[]),
  public.nb_notifications_non_lues(),
  public.definir_preferences_notifications(boolean, public.categorie_notification[]),
  public.cle_publique_push(), public.cles_vapid(), public.enregistrer_cles_vapid(text, text),
  public.secret_push_valide(text)
from public, anon, authenticated;

grant execute on function
  public.marquer_notifications_lues(bigint[]), public.archiver_notifications(bigint[]),
  public.nb_notifications_non_lues(),
  public.definir_preferences_notifications(boolean, public.categorie_notification[]),
  public.cle_publique_push()
to authenticated;

-- Réservé à la fonction serveur envoyer-push (clé service_role).
grant execute on function public.cles_vapid(), public.enregistrer_cles_vapid(text, text), public.secret_push_valide(text)
to service_role;

-- Temps réel : la pastille de l'app se met à jour à l'arrivée d'une notification.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- pg_net : extension de Supabase qui permet à la base d'appeler une adresse web.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;
