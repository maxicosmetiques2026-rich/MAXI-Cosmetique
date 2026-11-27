-- =====================================================================
-- 00058 Réductions par catégorie
-- =====================================================================
-- En plus de la promotion sur tout le magasin, la direction met une réduction
-- (en %) sur une ou plusieurs catégories, avec des dates facultatives. Une
-- réduction sur une catégorie principale vaut pour ses sous-catégories.
-- La caisse et le site appliquent la plus forte réduction qui touche le
-- produit (générale ou de sa catégorie), jamais sous le prix minimal.

create table public.promotions_categories (
  id           uuid primary key default gen_random_uuid(),
  categorie_id uuid not null references public.categories(id) on delete cascade,
  pct          int not null check (pct between 1 and 90),
  debut        timestamptz,
  fin          timestamptz,
  actif        boolean not null default true,
  cree_par     uuid references public.profils(id),
  cree_le      timestamptz not null default now(),
  check (fin is null or debut is null or fin > debut)
);
create index on public.promotions_categories (categorie_id);
alter table public.promotions_categories enable row level security;
create policy promotions_categories_lecture on public.promotions_categories for select to authenticated using (public.est_actif());
grant select on public.promotions_categories to authenticated;
create trigger audit after insert or update or delete on public.promotions_categories for each row execute function public.journaliser();

-- Réduction en vigueur pour un produit : la plus forte entre la promotion générale
-- et celles de sa catégorie ou de la catégorie qui la contient.
create function public.promo_pct(p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(public.promo_globale_pct(), coalesce((
    select max(pc.pct) from public.produits p
      join public.categories c on c.id = p.categorie_id
      join public.promotions_categories pc on pc.categorie_id in (c.id, c.parent_id)
     where p.id = p_produit and pc.actif
       and (pc.debut is null or pc.debut <= now()) and (pc.fin is null or pc.fin > now())), 0))
$$;

create function public.enregistrer_promo_categorie(p_id uuid, p_categorie uuid, p_pct int, p_debut timestamptz default null,
  p_fin timestamptz default null, p_actif boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.est_direction() then raise exception 'Seule la direction fixe les réductions' using errcode = '42501'; end if;
  if p_pct is null or p_pct < 1 or p_pct > 90 then raise exception 'La réduction va de 1 à 90 %%' using errcode = '22023'; end if;
  if p_fin is not null and p_debut is not null and p_fin <= p_debut then raise exception 'La fin doit suivre le début' using errcode = '22023'; end if;
  if not exists (select 1 from public.categories where id = p_categorie) then raise exception 'Catégorie introuvable' using errcode = 'P0002'; end if;
  if p_id is null then
    insert into public.promotions_categories (categorie_id, pct, debut, fin, actif, cree_par)
    values (p_categorie, p_pct, p_debut, p_fin, coalesce(p_actif, true), (select auth.uid())) returning id into v_id;
  else
    update public.promotions_categories set categorie_id = p_categorie, pct = p_pct, debut = p_debut, fin = p_fin, actif = coalesce(p_actif, true)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Réduction introuvable' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

create function public.supprimer_promo_categorie(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_direction() then raise exception 'Seule la direction fixe les réductions' using errcode = '42501'; end if;
  delete from public.promotions_categories where id = p_id;
end $$;

revoke execute on function public.promo_pct(uuid), public.enregistrer_promo_categorie(uuid, uuid, int, timestamptz, timestamptz, boolean),
  public.supprimer_promo_categorie(uuid) from public, anon;
grant execute on function public.enregistrer_promo_categorie(uuid, uuid, int, timestamptz, timestamptz, boolean),
  public.supprimer_promo_categorie(uuid), public.promo_pct(uuid) to authenticated;

-- Le prix en caisse prend la plus forte réduction (générale ou de catégorie).
create or replace function public.prix_effectif(p_boutique uuid, p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select case
           when pb.actif is false then null
           else least(coalesce(pb.prix_vente, p.prix_vente), greatest(
             least(
               case when pb.prix_promo is not null
                         and (pb.promo_debut is null or pb.promo_debut <= now())
                         and (pb.promo_fin is null or pb.promo_fin > now()) then pb.prix_promo end,
               round(coalesce(pb.prix_vente, p.prix_vente) * (100 - public.promo_pct(p.id)) / 100.0)::int,
               coalesce(pb.prix_vente, p.prix_vente)),
             public.minimum_vente(p.id)))
         end
    from public.produits p
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
   where p.id = p_produit and p.actif
$$;

-- Le site affiche aussi la réduction de la catégorie.
create or replace function public.site_prix(p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select least(p.prix_vente, greatest(round(p.prix_vente * (100 - public.promo_pct(p.id)) / 100.0)::int,
                                      coalesce(public.minimum_vente(p.id), 0)))
    from public.produits p where p.id = p_produit
$$;
