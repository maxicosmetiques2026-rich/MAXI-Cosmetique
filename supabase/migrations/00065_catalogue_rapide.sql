-- Catalogue d'une boutique (Stock, Caisse) beaucoup plus rapide.
-- Avant : pour CHAQUE produit, prix_effectif était appelé deux fois, et relisait à chaque fois
-- les réglages de promotion, les promotions de catégorie et la marge minimale (des milliers de
-- petites requêtes : environ 3,5 s pour 800 produits). Maintenant tout est calculé en une fois.
-- Mêmes résultats qu'avant ; les règles d'accès (RLS) de la boutique restent celles de l'appelant.

-- Prix minimal de vente de chaque produit (prix minimum fixé, ou marge minimale sur le prix d'achat).
-- Fonction « definer » : le prix d'achat reste caché, seul le minimum sort (comme minimum_vente).
create or replace function public.minimums_vente() returns table (produit_id uuid, minimum int)
language sql stable security definer set search_path = '' as $$
  with r as (select public.parametre_entier('marge_minimale_pct', 0) as marge)
  select p.id, nullif(greatest(coalesce(p.prix_minimum, 0),
           case when r.marge > 0 and p.prix_achat is not null then ceil(p.prix_achat * 100.0 / (100 - r.marge))::int else 0 end), 0)
    from public.produits p cross join r
   where p.actif
$$;

-- Réduction de catégorie en cours pour chaque catégorie (la sienne ou celle de sa catégorie mère).
create or replace function public.promos_par_categorie() returns table (categorie_id uuid, pct int)
language sql stable security definer set search_path = '' as $$
  select c.id, max(pc.pct)::int
    from public.categories c
    join public.promotions_categories pc on pc.categorie_id in (c.id, c.parent_id)
   where pc.actif and (pc.debut is null or pc.debut <= now()) and (pc.fin is null or pc.fin > now())
   group by c.id
$$;

create or replace function public.catalogue_boutique(p_boutique uuid)
returns table (produit_id uuid, nom text, marque text, variante text, code_barres text, categorie_id uuid,
               prix integer, prix_normal integer, en_promo boolean, quantite integer, seuil_alerte integer, en_ligne boolean,
               vente_bloquee boolean, motif_blocage text, prix_minimum integer, est_pack boolean)
language sql stable set search_path = '' as $$
  with g as (select public.promo_globale_pct() as pct),
       pr as (select * from public.promos_par_categorie()),
       mn as (select * from public.minimums_vente())
  select p.id, p.nom, p.marque, p.variante, p.code_barres, p.categorie_id,
         x.prix, n.normal, x.prix < n.normal,
         case when p.est_pack then public.disponibilite_pack(p_boutique, p.id) else coalesce(s.quantite, 0) end,
         coalesce(s.seuil_alerte, 0), coalesce(pb.en_ligne, false),
         p.vente_bloquee or coalesce(pb.vente_bloquee, false),
         coalesce(case when p.vente_bloquee then p.motif_blocage end, case when pb.vente_bloquee then pb.motif_blocage end),
         mn.minimum, p.est_pack
    from public.produits p
    cross join g
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
    left join public.stocks s on s.produit_id = p.id and s.boutique_id = p_boutique
    left join pr on pr.categorie_id = p.categorie_id
    left join mn on mn.produit_id = p.id
    cross join lateral (select coalesce(pb.prix_vente, p.prix_vente) as normal) n
    cross join lateral (select least(n.normal, greatest(
               least(
                 case when pb.prix_promo is not null
                           and (pb.promo_debut is null or pb.promo_debut <= now())
                           and (pb.promo_fin is null or pb.promo_fin > now()) then pb.prix_promo end,
                 round(n.normal * (100 - greatest(g.pct, coalesce(pr.pct, 0))) / 100.0)::int,
                 n.normal),
               mn.minimum)) as prix) x
   where p.actif and coalesce(pb.actif, true)
   order by p.nom
$$;

revoke execute on function public.minimums_vente(), public.promos_par_categorie() from public, anon;
grant execute on function public.minimums_vente(), public.promos_par_categorie(), public.catalogue_boutique(uuid) to authenticated;
