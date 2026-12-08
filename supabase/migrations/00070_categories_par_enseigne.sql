-- =====================================================================
-- 00070 Catégories par enseigne : les catégories du Bazar ne se mélangent plus à celles de MAXI Cosmétique.
-- =====================================================================
-- enseigne_id null = catégorie commune à toutes les enseignes (« Sans catégorie »). Une sous-catégorie suit toujours
-- l'enseigne de sa catégorie principale. L'application ne montre, dans une boutique, que les catégories de son enseigne
-- (et les communes).

alter table public.categories add column if not exists enseigne_id uuid references public.enseignes(id) on delete set null;
create index if not exists categories_enseigne_idx on public.categories (enseigne_id);

-- Répartition des catégories existantes.
-- 1) Catégories principales : l'enseigne des boutiques qui ont du stock de leurs produits (sous-catégories comprises),
--    quand une seule enseigne en a.
with stock_par_cat as (
  select coalesce(c.parent_id, c.id) as principale, b.enseigne_id
  from public.stocks s
  join public.produits p on p.id = s.produit_id
  join public.categories c on c.id = p.categorie_id
  join public.boutiques b on b.id = s.boutique_id
  where s.quantite <> 0 and b.enseigne_id is not null
  group by 1, 2
), unique_enseigne as (
  select principale, min(enseigne_id::text)::uuid as enseigne_id
  from stock_par_cat group by principale having count(*) = 1
)
update public.categories c set enseigne_id = u.enseigne_id
from unique_enseigne u
where c.id = u.principale and c.parent_id is null and c.nom <> 'Sans catégorie';

-- 2) Catégories principales encore sans stock : rangées par leur nom (articles de bazar, sinon cosmétique).
update public.categories c set enseigne_id = (select e.id from public.enseignes e where e.nom ilike 'Bazar%' order by e.cree_le limit 1)
where c.parent_id is null and c.enseigne_id is null
  and (c.nom ilike 'jouet%' or c.nom ilike 'glaci%' or c.nom ilike 'sac%' or c.nom ilike 'pagne%' or c.nom ilike 'access%' or c.nom ilike 'acces%');
update public.categories c set enseigne_id = (select e.id from public.enseignes e where e.nom ilike 'MAXI%' order by e.cree_le limit 1)
where c.parent_id is null and c.enseigne_id is null and c.nom not in ('Sans catégorie', 'ENSENS');

-- 3) Les sous-catégories suivent leur catégorie principale.
update public.categories s set enseigne_id = p.enseigne_id
from public.categories p where s.parent_id = p.id and s.enseigne_id is distinct from p.enseigne_id;

-- Une sous-catégorie prend toujours l'enseigne de sa principale (à la création comme au déplacement), et changer
-- l'enseigne d'une principale déplace ses sous-catégories avec elle.
create or replace function public.categorie_enseigne_parent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.parent_id is not null then
    select c.enseigne_id into new.enseigne_id from public.categories c where c.id = new.parent_id;
  end if;
  return new;
end $$;
drop trigger if exists categorie_enseigne_parent on public.categories;
create trigger categorie_enseigne_parent before insert or update of parent_id, enseigne_id on public.categories
  for each row execute function public.categorie_enseigne_parent();

create or replace function public.categorie_enseigne_enfants() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.parent_id is null and new.enseigne_id is distinct from old.enseigne_id then
    update public.categories set enseigne_id = new.enseigne_id where parent_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists categorie_enseigne_enfants on public.categories;
create trigger categorie_enseigne_enfants after update of enseigne_id on public.categories
  for each row execute function public.categorie_enseigne_enfants();

-- Création / modification d'une catégorie avec son enseigne (null = commune).
drop function if exists public.enregistrer_categorie(uuid, text, uuid, integer);
create or replace function public.enregistrer_categorie(p_id uuid, p_nom text, p_parent uuid, p_ordre integer default 0, p_enseigne uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.profils p where p.id = (select auth.uid()) and p.actif
                   and p.role in ('super_admin','responsable_enseigne')) then
    raise exception 'Seuls la direction et les responsables gèrent les catégories' using errcode = '42501';
  end if;
  if p_id is null then
    insert into public.categories (nom, parent_id, ordre, enseigne_id) values (trim(p_nom), p_parent, p_ordre, p_enseigne) returning id into v_id;
  else
    update public.categories set nom = trim(p_nom), parent_id = p_parent, ordre = p_ordre, enseigne_id = p_enseigne where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;
revoke all on function public.enregistrer_categorie(uuid, text, uuid, integer, uuid) from public, anon;
grant execute on function public.enregistrer_categorie(uuid, text, uuid, integer, uuid) to authenticated;

-- Changer seulement l'enseigne d'une catégorie (depuis Paramètres).
create or replace function public.changer_enseigne_categorie(p_categorie uuid, p_enseigne uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profils p where p.id = (select auth.uid()) and p.actif
                   and p.role in ('super_admin','responsable_enseigne')) then
    raise exception 'Seuls la direction et les responsables gèrent les catégories' using errcode = '42501';
  end if;
  update public.categories set enseigne_id = p_enseigne where id = p_categorie and parent_id is null;
  if not found then raise exception 'Catégorie principale introuvable'; end if;
end $$;
revoke all on function public.changer_enseigne_categorie(uuid, uuid) from public, anon;
grant execute on function public.changer_enseigne_categorie(uuid, uuid) to authenticated;
