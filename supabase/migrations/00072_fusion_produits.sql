-- =====================================================================
-- 00072 Fusion de deux fiches produit (doublons).
-- =====================================================================
-- Un même article a parfois été créé deux fois sous deux noms différents. Supprimer le doublon ferait perdre son
-- stock et son historique. La fusion reporte TOUT ce qui concerne le doublon sur la fiche gardée, puis archive le
-- doublon (actif = false) :
--   * stock : additionné boutique par boutique (seuil d'alerte : le plus élevé) ;
--   * ventes, retours, transferts, inventaires, commandes en ligne, tournées : lignes reportées (deux lignes du même
--     document pour les deux fiches sont additionnées ; si leurs prix diffèrent, la fusion est refusée) ;
--   * mouvements de stock, historique des prix, étapes de transfert, étiquettes imprimées (registres) : reportés ;
--   * lots, pertes, packs, prix par boutique, consultations du site, arrivages en cours : reportés ;
--   * code-barres et référence du doublon : repris par la fiche gardée si elle n'en a pas.
-- Réservé à la direction générale (super_admin). Chaque fusion est inscrite au journal des activités.

-- Les registres restent inaltérables, sauf pour le report d'un produit pendant une fusion.
create or replace function public.interdire_modification() returns trigger
language plpgsql set search_path to '' as $$
begin
  if tg_op = 'DELETE' and tg_table_name <> 'journal'
     and current_setting('maxi.reinitialisation', true) = 'oui' then
    return old;
  end if;
  if tg_op = 'UPDATE' and current_setting('maxi.fusion', true) = 'oui'
     and tg_table_name in ('mouvements_stock', 'historique_prix', 'etapes_transfert', 'impressions_etiquettes') then
    return new;
  end if;
  raise exception 'Cette table est un registre : on ne modifie ni ne supprime une ligne (%).', tg_table_name;
end $$;

create or replace function public.fusionner_produits(p_garder uuid, p_doublon uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  g public.produits; d public.produits;
  v_conflit text; n_stock int; n_ventes int; n_mvt int;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction peut fusionner des produits.' using errcode = '42501';
  end if;
  if p_garder is null or p_doublon is null or p_garder = p_doublon then
    raise exception 'Choisissez deux produits différents.';
  end if;
  select * into g from public.produits where id = p_garder for update;
  select * into d from public.produits where id = p_doublon for update;
  if g.id is null or d.id is null then raise exception 'Produit introuvable.'; end if;
  if g.est_pack <> d.est_pack then raise exception 'On ne fusionne pas un pack avec un produit simple.'; end if;
  if exists (select 1 from public.composants_pack where (pack_id = p_garder and composant_id = p_doublon) or (pack_id = p_doublon and composant_id = p_garder)) then
    raise exception 'L''un de ces produits est un composant de l''autre : fusion impossible.';
  end if;

  -- Deux lignes d'un même document à des prix différents : on ne peut pas les additionner sans fausser le document.
  select 'ticket de vente' into v_conflit from public.lignes_vente a join public.lignes_vente b using (vente_id)
    where a.produit_id = p_garder and b.produit_id = p_doublon and a.prix_unitaire <> b.prix_unitaire limit 1;
  if v_conflit is null then
    select 'commande en ligne' into v_conflit from public.lignes_commande_en_ligne a join public.lignes_commande_en_ligne b using (commande_id)
      where a.produit_id = p_garder and b.produit_id = p_doublon and a.prix_unitaire <> b.prix_unitaire limit 1;
  end if;
  if v_conflit is null then
    select 'sortie au marché' into v_conflit from public.lignes_tournee a join public.lignes_tournee b using (tournee_id)
      where a.produit_id = p_garder and b.produit_id = p_doublon and a.prix_unitaire is distinct from b.prix_unitaire limit 1;
  end if;
  if v_conflit is not null then
    raise exception 'Les deux produits figurent sur un même % à des prix différents : fusion impossible.', v_conflit;
  end if;

  perform set_config('maxi.fusion', 'oui', true);

  -- Stock : additionné lieu par lieu.
  select count(*) into n_stock from public.stocks where produit_id = p_doublon;
  insert into public.stocks (boutique_id, produit_id, quantite, seuil_alerte, maj_le)
    select boutique_id, p_garder, quantite, seuil_alerte, now() from public.stocks where produit_id = p_doublon
  on conflict (boutique_id, produit_id) do update
    set quantite = public.stocks.quantite + excluded.quantite,
        seuil_alerte = greatest(public.stocks.seuil_alerte, excluded.seuil_alerte), maj_le = now();
  delete from public.stocks where produit_id = p_doublon;

  -- Lignes de documents : additionnées si les deux fiches sont sur le même document, sinon simplement reportées.
  select count(*) into n_ventes from public.lignes_vente where produit_id = p_doublon;
  update public.lignes_vente a set quantite = a.quantite + b.quantite, remise = a.remise + b.remise
    from public.lignes_vente b where a.vente_id = b.vente_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  delete from public.lignes_vente b using public.lignes_vente a where a.vente_id = b.vente_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  update public.lignes_vente set produit_id = p_garder where produit_id = p_doublon;

  update public.lignes_retour a set quantite = a.quantite + b.quantite, montant = a.montant + b.montant
    from public.lignes_retour b where a.retour_id = b.retour_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  delete from public.lignes_retour b using public.lignes_retour a where a.retour_id = b.retour_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  update public.lignes_retour set produit_id = p_garder where produit_id = p_doublon;

  update public.lignes_transfert a set
      quantite_demandee = coalesce(a.quantite_demandee, 0) + coalesce(b.quantite_demandee, 0),
      quantite_validee = case when a.quantite_validee is null and b.quantite_validee is null then null else coalesce(a.quantite_validee, 0) + coalesce(b.quantite_validee, 0) end,
      quantite_preparee = case when a.quantite_preparee is null and b.quantite_preparee is null then null else coalesce(a.quantite_preparee, 0) + coalesce(b.quantite_preparee, 0) end,
      quantite_expediee = case when a.quantite_expediee is null and b.quantite_expediee is null then null else coalesce(a.quantite_expediee, 0) + coalesce(b.quantite_expediee, 0) end,
      quantite_recue = case when a.quantite_recue is null and b.quantite_recue is null then null else coalesce(a.quantite_recue, 0) + coalesce(b.quantite_recue, 0) end,
      quantite_endommagee = coalesce(a.quantite_endommagee, 0) + coalesce(b.quantite_endommagee, 0),
      quantite_regularisee = coalesce(a.quantite_regularisee, 0) + coalesce(b.quantite_regularisee, 0)
    from public.lignes_transfert b where a.transfert_id = b.transfert_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  delete from public.lignes_transfert b using public.lignes_transfert a where a.transfert_id = b.transfert_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  update public.lignes_transfert set produit_id = p_garder where produit_id = p_doublon;

  update public.lignes_inventaire a set
      quantite_comptee = case when a.quantite_comptee is null and b.quantite_comptee is null then null else coalesce(a.quantite_comptee, 0) + coalesce(b.quantite_comptee, 0) end,
      quantite_theorique = case when a.quantite_theorique is null and b.quantite_theorique is null then null else coalesce(a.quantite_theorique, 0) + coalesce(b.quantite_theorique, 0) end
    from public.lignes_inventaire b where a.inventaire_id = b.inventaire_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  delete from public.lignes_inventaire b using public.lignes_inventaire a where a.inventaire_id = b.inventaire_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  update public.lignes_inventaire set produit_id = p_garder where produit_id = p_doublon;

  update public.lignes_commande_en_ligne a set quantite = a.quantite + b.quantite
    from public.lignes_commande_en_ligne b where a.commande_id = b.commande_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  delete from public.lignes_commande_en_ligne b using public.lignes_commande_en_ligne a where a.commande_id = b.commande_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  update public.lignes_commande_en_ligne set produit_id = p_garder where produit_id = p_doublon;

  update public.lignes_tournee a set quantite_sortie = coalesce(a.quantite_sortie, 0) + coalesce(b.quantite_sortie, 0),
      quantite_retour = case when a.quantite_retour is null and b.quantite_retour is null then null else coalesce(a.quantite_retour, 0) + coalesce(b.quantite_retour, 0) end
    from public.lignes_tournee b where a.tournee_id = b.tournee_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  delete from public.lignes_tournee b using public.lignes_tournee a where a.tournee_id = b.tournee_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  update public.lignes_tournee set produit_id = p_garder where produit_id = p_doublon;

  -- Packs : le doublon comme composant ou comme pack.
  update public.composants_pack a set quantite = a.quantite + b.quantite
    from public.composants_pack b where a.pack_id = b.pack_id and a.composant_id = p_garder and b.composant_id = p_doublon;
  delete from public.composants_pack b using public.composants_pack a where a.pack_id = b.pack_id and a.composant_id = p_garder and b.composant_id = p_doublon;
  update public.composants_pack set composant_id = p_garder where composant_id = p_doublon;
  update public.composants_pack a set quantite = a.quantite + b.quantite
    from public.composants_pack b where a.composant_id = b.composant_id and a.pack_id = p_garder and b.pack_id = p_doublon;
  delete from public.composants_pack b using public.composants_pack a where a.composant_id = b.composant_id and a.pack_id = p_garder and b.pack_id = p_doublon;
  update public.composants_pack set pack_id = p_garder where pack_id = p_doublon;

  -- Prix par boutique : ceux de la fiche gardée priment ; ceux du doublon comblent les boutiques sans réglage.
  delete from public.produits_boutique b using public.produits_boutique a where a.boutique_id = b.boutique_id and a.produit_id = p_garder and b.produit_id = p_doublon;
  update public.produits_boutique set produit_id = p_garder where produit_id = p_doublon;

  update public.site_consultations a set vues = a.vues + b.vues
    from public.site_consultations b where a.jour = b.jour and a.produit_id = p_garder and b.produit_id = p_doublon;
  delete from public.site_consultations b using public.site_consultations a where a.jour = b.jour and a.produit_id = p_garder and b.produit_id = p_doublon;
  update public.site_consultations set produit_id = p_garder where produit_id = p_doublon;

  update public.lots set produit_id = p_garder where produit_id = p_doublon;
  update public.pertes set produit_id = p_garder where produit_id = p_doublon;

  -- Registres : seul le produit change.
  select count(*) into n_mvt from public.mouvements_stock where produit_id = p_doublon;
  update public.mouvements_stock set produit_id = p_garder where produit_id = p_doublon;
  update public.historique_prix set produit_id = p_garder where produit_id = p_doublon;
  update public.etapes_transfert set details = replace(details::text, p_doublon::text, p_garder::text)::jsonb
    where details::text like '%' || p_doublon::text || '%';
  update public.impressions_etiquettes set lignes = replace(lignes::text, p_doublon::text, p_garder::text)::jsonb
    where lignes::text like '%' || p_doublon::text || '%';
  -- Arrivages pas encore validés.
  update public.arrivages set lignes = replace(lignes::text, p_doublon::text, p_garder::text)::jsonb
    where lignes::text like '%' || p_doublon::text || '%';

  perform set_config('maxi.fusion', '', true);

  -- Le doublon est archivé ; ses codes passent à la fiche gardée si elle n'en a pas.
  update public.produits set actif = false, publie = false, code_barres = null, reference = null,
      nom = left(d.nom, 100) || ' (fusionné)'
    where id = p_doublon;
  update public.produits set
      code_barres = coalesce(g.code_barres, d.code_barres),
      reference = coalesce(g.reference, d.reference),
      marque = coalesce(g.marque, d.marque),
      photo_url = coalesce(g.photo_url, d.photo_url),
      prix_achat = coalesce(g.prix_achat, d.prix_achat)
    where id = p_garder;

  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values ((select auth.uid()), 'FUSION', 'produits', p_garder::text,
    jsonb_build_object('doublon', p_doublon, 'nom', d.nom, 'variante', d.variante, 'code_barres', d.code_barres),
    jsonb_build_object('garde', p_garder, 'nom', g.nom, 'variante', g.variante, 'stocks_reportes', n_stock, 'lignes_vente', n_ventes, 'mouvements', n_mvt));

  return jsonb_build_object('stocks', n_stock, 'ventes', n_ventes, 'mouvements', n_mvt);
end $$;

revoke execute on function public.fusionner_produits(uuid, uuid) from public, anon;
grant execute on function public.fusionner_produits(uuid, uuid) to authenticated;
