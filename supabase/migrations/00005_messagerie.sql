-- =====================================================================
-- 00005 Messagerie interne et abonnements aux notifications push
-- =====================================================================
-- Conversations automatiques (on n'a rien à créer à la main) :
--   general   : tout le groupe
--   annonces  : tout le groupe lit, seuls direction et responsables écrivent
--   enseigne  : une par enseigne (son équipe + la direction)
--   boutique  : une par boutique (son équipe + le responsable d'enseigne)
-- Conversations libres : prive (deux personnes), groupe (créé par un gérant ou plus).

create type public.type_conversation as enum ('general','annonces','enseigne','boutique','prive','groupe');
create type public.type_message as enum ('texte','image','vocal','document','produit','transfert');

create table public.conversations (
  id                  uuid primary key default gen_random_uuid(),
  type                public.type_conversation not null,
  nom                 text check (length(nom) <= 80),
  enseigne_id         uuid unique references public.enseignes(id),
  boutique_id         uuid unique references public.boutiques(id),
  cle_privee          text unique,          -- 'idA:idB' trié : une seule conversation privée par paire
  cree_par            uuid references public.profils(id),
  cree_le             timestamptz not null default now(),
  dernier_message_le  timestamptz
);
-- Une seule conversation « general » et une seule « annonces ».
create unique index conversation_unique_globale on public.conversations (type) where type in ('general','annonces');

create table public.membres (
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  profil_id        uuid not null references public.profils(id) on delete cascade,
  peut_ecrire      boolean not null default true,
  automatique      boolean not null default false,   -- géré par la synchronisation des rôles
  sourdine_jusqu   timestamptz,
  dernier_lu_le    timestamptz,
  rejoint_le       timestamptz not null default now(),
  primary key (conversation_id, profil_id)
);
create index on public.membres (profil_id);

create table public.messages (
  id               uuid primary key,                  -- généré par le téléphone (renvoi sans doublon)
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  auteur_id        uuid not null references public.profils(id) default auth.uid(),
  type             public.type_message not null default 'texte',
  contenu          text not null default '' check (length(contenu) <= 4000),
  piece_jointe     text check (length(piece_jointe) <= 300),   -- chemin dans le stockage privé
  reference        uuid,                                       -- produit ou transfert partagé
  cree_le          timestamptz not null default now(),
  supprime_le      timestamptz,
  -- un message supprimé garde sa trace mais perd son contenu
  constraint texte_non_vide  check (type <> 'texte' or length(trim(contenu)) > 0 or supprime_le is not null),
  constraint fichier_present check (type not in ('image','vocal','document') or piece_jointe is not null),
  constraint objet_reference check (type not in ('produit','transfert') or reference is not null)
);
create index on public.messages (conversation_id, cree_le desc);

create table public.abonnements_push (
  id          uuid primary key default gen_random_uuid(),
  profil_id   uuid not null references public.profils(id) on delete cascade default auth.uid(),
  endpoint    text not null unique check (endpoint ~ '^https://'),
  p256dh      text not null,
  auth        text not null,
  appareil    text check (length(appareil) <= 120),
  cree_le     timestamptz not null default now()
);
create index on public.abonnements_push (profil_id);

-- ---------------------------------------------------------------------
-- Fonctions d'accès
-- ---------------------------------------------------------------------
create function public.est_membre(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.membres m
                   join public.profils p on p.id = m.profil_id and p.actif
                  where m.conversation_id = c and m.profil_id = (select auth.uid()))
$$;

create function public.peut_ecrire(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.membres m
                   join public.profils p on p.id = m.profil_id and p.actif
                  where m.conversation_id = c and m.profil_id = (select auth.uid()) and m.peut_ecrire)
$$;

alter table public.conversations    enable row level security;
alter table public.membres          enable row level security;
alter table public.messages         enable row level security;
alter table public.abonnements_push enable row level security;

create policy conversations_lecture on public.conversations for select to authenticated
  using (public.est_membre(id));
create policy membres_lecture on public.membres for select to authenticated
  using (public.est_membre(conversation_id));
create policy messages_lecture on public.messages for select to authenticated
  using (public.est_membre(conversation_id));
-- Écriture directe autorisée (le temps réel en a besoin), mais seulement en son nom,
-- dans une conversation où l'on a le droit d'écrire, et sans antidater.
create policy messages_ecriture on public.messages for insert to authenticated
  with check (auteur_id = (select auth.uid()) and supprime_le is null
              and cree_le between now() - interval '1 minute' and now() + interval '1 minute'
              and public.peut_ecrire(conversation_id)
              and (piece_jointe is null or piece_jointe like conversation_id::text || '/%'));

create policy push_lecture   on public.abonnements_push for select to authenticated using (profil_id = (select auth.uid()));
create policy push_ajout     on public.abonnements_push for insert to authenticated with check (profil_id = (select auth.uid()) and public.est_actif());
create policy push_retrait   on public.abonnements_push for delete to authenticated using (profil_id = (select auth.uid()));

grant select on public.conversations, public.membres, public.messages to authenticated;
grant insert on public.messages to authenticated;
grant select, insert, delete on public.abonnements_push to authenticated;

create function public.message_touche_conversation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set dernier_message_le = new.cree_le where id = new.conversation_id;
  return new;
end $$;
create trigger message_insere after insert on public.messages
  for each row execute function public.message_touche_conversation();

-- ---------------------------------------------------------------------
-- Conversations automatiques et synchronisation des membres
-- ---------------------------------------------------------------------
insert into public.conversations (type, nom) values ('general', 'Tout le groupe'), ('annonces', 'Annonces');

create function public.conversation_pour_structure() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'enseignes' then
    insert into public.conversations (type, nom, enseigne_id) values ('enseigne', new.nom, new.id)
    on conflict (enseigne_id) do update set nom = excluded.nom;
  else
    insert into public.conversations (type, nom, boutique_id) values ('boutique', new.nom, new.id)
    on conflict (boutique_id) do update set nom = excluded.nom;
  end if;
  return new;
end $$;
create trigger enseigne_conversation after insert or update of nom on public.enseignes
  for each row execute function public.conversation_pour_structure();
create trigger boutique_conversation after insert or update of nom on public.boutiques
  for each row execute function public.conversation_pour_structure();

-- Conversations automatiques auxquelles un profil doit appartenir, d'après son rôle.
create function public.conversations_attendues(p_profil uuid)
returns table (conversation_id uuid, peut_ecrire boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, case when c.type = 'annonces' then p.role in ('super_admin','responsable_enseigne') else true end
    from public.profils p
    join public.conversations c on
         c.type in ('general','annonces')
         -- enseigne : toute son équipe + la direction
      or (c.type = 'enseigne' and (p.role = 'super_admin' or c.enseigne_id = p.enseigne_id))
         -- boutique : son équipe + le responsable de l'enseigne
      or (c.type = 'boutique' and (c.boutique_id = p.boutique_id
            or (p.role = 'responsable_enseigne'
                and exists (select 1 from public.boutiques b where b.id = c.boutique_id and b.enseigne_id = p.enseigne_id))))
   where p.id = p_profil and p.actif
$$;

create function public.synchroniser_membre(p_profil uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.membres m
   where m.profil_id = p_profil and m.automatique
     and m.conversation_id not in (select a.conversation_id from public.conversations_attendues(p_profil) a);

  insert into public.membres (conversation_id, profil_id, peut_ecrire, automatique)
  select a.conversation_id, p_profil, a.peut_ecrire, true from public.conversations_attendues(p_profil) a
  on conflict (conversation_id, profil_id) do update set peut_ecrire = excluded.peut_ecrire, automatique = true;
end $$;

create function public.profil_synchronise() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.synchroniser_membre(new.id);
  return new;
end $$;
create trigger profil_membres after insert or update of role, enseigne_id, boutique_id, actif on public.profils
  for each row execute function public.profil_synchronise();

-- Une nouvelle boutique ou enseigne : on y ajoute les bonnes personnes.
create function public.structure_synchronise() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select id from public.profils where actif and role in ('super_admin','responsable_enseigne') loop
    perform public.synchroniser_membre(r.id);
  end loop;
  return new;
end $$;
create trigger enseigne_membres after insert on public.enseignes
  for each row execute function public.structure_synchronise();
create trigger boutique_membres after insert on public.boutiques
  for each row execute function public.structure_synchronise();

-- ---------------------------------------------------------------------
-- RPC
-- ---------------------------------------------------------------------
create function public.ouvrir_conversation_privee(p_autre uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := (select auth.uid()); v_cle text; v_id uuid;
begin
  if not public.est_actif() or p_autre = v_moi
     or not exists (select 1 from public.profils where id = p_autre and actif) then
    raise exception 'Conversation impossible' using errcode = '42501';
  end if;
  v_cle := least(v_moi::text, p_autre::text) || ':' || greatest(v_moi::text, p_autre::text);
  select id into v_id from public.conversations where cle_privee = v_cle;
  if v_id is null then
    insert into public.conversations (type, cle_privee, cree_par) values ('prive', v_cle, v_moi) returning id into v_id;
    insert into public.membres (conversation_id, profil_id) values (v_id, v_moi), (v_id, p_autre);
  end if;
  return v_id;
end $$;

create function public.creer_groupe(p_nom text, p_membres uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; m public.profils;
begin
  m := public.moi();
  if m.id is null or m.role = 'vendeur' then
    raise exception 'Seuls les gérants et au-dessus créent des groupes' using errcode = '42501';
  end if;
  if coalesce(trim(p_nom), '') = '' or cardinality(p_membres) > 200 then raise exception 'Groupe invalide'; end if;
  insert into public.conversations (type, nom, cree_par) values ('groupe', trim(p_nom), m.id) returning id into v_id;
  insert into public.membres (conversation_id, profil_id)
  select v_id, p.id from public.profils p where p.actif and (p.id = any (p_membres) or p.id = m.id)
  on conflict do nothing;
  return v_id;
end $$;

create function public.marquer_lu(p_conversation uuid)
returns void language sql security definer set search_path = '' as $$
  update public.membres set dernier_lu_le = now()
   where conversation_id = p_conversation and profil_id = (select auth.uid())
$$;

create function public.mettre_en_sourdine(p_conversation uuid, p_jusqu timestamptz)
returns void language sql security definer set search_path = '' as $$
  update public.membres set sourdine_jusqu = p_jusqu
   where conversation_id = p_conversation and profil_id = (select auth.uid())
$$;

-- Supprimer son message : le contenu est effacé, la trace « message supprimé » reste.
create function public.supprimer_message(p_message uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.messages set contenu = '', piece_jointe = null, supprime_le = now(), type = 'texte'
   where id = p_message and auteur_id = (select auth.uid()) and supprime_le is null;
  if not found then raise exception 'Suppression impossible' using errcode = '42501'; end if;
end $$;

-- Enregistrer l'abonnement push de CET appareil pour l'utilisateur connecté.
-- Un téléphone partagé change de main : l'abonnement (adresse secrète propre
-- à l'appareil) passe au nouvel utilisateur, l'ancien ne reçoit plus rien.
create function public.enregistrer_abonnement_push(p_endpoint text, p_p256dh text, p_auth text, p_appareil text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_actif() then raise exception 'Compte inactif' using errcode = '42501'; end if;
  delete from public.abonnements_push where endpoint = p_endpoint;
  insert into public.abonnements_push (profil_id, endpoint, p256dh, auth, appareil)
  values ((select auth.uid()), p_endpoint, p_p256dh, p_auth, left(p_appareil, 120));
end $$;

-- Liste des conversations avec le nombre de non lus.
create function public.mes_conversations()
returns table (id uuid, type public.type_conversation, nom text, dernier_message_le timestamptz,
               non_lus bigint, peut_ecrire boolean, en_sourdine boolean)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.type,
         coalesce(c.nom, (select p.nom_complet from public.membres m2 join public.profils p on p.id = m2.profil_id
                           where m2.conversation_id = c.id and m2.profil_id <> (select auth.uid()) limit 1)),
         c.dernier_message_le,
         (select count(*) from public.messages ms
           where ms.conversation_id = c.id and ms.auteur_id <> (select auth.uid())
             and ms.cree_le > coalesce(m.dernier_lu_le, '-infinity')),
         m.peut_ecrire,
         coalesce(m.sourdine_jusqu > now(), false)
    from public.membres m join public.conversations c on c.id = m.conversation_id
   where m.profil_id = (select auth.uid())
   order by c.dernier_message_le desc nulls last
$$;

-- Temps réel : les nouveaux messages sont diffusés aux téléphones connectés
-- (la RLS s'applique aussi au temps réel : chacun ne reçoit que ses conversations).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages, public.transferts;
  end if;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
