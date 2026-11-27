-- =====================================================================
-- 00001 Socle : enseignes, boutiques, profils, rôles et périmètres
-- =====================================================================
-- Principe de sécurité : chaque table a la RLS activée, et AUCUNE écriture
-- sensible ne passe par un insert/update direct du client. Les écritures
-- passent par des fonctions (RPC) qui vérifient le rôle et le périmètre.

create type public.role_utilisateur as enum (
  'super_admin',            -- direction : tout le groupe
  'responsable_enseigne',   -- une enseigne et ses boutiques
  'gerant',                 -- une boutique
  'vendeur'                 -- une boutique, droits limités
);

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table public.enseignes (
  id          uuid primary key default gen_random_uuid(),
  nom         text not null unique check (length(trim(nom)) between 2 and 80),
  couleur     text check (couleur ~ '^#[0-9a-fA-F]{6}$'),
  logo_url    text,
  actif       boolean not null default true,
  cree_le     timestamptz not null default now()
);

create table public.boutiques (
  id           uuid primary key default gen_random_uuid(),
  enseigne_id  uuid not null references public.enseignes(id),
  nom          text not null check (length(trim(nom)) between 2 and 80),
  code         text not null unique check (code ~ '^[A-Z0-9]{2,10}$'),
  adresse      text check (length(adresse) <= 200),
  telephone    text check (telephone ~ '^\+?[0-9 ]{8,20}$'),
  actif        boolean not null default true,
  cree_le      timestamptz not null default now(),
  unique (enseigne_id, nom)
);

create table public.profils (
  id           uuid primary key references auth.users(id) on delete cascade,
  nom_complet  text not null check (length(trim(nom_complet)) between 2 and 80),
  identifiant  text not null unique check (identifiant ~ '^[a-z0-9._-]{3,30}$'),
  telephone    text check (telephone ~ '^\+?[0-9 ]{8,20}$'),
  role         public.role_utilisateur not null default 'vendeur',
  enseigne_id  uuid references public.enseignes(id),
  boutique_id  uuid references public.boutiques(id),
  actif        boolean not null default true,
  mdp_provisoire boolean not null default true,   -- l'app impose de le changer à la première connexion
  cree_le      timestamptz not null default now(),
  constraint perimetre_coherent check (
       (role = 'super_admin'          and enseigne_id is null     and boutique_id is null)
    or (role = 'responsable_enseigne' and enseigne_id is not null and boutique_id is null)
    or (role in ('gerant','vendeur')  and enseigne_id is not null and boutique_id is not null)
  )
);

create index on public.boutiques (enseigne_id);
create index on public.profils (boutique_id);
create index on public.profils (enseigne_id);

-- Paramètres réglables par la direction (remises maximales, etc.)
create table public.parametres (
  cle     text primary key,
  valeur  jsonb not null,
  maj_le  timestamptz not null default now()
);
insert into public.parametres (cle, valeur) values
  ('remise_max_pct_vendeur', '10'),
  ('remise_max_pct_gerant',  '30');

-- Pour un gérant ou un vendeur, l'enseigne se déduit toujours de la boutique :
-- on ne laisse pas le client la choisir.
create function public.profil_enseigne_depuis_boutique() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.boutique_id is not null then
    select b.enseigne_id into new.enseigne_id
      from public.boutiques b where b.id = new.boutique_id;
  end if;
  return new;
end $$;

create trigger profil_enseigne before insert or update of boutique_id, role on public.profils
  for each row execute function public.profil_enseigne_depuis_boutique();

-- ---------------------------------------------------------------------
-- Fonctions d'aide aux règles d'accès
-- SECURITY DEFINER + search_path vide : elles lisent profils sans être
-- elles-mêmes soumises à la RLS (évite la récursion) et ne peuvent pas
-- être détournées par un objet homonyme dans un autre schéma.
-- ---------------------------------------------------------------------
create function public.moi() returns public.profils
language sql stable security definer set search_path = '' as $$
  select p.* from public.profils p
   where p.id = (select auth.uid()) and p.actif
$$;

create function public.est_actif() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils p where p.id = (select auth.uid()) and p.actif)
$$;

create function public.est_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils p
                  where p.id = (select auth.uid()) and p.actif and p.role = 'super_admin')
$$;

-- Peut administrer une enseigne : super admin, ou son responsable.
create function public.peut_gerer_enseigne(e uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils p
                  where p.id = (select auth.uid()) and p.actif
                    and (p.role = 'super_admin'
                         or (p.role = 'responsable_enseigne' and p.enseigne_id = e)))
$$;

-- Peut gérer une boutique : super admin, responsable de son enseigne, ou son gérant.
create function public.peut_gerer_boutique(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profils p
      join public.boutiques bo on bo.id = b
     where p.id = (select auth.uid()) and p.actif
       and (p.role = 'super_admin'
            or (p.role = 'responsable_enseigne' and p.enseigne_id = bo.enseigne_id)
            or (p.role = 'gerant' and p.boutique_id = b)))
$$;

-- Travaille dans une boutique (vendre, recevoir un transfert) : gérer, ou y être vendeur.
create function public.travaille_dans(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.peut_gerer_boutique(b)
      or exists (select 1 from public.profils p
                  where p.id = (select auth.uid()) and p.actif
                    and p.role = 'vendeur' and p.boutique_id = b)
$$;

-- Voir les données détaillées d'une boutique (ventes, mouvements).
create function public.peut_voir_boutique(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.travaille_dans(b)
$$;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.enseignes  enable row level security;
alter table public.boutiques  enable row level security;
alter table public.profils    enable row level security;
alter table public.parametres enable row level security;

-- Enseignes et boutiques : visibles par toute l'équipe active (nécessaire
-- pour les transferts entre boutiques et la recherche de stock ailleurs).
create policy enseignes_lecture on public.enseignes for select to authenticated
  using (public.est_actif());
create policy boutiques_lecture on public.boutiques for select to authenticated
  using (public.est_actif());

-- Profils : l'annuaire interne est visible par l'équipe active (chat).
create policy profils_lecture on public.profils for select to authenticated
  using (public.est_actif());

create policy parametres_lecture on public.parametres for select to authenticated
  using (public.est_actif());

-- Aucune policy insert/update/delete : toutes les écritures passent par les RPC
-- ci-dessous ou par la fonction serveur creer-utilisateur (service_role).

revoke all on public.enseignes, public.boutiques, public.profils, public.parametres from anon;
grant select on public.enseignes, public.boutiques, public.profils, public.parametres to authenticated;

-- ---------------------------------------------------------------------
-- RPC d'administration
-- ---------------------------------------------------------------------
create function public.creer_enseigne(p_nom text, p_couleur text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction peut créer une enseigne' using errcode = '42501';
  end if;
  insert into public.enseignes (nom, couleur) values (trim(p_nom), p_couleur) returning id into v_id;
  return v_id;
end $$;

create function public.creer_boutique(
  p_enseigne uuid, p_nom text, p_code text,
  p_adresse text default null, p_telephone text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.peut_gerer_enseigne(p_enseigne) then
    raise exception 'Vous ne pouvez pas créer de boutique dans cette enseigne' using errcode = '42501';
  end if;
  insert into public.boutiques (enseigne_id, nom, code, adresse, telephone)
  values (p_enseigne, trim(p_nom), upper(trim(p_code)), nullif(trim(p_adresse), ''), nullif(trim(p_telephone), ''))
  returning id into v_id;
  return v_id;
end $$;

create function public.modifier_boutique(
  p_boutique uuid, p_nom text, p_adresse text, p_telephone text, p_actif boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_enseigne uuid;
begin
  select enseigne_id into v_enseigne from public.boutiques where id = p_boutique;
  if v_enseigne is null or not public.peut_gerer_enseigne(v_enseigne) then
    raise exception 'Modification refusée' using errcode = '42501';
  end if;
  update public.boutiques
     set nom = trim(p_nom), adresse = nullif(trim(p_adresse), ''),
         telephone = nullif(trim(p_telephone), ''), actif = p_actif
   where id = p_boutique;
end $$;

-- Chacun peut modifier SON nom et SON téléphone, rien d'autre.
create function public.modifier_mon_profil(p_nom text, p_telephone text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.profils
     set nom_complet = trim(p_nom), telephone = nullif(trim(p_telephone), '')
   where id = (select auth.uid()) and actif;
end $$;

-- Appelée par l'app juste après que l'utilisateur a remplacé son mot de passe provisoire.
create function public.mot_de_passe_remplace()
returns void language sql security definer set search_path = '' as $$
  update public.profils set mdp_provisoire = false where id = (select auth.uid())
$$;

-- Hiérarchie : qui peut attribuer quel rôle, et où.
-- Utilisée par la RPC ci-dessous et par la fonction serveur creer-utilisateur.
create function public.peut_attribuer(p_role public.role_utilisateur, p_enseigne uuid, p_boutique uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare m public.profils;
begin
  m := public.moi();
  if m.id is null then return false; end if;
  if m.role = 'super_admin' then return true; end if;
  if m.role = 'responsable_enseigne' then
    return p_role in ('gerant','vendeur')
       and exists (select 1 from public.boutiques b where b.id = p_boutique and b.enseigne_id = m.enseigne_id);
  end if;
  if m.role = 'gerant' then
    return p_role = 'vendeur' and p_boutique = m.boutique_id;
  end if;
  return false;
end $$;

-- Changer le rôle, l'affectation ou désactiver un compte.
-- On ne peut agir que sur quelqu'un qu'on aurait le droit de créer, et jamais sur soi-même.
create function public.modifier_affectation(
  p_profil uuid, p_role public.role_utilisateur, p_enseigne uuid, p_boutique uuid, p_actif boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare cible public.profils;
begin
  if p_profil = (select auth.uid()) then
    raise exception 'Vous ne pouvez pas modifier votre propre rôle' using errcode = '42501';
  end if;
  select * into cible from public.profils where id = p_profil;
  if cible.id is null
     or not public.peut_attribuer(cible.role, cible.enseigne_id, cible.boutique_id)
     or not public.peut_attribuer(p_role, p_enseigne, p_boutique) then
    raise exception 'Modification refusée' using errcode = '42501';
  end if;
  update public.profils
     set role = p_role,
         enseigne_id = case when p_role in ('gerant','vendeur') then null else p_enseigne end,
         boutique_id = case when p_role in ('gerant','vendeur') then p_boutique else null end,
         actif = p_actif
   where id = p_profil;
end $$;

-- Les fonctions ne sont exécutables que par des utilisateurs connectés.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
