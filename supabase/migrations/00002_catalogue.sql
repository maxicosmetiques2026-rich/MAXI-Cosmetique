-- =====================================================================
-- 00002 Catalogue : catégories, produits, codes-barres
-- =====================================================================
-- Catalogue central : un produit est créé une fois pour tout le groupe.
-- Prix en FCFA, entiers (pas de centimes).

create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  parent_id  uuid references public.categories(id),
  nom        text not null check (length(trim(nom)) between 2 and 60),
  ordre      int  not null default 0,
  actif      boolean not null default true,
  unique nulls not distinct (parent_id, nom)
);

-- Deux niveaux au plus : Catégorie › Sous-catégorie.
create function public.categorie_deux_niveaux() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.parent_id is not null and exists (
       select 1 from public.categories c where c.id = new.parent_id and c.parent_id is not null) then
    raise exception 'Une sous-catégorie ne peut pas avoir de sous-catégorie';
  end if;
  return new;
end $$;
create trigger categorie_niveaux before insert or update on public.categories
  for each row execute function public.categorie_deux_niveaux();

create table public.produits (
  id            uuid primary key default gen_random_uuid(),
  categorie_id  uuid not null references public.categories(id),
  nom           text not null check (length(trim(nom)) between 2 and 120),
  marque        text check (length(marque) <= 60),
  variante      text check (length(variante) <= 60),      -- teinte, contenance
  code_barres   text unique check (code_barres ~ '^[0-9]{8,14}$'),
  code_interne  boolean not null default false,           -- code généré par nous
  prix_vente    int  not null check (prix_vente between 0 and 100000000),
  photo_url     text,
  publie        boolean not null default false,           -- visible sur la vitrine (V2)
  actif         boolean not null default true,
  cree_par      uuid references public.profils(id) default auth.uid(),
  cree_le       timestamptz not null default now()
);
create index on public.produits (categorie_id);
create index produits_recherche on public.produits using gin (to_tsvector('french', nom || ' ' || coalesce(marque, '')));

-- Codes internes : EAN-13 commençant par 2 (plage réservée à l'usage en magasin,
-- jamais attribuée à un fabricant), avec clé de contrôle valide.
create sequence public.seq_code_interne;

create function public.generer_code_interne() returns text
language plpgsql set search_path = '' as $$
declare base text; somme int := 0; i int;
begin
  base := '20' || lpad(nextval('public.seq_code_interne')::text, 10, '0');
  for i in 1..12 loop
    somme := somme + substr(base, i, 1)::int * case when i % 2 = 0 then 3 else 1 end;
  end loop;
  return base || ((10 - somme % 10) % 10)::text;
end $$;

alter table public.categories enable row level security;
alter table public.produits   enable row level security;

create policy categories_lecture on public.categories for select to authenticated using (public.est_actif());
create policy produits_lecture   on public.produits   for select to authenticated using (public.est_actif());

grant select on public.categories, public.produits to authenticated;

-- Rôles qui peuvent toucher au catalogue central.
create function public.peut_gerer_catalogue() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils p
                  where p.id = (select auth.uid()) and p.actif
                    and p.role in ('super_admin','responsable_enseigne','gerant'))
$$;

create function public.enregistrer_categorie(p_id uuid, p_nom text, p_parent uuid, p_ordre int default 0)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.profils p where p.id = (select auth.uid()) and p.actif
                   and p.role in ('super_admin','responsable_enseigne')) then
    raise exception 'Seuls la direction et les responsables gèrent les catégories' using errcode = '42501';
  end if;
  if p_id is null then
    insert into public.categories (nom, parent_id, ordre) values (trim(p_nom), p_parent, p_ordre) returning id into v_id;
  else
    update public.categories set nom = trim(p_nom), parent_id = p_parent, ordre = p_ordre where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

-- Un gérant peut créer un produit (nouvel arrivage) ; seuls la direction et
-- les responsables modifient le prix d'un produit existant, car il vaut
-- pour toutes les boutiques.
create function public.enregistrer_produit(
  p_id uuid, p_categorie uuid, p_nom text, p_marque text, p_variante text,
  p_code_barres text, p_prix int, p_photo_url text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; m public.profils; v_code text; v_interne boolean := false;
begin
  m := public.moi();
  if not public.peut_gerer_catalogue() then
    raise exception 'Droits insuffisants pour le catalogue' using errcode = '42501';
  end if;
  v_code := nullif(regexp_replace(coalesce(p_code_barres, ''), '\s', '', 'g'), '');

  if p_id is null then
    if v_code is null then v_code := public.generer_code_interne(); v_interne := true; end if;
    insert into public.produits (categorie_id, nom, marque, variante, code_barres, code_interne, prix_vente, photo_url, cree_par)
    values (p_categorie, trim(p_nom), nullif(trim(p_marque), ''), nullif(trim(p_variante), ''),
            v_code, v_interne, p_prix, p_photo_url, m.id)
    returning id into v_id;
  else
    if m.role = 'gerant' then
      raise exception 'Seuls la direction et les responsables modifient un produit existant' using errcode = '42501';
    end if;
    update public.produits
       set categorie_id = p_categorie, nom = trim(p_nom), marque = nullif(trim(p_marque), ''),
           variante = nullif(trim(p_variante), ''), prix_vente = p_prix,
           photo_url = coalesce(p_photo_url, photo_url),
           code_barres = coalesce(v_code, code_barres)
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

-- Recherche par code-barres (scan).
create function public.produit_par_code(p_code text) returns public.produits
language sql stable security invoker set search_path = '' as $$
  select * from public.produits where code_barres = regexp_replace(p_code, '\s', '', 'g') and actif
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
