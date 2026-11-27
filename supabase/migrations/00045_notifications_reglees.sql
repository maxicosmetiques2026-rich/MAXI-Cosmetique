-- =====================================================================
-- 00045 Notifications réglables par rôle et par établissement
-- =====================================================================
-- 1. Règles : pour chaque événement, les rôles qui reçoivent l'alerte
--    (direction, gérante, gestionnaire de stock, comptable, superviseur,
--    vendeur), réglables par la direction pour tout le groupe et, au besoin,
--    autrement dans un lieu (ou coupées dans ce lieu).
-- 2. Nouvelles alertes : réception de marchandises, écart d'inventaire,
--    clôture de caisse (urgente en cas d'écart), dépense importante (seuil
--    réglable), connexion inhabituelle (nouvel appareil, heure de nuit),
--    rapport de la semaine disponible (chaque lundi).
-- =====================================================================

create table public.regles_notifications (
  evenement    text not null check (evenement in ('reception', 'ecart_inventaire', 'cloture_caisse', 'depense_importante', 'connexion_inhabituelle', 'rapport_semaine')),
  boutique_id  uuid references public.boutiques(id) on delete cascade,     -- vide : règle du groupe
  roles        text[] not null default '{}',
  actif        boolean not null default true,
  maj_par      uuid references public.profils(id),
  maj_le       timestamptz not null default now(),
  check (roles <@ array['direction', 'gerant', 'gestionnaire_stock', 'comptable', 'superviseur', 'vendeur'])
);
create unique index regles_notifications_unique on public.regles_notifications (evenement, coalesce(boutique_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.regles_notifications enable row level security;
create policy regles_lecture on public.regles_notifications for select to authenticated using (public.est_direction());
revoke all on public.regles_notifications from anon;
grant select on public.regles_notifications to authenticated;
create trigger audit after insert or update or delete on public.regles_notifications for each row execute function public.journaliser();

insert into public.regles_notifications (evenement, roles) values
  ('reception', array['gerant', 'gestionnaire_stock']),
  ('ecart_inventaire', array['direction', 'gerant']),
  ('cloture_caisse', array['gerant', 'comptable']),
  ('depense_importante', array['direction']),
  ('connexion_inhabituelle', array['direction']),
  ('rapport_semaine', array['direction', 'gerant']);
insert into public.parametres (cle, valeur) values ('seuil_depense_importante', '100000') on conflict (cle) do nothing;

-- Destinataires d'un événement dans un lieu (règle du lieu, sinon celle du groupe).
create function public.destinataires(p_evenement text, p_boutique uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare r public.regles_notifications; v uuid[] := '{}';
begin
  select * into r from public.regles_notifications where evenement = p_evenement and boutique_id = p_boutique;
  if r.evenement is null then select * into r from public.regles_notifications where evenement = p_evenement and boutique_id is null; end if;
  if r.evenement is null or not r.actif then return '{}'; end if;
  if 'direction' = any (r.roles) then
    v := public.directrices() || coalesce((select array_agg(p.id) from public.profils p join public.boutiques b on b.enseigne_id = p.enseigne_id
                                             where b.id = p_boutique and p.actif and p.role = 'responsable_enseigne'), '{}');
  end if;
  if p_boutique is not null then
    v := v || coalesce((select array_agg(a.profil_id) from public.affectations a join public.profils p on p.id = a.profil_id and p.actif
                         where a.boutique_id = p_boutique and a.role::text = any (r.roles)), '{}');
  end if;
  return v;
end $$;

create function public.definir_regle_notification(p_evenement text, p_boutique uuid, p_roles text[], p_actif boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then raise exception 'Seule la direction règle les notifications' using errcode = '42501'; end if;
  if p_boutique is not null and not exists (select 1 from public.boutiques where id = p_boutique and supprimee_le is null) then
    raise exception 'Lieu introuvable' using errcode = '22023';
  end if;
  insert into public.regles_notifications (evenement, boutique_id, roles, actif, maj_par)
  values (p_evenement, p_boutique, coalesce(p_roles, '{}'), coalesce(p_actif, true), (select auth.uid()))
  on conflict (evenement, coalesce(boutique_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set roles = excluded.roles, actif = excluded.actif, maj_par = excluded.maj_par, maj_le = now();
end $$;

-- Un lieu revient à la règle du groupe.
create function public.oublier_regle_notification(p_evenement text, p_boutique uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then raise exception 'Seule la direction règle les notifications' using errcode = '42501'; end if;
  if p_boutique is null then raise exception 'La règle du groupe ne se supprime pas' using errcode = '22023'; end if;
  delete from public.regles_notifications where evenement = p_evenement and boutique_id = p_boutique;
end $$;

-- ---------------------------------------------------------------------
-- Nouvelles alertes
-- ---------------------------------------------------------------------
-- Réception : quand ses lignes sont posées (nombre d'unités connu).
create function public.alerte_reception() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('maxi.restauration', true) = 'oui' then return null; end if;
  if coalesce(old.nb_unites, 0) = 0 and new.nb_unites > 0 then
    perform public.notifier(public.destinataires('reception', new.boutique_id), 'stock', 'information', 'Marchandises reçues',
      (select nom from public.boutiques where id = new.boutique_id) || ' : ' || new.nb_unites || ' unité(s)'
        || coalesce(' de ' || new.provenance, '') || case when new.montant_total > 0 then ', ' || new.montant_total || ' FCFA' else '' end,
      '/boutique/' || new.boutique_id || '/stock', 'reception:' || new.id);
  end if;
  return null;
end $$;
create trigger alerte after update of nb_unites on public.receptions for each row execute function public.alerte_reception();

-- Écart d'inventaire : une fois l'inventaire validé (les quantités théoriques figées).
create function public.alerte_inventaire() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_nb int; v_valeur bigint;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return null; end if;
  if old.statut = 'en_cours' and new.statut = 'valide' then
    select count(*) filter (where li.quantite_comptee <> coalesce(li.quantite_theorique, li.quantite_comptee)),
           coalesce(sum((li.quantite_comptee - coalesce(li.quantite_theorique, li.quantite_comptee))::bigint * coalesce(p.prix_achat, 0)), 0)
      into v_nb, v_valeur
      from public.lignes_inventaire li join public.produits p on p.id = li.produit_id where li.inventaire_id = new.id;
    if v_nb > 0 then
      perform public.notifier(public.destinataires('ecart_inventaire', new.boutique_id), 'stock',
        case when v_valeur < 0 then 'urgent' else 'important' end::public.niveau_notification, 'Écart d''inventaire',
        (select nom from public.boutiques where id = new.boutique_id) || ' : ' || v_nb || ' produit(s) en écart, ' || v_valeur || ' FCFA au prix d''achat',
        '/boutique/' || new.boutique_id || '/stock', 'inventaire:' || new.id);
    end if;
  end if;
  return null;
end $$;
create constraint trigger alerte after update on public.inventaires deferrable initially deferred
  for each row execute function public.alerte_inventaire();

-- Clôture de caisse : urgente s'il manque ou s'il y a trop d'espèces.
create function public.alerte_cloture() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ecart int;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return null; end if;
  v_ecart := coalesce(new.especes_comptees, 0) - coalesce(new.especes_attendues, 0);
  perform public.notifier(public.destinataires('cloture_caisse', new.boutique_id) || case when v_ecart <> 0 then public.directrices() else '{}'::uuid[] end,
    'rappel', case when v_ecart <> 0 then 'urgent' else 'information' end::public.niveau_notification,
    case when v_ecart < 0 then 'Caisse clôturée : il manque des espèces' when v_ecart > 0 then 'Caisse clôturée : espèces en trop' else 'Caisse clôturée' end,
    (select nom from public.boutiques where id = new.boutique_id) || ' : ' || coalesce(new.nb_ventes, 0) || ' vente(s)'
      || case when v_ecart <> 0 then ', écart ' || v_ecart || ' FCFA' else ', caisse juste' end,
    '/boutique/' || new.boutique_id || '/caisse', 'cloture:' || new.id);
  return null;
end $$;
create trigger alerte after insert on public.clotures_caisse for each row execute function public.alerte_cloture();

-- Dépense importante : au-delà du seuil réglé.
create function public.alerte_depense() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('maxi.restauration', true) = 'oui' then return null; end if;
  if new.montant >= public.parametre_entier('seuil_depense_importante', 100000) then
    perform public.notifier(public.destinataires('depense_importante', new.boutique_id), 'demande', 'important', 'Dépense importante',
      coalesce((select nom from public.boutiques where id = new.boutique_id), 'Groupe') || ' : ' || new.libelle || ', ' || new.montant || ' FCFA',
      '/depenses/depenses', 'depense:' || new.id);
  end if;
  return null;
end $$;
create trigger alerte after insert on public.depenses for each row execute function public.alerte_depense();

-- Connexion inhabituelle : nouvel appareil pour ce compte, ou connexion la nuit (22 h à 5 h).
create or replace function public.journaliser_connexion(p_action text, p_appareil text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := (select auth.uid()); v_nom text; v_motif text; v_appareil text := left(p_appareil, 160); v_heure int;
begin
  if v_moi is null or p_action not in ('CONNEXION', 'DECONNEXION') then return; end if;
  if exists (select 1 from public.journal where acteur_id = v_moi and action = p_action and cree_le > now() - interval '1 minute') then return; end if;
  if p_action = 'CONNEXION' then
    v_heure := extract(hour from now() at time zone 'UTC');
    if v_appareil is not null
       and exists (select 1 from public.journal where acteur_id = v_moi and action = 'CONNEXION')
       and not exists (select 1 from public.journal where acteur_id = v_moi and action = 'CONNEXION' and apres->>'appareil' = v_appareil
                         and cree_le > now() - interval '180 days') then
      v_motif := 'nouvel appareil';
    end if;
    if v_heure >= 22 or v_heure < 5 then v_motif := concat_ws(', ', v_motif, 'en pleine nuit'); end if;
    if v_motif is not null then
      select nom_complet into v_nom from public.profils where id = v_moi;
      perform public.notifier(public.destinataires('connexion_inhabituelle', null), 'compte', 'important', 'Connexion inhabituelle',
        coalesce(v_nom, 'Un compte') || ' : ' || v_motif || coalesce(' (' || left(v_appareil, 80) || ')', ''), '/journal', 'connexion:' || v_moi || ':' || now()::date);
    end if;
  end if;
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values (v_moi, p_action, 'session', v_moi::text, null, case when v_appareil is null then null else jsonb_build_object('appareil', v_appareil) end);
end $$;

-- Rapport de la semaine : chaque lundi, les chiffres des 7 derniers jours de chaque lieu.
create function public.alerter_rapport_semaine() returns int
language plpgsql security definer set search_path = '' as $$
declare b record; v_total int := 0;
begin
  for b in
    select bo.id, bo.nom, count(v.id) as ventes, coalesce(sum(v.total), 0) as ca
      from public.boutiques bo
      left join public.ventes v on v.boutique_id = bo.id and v.statut = 'validee' and v.realisee_le >= now() - interval '7 days'
     where bo.actif and bo.supprimee_le is null
     group by bo.id, bo.nom
  loop
    v_total := v_total + public.notifier(public.destinataires('rapport_semaine', b.id), 'annonce', 'information', 'Rapport de la semaine disponible',
      b.nom || ' : ' || b.ventes || ' vente(s), ' || b.ca || ' FCFA sur 7 jours', '/boutique/' || b.id || '/rapports', 'rapport-semaine:' || b.id || ':' || now()::date);
  end loop;
  return v_total;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $c$select cron.schedule('maxi-rapport-semaine', '0 7 * * 1', 'select public.alerter_rapport_semaine()')$c$;
  end if;
end $$;

revoke execute on function public.destinataires(text, uuid), public.definir_regle_notification(text, uuid, text[], boolean),
  public.oublier_regle_notification(text, uuid), public.alerte_reception(), public.alerte_inventaire(), public.alerte_cloture(),
  public.alerte_depense(), public.alerter_rapport_semaine() from public, anon;
revoke execute on function public.destinataires(text, uuid), public.alerte_reception(), public.alerte_inventaire(), public.alerte_cloture(),
  public.alerte_depense(), public.alerter_rapport_semaine() from authenticated;
grant execute on function public.definir_regle_notification(text, uuid, text[], boolean), public.oublier_regle_notification(text, uuid) to authenticated;
