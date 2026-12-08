-- =====================================================================
-- 00071 Arrivage : le refus d'un produit supprimé du catalogue donne son nom.
-- =====================================================================
-- Avant : « Produit inconnu ou retiré du catalogue », sans dire lequel. Un arrivage commencé avant la suppression d'un
-- doublon restait bloqué sans qu'on sache quelle ligne retirer.
do $$
declare v text;
begin
  v := pg_get_functiondef('public.enregistrer_reception(jsonb)'::regprocedure);
  v := replace(v,
    'raise exception ''Produit inconnu ou retiré du catalogue'';',
    'raise exception ''Produit retiré du catalogue : %. Retirez cette ligne de l''''arrivage et scannez le bon produit.'','
      || ' coalesce((select nom || coalesce('' '' || variante, '''') from public.produits where id = (l->>''produit_id'')::uuid), ''produit inconnu'');');
  if position('Produit retiré du catalogue : %' in v) = 0 then raise exception 'enregistrer_reception : texte attendu introuvable'; end if;
  execute v;
end $$;
