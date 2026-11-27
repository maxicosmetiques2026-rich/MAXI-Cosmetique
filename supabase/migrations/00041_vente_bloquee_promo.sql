-- =====================================================================
-- 00041 Produit bloqué à la vente, promotion sur tout le magasin
-- =====================================================================
-- 1. Un produit peut être retiré de la vente partout (direction) ou dans un
--    lieu (gérante), avec un motif. La caisse le signale, et la base refuse
--    toute ligne de vente qui le contient, quel que soit le chemin.
-- 2. Promotion sur tous les produits : un pourcentage réglé dans les
--    paramètres par la direction, avec début et fin facultatifs. Le prix
--    appliqué est le plus bas entre la promotion du produit et celle-ci ;
--    une fois la fin passée, elle ne s'applique plus d'elle-même.
-- =====================================================================

insert into public.parametres (cle, valeur) values
  ('promo_globale_active', 'false'), ('promo_globale_pct', '0'), ('promo_globale_debut', '""'), ('promo_globale_fin', '""')
on conflict (cle) do nothing;

create or replace function public.modifier_parametre(p_cle text, p_valeur jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_nb int;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction modifie les réglages du groupe' using errcode = '42501';
  end if;
  if not exists (select 1 from public.parametres where cle = p_cle) then
    raise exception 'Réglage inconnu : %', p_cle using errcode = '22023';
  end if;
  if p_cle like 'remise_max_pct_%' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'La remise doit être un nombre' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 100 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'La remise est un pourcentage entier entre 0 et 100' using errcode = '22023';
    end if;
  elsif p_cle like 'remise_active_%' or p_cle = 'credit_bloquer_si_echu' then
    if jsonb_typeof(p_valeur) <> 'boolean' then
      raise exception 'Valeur attendue : activée ou désactivée' using errcode = '22023';
    end if;
  elsif p_cle = 'seuil_critique_defaut' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Le seuil doit être un nombre' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 100000 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'Le seuil est un nombre entier d''unités, de 0 à 100 000' using errcode = '22023';
    end if;
  elsif p_cle like 'fidelite_%' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 10000 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'Un nombre entier de 0 à 10 000' using errcode = '22023';
    end if;
  elsif p_cle = 'deconnexion_inactivite_min' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre de minutes' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 1440 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'De 0 (jamais) à 1 440 minutes' using errcode = '22023';
    end if;
  elsif p_cle in ('credit_delai_jours', 'fournisseur_delai_jours') then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre de jours' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 1 or v_nb > 365 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'De 1 à 365 jours' using errcode = '22023';
    end if;
  elsif p_cle = 'promo_globale_pct' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un pourcentage' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 90 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'La promotion va de 0 à 90 %%' using errcode = '22023';
    end if;
  elsif p_cle in ('promo_globale_debut', 'promo_globale_fin') then
    -- Une chaîne vide : pas de date.
    if jsonb_typeof(p_valeur) <> 'string' then
      raise exception 'Valeur attendue : une date' using errcode = '22023';
    end if;
    if (p_valeur #>> '{}') <> '' then
      perform (p_valeur #>> '{}')::timestamptz;
    end if;
  elsif p_cle = 'promo_globale_active' then
    if jsonb_typeof(p_valeur) <> 'boolean' then
      raise exception 'Valeur attendue : activée ou désactivée' using errcode = '22023';
    end if;
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
  if p_cle in ('promo_globale_debut', 'promo_globale_fin') and exists (
       select 1 from public.parametres d, public.parametres f
        where d.cle = 'promo_globale_debut' and f.cle = 'promo_globale_fin'
          and (d.valeur #>> '{}') <> '' and (f.valeur #>> '{}') <> ''
          and (f.valeur #>> '{}')::timestamptz <= (d.valeur #>> '{}')::timestamptz) then
    raise exception 'La fin de la promotion doit suivre son début' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. Blocage de la vente
-- ---------------------------------------------------------------------
alter table public.produits add column vente_bloquee boolean not null default false;
alter table public.produits add column motif_blocage text check (length(motif_blocage) <= 200);
alter table public.produits_boutique add column vente_bloquee boolean not null default false;
alter table public.produits_boutique add column motif_blocage text check (length(motif_blocage) <= 200);

-- Partout : la direction ; dans un lieu : la gérante de ce lieu ou la direction.
create function public.bloquer_vente(p_produit uuid, p_boutique uuid, p_bloque boolean, p_motif text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.produits where id = p_produit) then raise exception 'Produit inconnu' using errcode = '22023'; end if;
  if p_bloque and coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Indiquez pourquoi le produit n''est pas disponible' using errcode = '22023'; end if;
  if p_boutique is null then
    if not exists (select 1 from public.profils where id = (select auth.uid()) and actif and role in ('super_admin', 'responsable_enseigne')) then
      raise exception 'Seule la direction retire un produit de la vente partout' using errcode = '42501';
    end if;
    update public.produits set vente_bloquee = p_bloque, motif_blocage = case when p_bloque then left(trim(p_motif), 200) end where id = p_produit;
  else
    if not public.peut_gerer_boutique(p_boutique) then
      raise exception 'Seule la gérante retire un produit de la vente dans sa boutique' using errcode = '42501';
    end if;
    insert into public.produits_boutique (boutique_id, produit_id, vente_bloquee, motif_blocage, maj_par)
    values (p_boutique, p_produit, p_bloque, case when p_bloque then left(trim(p_motif), 200) end, (select auth.uid()))
    on conflict (boutique_id, produit_id) do update
      set vente_bloquee = excluded.vente_bloquee, motif_blocage = excluded.motif_blocage, maj_le = now(), maj_par = excluded.maj_par;
  end if;
end $$;

create function public.controler_ligne_vente() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_boutique uuid; v_nom text; v_motif text;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  select boutique_id into v_boutique from public.ventes where id = new.vente_id;
  select p.nom || coalesce(' ' || p.variante, ''), coalesce(case when p.vente_bloquee then p.motif_blocage end, case when pb.vente_bloquee then pb.motif_blocage end)
    into v_nom, v_motif
    from public.produits p left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = v_boutique
   where p.id = new.produit_id and (p.vente_bloquee or coalesce(pb.vente_bloquee, false));
  if v_nom is not null then
    raise exception '« % » n''est pas disponible à la vente (%)', v_nom, coalesce(v_motif, 'retiré de la vente') using errcode = '42501';
  end if;
  return new;
end $$;
create trigger vente_bloquee before insert on public.lignes_vente for each row execute function public.controler_ligne_vente();

-- ---------------------------------------------------------------------
-- 2. Promotion sur tout le magasin
-- ---------------------------------------------------------------------
create function public.promo_globale_pct() returns int
language sql stable security definer set search_path = '' as $$
  select case when coalesce((select (valeur #>> '{}')::boolean from public.parametres where cle = 'promo_globale_active' and jsonb_typeof(valeur) = 'boolean'), false)
               and coalesce((select (valeur #>> '{}')::timestamptz <= now() from public.parametres where cle = 'promo_globale_debut' and (valeur #>> '{}') <> ''), true)
               and coalesce((select (valeur #>> '{}')::timestamptz > now() from public.parametres where cle = 'promo_globale_fin' and (valeur #>> '{}') <> ''), true)
              then coalesce((select (valeur #>> '{}')::int from public.parametres where cle = 'promo_globale_pct' and jsonb_typeof(valeur) = 'number'), 0)
              else 0 end
$$;

-- Prix appliqué : le plus bas entre la promotion du produit et la promotion
-- générale ; sinon le prix de la boutique, sinon celui du catalogue.
create or replace function public.prix_effectif(p_boutique uuid, p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select case
           when pb.actif is false then null
           else least(
             case when pb.prix_promo is not null
                       and (pb.promo_debut is null or pb.promo_debut <= now())
                       and (pb.promo_fin is null or pb.promo_fin > now()) then pb.prix_promo end,
             round(coalesce(pb.prix_vente, p.prix_vente) * (100 - public.promo_globale_pct()) / 100.0)::int,
             coalesce(pb.prix_vente, p.prix_vente))
         end
    from public.produits p
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
   where p.id = p_produit and p.actif
$$;

-- Catalogue de la caisse : avec la disponibilité à la vente.
drop function public.catalogue_boutique(uuid);
create function public.catalogue_boutique(p_boutique uuid)
returns table (produit_id uuid, nom text, marque text, variante text, code_barres text, categorie_id uuid,
               prix int, prix_normal int, en_promo boolean, quantite int, seuil_alerte int, en_ligne boolean,
               vente_bloquee boolean, motif_blocage text)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.nom, p.marque, p.variante, p.code_barres, p.categorie_id,
         public.prix_effectif(p_boutique, p.id),
         coalesce(pb.prix_vente, p.prix_vente),
         public.prix_effectif(p_boutique, p.id) < coalesce(pb.prix_vente, p.prix_vente),
         coalesce(s.quantite, 0), coalesce(s.seuil_alerte, 0), coalesce(pb.en_ligne, false),
         p.vente_bloquee or coalesce(pb.vente_bloquee, false),
         coalesce(case when p.vente_bloquee then p.motif_blocage end, case when pb.vente_bloquee then pb.motif_blocage end)
    from public.produits p
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
    left join public.stocks s on s.produit_id = p.id and s.boutique_id = p_boutique
   where p.actif and coalesce(pb.actif, true)
   order by p.nom
$$;

revoke execute on function public.bloquer_vente(uuid, uuid, boolean, text), public.controler_ligne_vente(), public.promo_globale_pct(),
  public.catalogue_boutique(uuid) from public, anon;
revoke execute on function public.controler_ligne_vente() from authenticated;
grant execute on function public.bloquer_vente(uuid, uuid, boolean, text), public.promo_globale_pct(), public.catalogue_boutique(uuid) to authenticated;
