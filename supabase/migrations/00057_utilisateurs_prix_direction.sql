-- =====================================================================
-- 00057 Utilisateurs (fiche complète, accès aux modules) et prix réservés
--       à la direction
-- =====================================================================
-- 1. Fiche d'un compte : e-mail et poste (fonction dans l'entreprise), modifiables
--    par qui gère ce compte. La Directrice peut retirer à un compte des modules
--    entiers de l'application (le menu les masque).
-- 2. Les prix de vente se fixent par la direction seulement (Directrice,
--    Assistante, responsable d'enseigne) : catalogue, prix et promotions d'une
--    boutique, prix minimal. Une gérante ne les change plus (son changement est
--    ignoré ; un produit qu'elle crée attend son prix de la direction). Les
--    plafonds de remise restent ceux des Paramètres.
-- 3. Supprimer (retirer) un produit : la direction seulement.

-- ---------------------------------------------------------------------
-- 1. Fiche du compte et modules retirés
-- ---------------------------------------------------------------------
alter table public.profils
  add column if not exists email text check (email is null or (length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  add column if not exists poste text check (poste is null or length(poste) <= 60);

create function public.modifier_fiche_compte(p_profil uuid, p_nom text, p_telephone text default null, p_email text default null, p_poste text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_profil <> (select auth.uid()) and not public.peut_gerer_profil(p_profil) then
    raise exception 'Vous ne pouvez pas modifier ce compte' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_nom, ''))) not between 2 and 80 then raise exception 'Nom invalide' using errcode = '22023'; end if;
  update public.profils
     set nom_complet = trim(p_nom), telephone = nullif(trim(p_telephone), ''),
         email = nullif(lower(trim(p_email)), ''), poste = nullif(trim(p_poste), '')
   where id = p_profil;
  if not found then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
end $$;
revoke execute on function public.modifier_fiche_compte(uuid, text, text, text, text) from public, anon;
grant execute on function public.modifier_fiche_compte(uuid, text, text, text, text) to authenticated;

create table public.modules_retires (
  profil_id   uuid not null references public.profils(id) on delete cascade,
  module      text not null check (module ~ '^/[a-z0-9/_-]{1,60}$'),
  retire_par  uuid references public.profils(id),
  retire_le   timestamptz not null default now(),
  primary key (profil_id, module)
);
alter table public.modules_retires enable row level security;
create policy modules_retires_lecture on public.modules_retires for select to authenticated
  using (profil_id = (select auth.uid()) or public.est_super_admin());
grant select on public.modules_retires to authenticated;
create trigger audit after insert or delete on public.modules_retires for each row execute function public.journaliser();

create function public.definir_module(p_profil uuid, p_module text, p_autorise boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then raise exception 'Seule la direction règle l’accès aux modules' using errcode = '42501'; end if;
  if p_profil = (select auth.uid()) then raise exception 'Vous ne pouvez pas changer vos propres accès' using errcode = '42501'; end if;
  if exists (select 1 from public.profils where id = p_profil and role = 'super_admin') then
    raise exception 'Les accès d’un compte de direction ne se retirent pas' using errcode = '42501';
  end if;
  if p_autorise then
    delete from public.modules_retires where profil_id = p_profil and module = p_module;
  else
    insert into public.modules_retires (profil_id, module, retire_par) values (p_profil, p_module, (select auth.uid()))
    on conflict do nothing;
  end if;
end $$;
revoke execute on function public.definir_module(uuid, text, boolean) from public, anon;
grant execute on function public.definir_module(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Prix de vente : la direction seulement
-- ---------------------------------------------------------------------
create function public.proteger_prix_vente() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('maxi.restauration', true) = 'oui' or (select auth.uid()) is null or public.est_direction() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.prix_vente := 0; new.prix_minimum := null;      -- prix à fixer par la direction
  else
    new.prix_vente := old.prix_vente; new.prix_minimum := old.prix_minimum;
  end if;
  return new;
end $$;
create trigger proteger_prix_vente before insert or update on public.produits
  for each row execute function public.proteger_prix_vente();

create or replace function public.definir_prix_vente(p_produit uuid, p_prix int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_direction() then raise exception 'Seule la direction fixe les prix de vente' using errcode = '42501'; end if;
  if p_prix is null or p_prix < 0 or p_prix > 100000000 then raise exception 'Prix de vente invalide' using errcode = '22023'; end if;
  update public.produits set prix_vente = p_prix where id = p_produit and actif;
  if not found then raise exception 'Produit introuvable' using errcode = 'P0002'; end if;
end $$;

-- Une gérante garde la main sur ce qui n'est pas un prix (produit actif ici, vendu en ligne) ;
-- les prix et promotions de sa boutique restent ceux fixés par la direction.
create or replace function public.definir_produit_boutique(
  p_boutique uuid, p_produit uuid, p_actif boolean, p_prix int,
  p_prix_promo int default null, p_promo_debut timestamptz default null, p_promo_fin timestamptz default null,
  p_en_ligne boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_base int; v_min int; pb public.produits_boutique;
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seule la gérante de la boutique ou la direction règle ce produit' using errcode = '42501';
  end if;
  if not public.est_direction() then
    select * into pb from public.produits_boutique where boutique_id = p_boutique and produit_id = p_produit;
    if p_prix is distinct from pb.prix_vente or p_prix_promo is distinct from pb.prix_promo
       or p_promo_debut is distinct from pb.promo_debut or p_promo_fin is distinct from pb.promo_fin then
      raise exception 'Seule la direction fixe les prix et les promotions' using errcode = '42501';
    end if;
  end if;
  select coalesce(p_prix, prix_vente) into v_base from public.produits where id = p_produit;
  if v_base is null then raise exception 'Produit inconnu'; end if;
  if p_prix_promo is not null and p_prix_promo >= v_base then
    raise exception 'Le prix promotionnel doit être inférieur au prix normal (% FCFA)', v_base;
  end if;
  v_min := public.minimum_vente(p_produit);
  if v_min is not null and least(coalesce(p_prix, v_base), coalesce(p_prix_promo, v_base)) < v_min and not public.est_direction() then
    raise exception 'Prix inférieur au minimum autorisé (% FCFA) : seule la direction accorde un prix spécial', v_min using errcode = '42501';
  end if;
  insert into public.produits_boutique (boutique_id, produit_id, actif, prix_vente, prix_promo, promo_debut, promo_fin, en_ligne, maj_par)
  values (p_boutique, p_produit, coalesce(p_actif, true), p_prix, p_prix_promo, p_promo_debut, p_promo_fin, coalesce(p_en_ligne, false), (select auth.uid()))
  on conflict (boutique_id, produit_id) do update
    set actif = excluded.actif, prix_vente = excluded.prix_vente, prix_promo = excluded.prix_promo,
        promo_debut = excluded.promo_debut, promo_fin = excluded.promo_fin, en_ligne = excluded.en_ligne,
        maj_le = now(), maj_par = excluded.maj_par;
end $$;

-- ---------------------------------------------------------------------
-- 3. Supprimer un produit : la direction seulement
-- ---------------------------------------------------------------------
create or replace function public.retirer_produit(p_produit uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_direction() then
    raise exception 'Seule la direction supprime un produit' using errcode = '42501';
  end if;
  update public.produits set actif = false where id = p_produit and actif;
  if not found then raise exception 'Produit introuvable' using errcode = '22023'; end if;
end $$;
