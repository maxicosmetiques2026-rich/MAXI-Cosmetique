-- =====================================================================
-- 00022 : produits disponibles dans un lieu (pour demander un transfert)
-- =====================================================================
-- Pour demander des produits à une autre boutique, il faut voir ce qu'elle a.
-- Comme pour la recherche (disponibilites), on ne renvoie que le produit et la quantité.
create function public.stock_du_lieu(p_lieu uuid)
returns table (produit_id uuid, produit text, quantite int)
language sql stable security definer set search_path = '' as $$
  select p.id, p.nom || coalesce(' ' || p.variante, ''), s.quantite
    from public.stocks s
    join public.produits p on p.id = s.produit_id and p.actif
    join public.boutiques b on b.id = s.boutique_id and b.actif
   where public.est_actif() and s.boutique_id = p_lieu and s.quantite > 0
   order by p.nom
   limit 2000
$$;
revoke execute on function public.stock_du_lieu(uuid) from public, anon;
grant execute on function public.stock_du_lieu(uuid) to authenticated;
