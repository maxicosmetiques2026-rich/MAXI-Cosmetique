-- Sauvegarde et restauration, réservées à la Directrice.
--
-- exporter_sauvegarde() rend toutes les données de gestion du groupe en un seul
-- document JSON (référentiel, stock, ventes, transferts, réglages). Les messages
-- privés, les abonnements aux notifications et le journal d'audit n'y figurent pas.
--
-- restaurer_sauvegarde(doc) ne détruit et n'écrase jamais rien : elle remet les
-- lignes absentes de la base (on conflict do nothing) et fait réapparaître les
-- boutiques et enseignes supprimées depuis la sauvegarde. Le stock n'est pas
-- recopié tel quel : il se reconstruit à partir des mouvements remis en place,
-- comme pour toute opération normale. Chaque restauration est inscrite au journal.

create function public.exporter_sauvegarde() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  doc jsonb;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut exporter la base.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'format', 'maxi-sauvegarde',
    'version', 1,
    'cree_le', now(),
    'tables', jsonb_build_object(
      'enseignes',          coalesce((select jsonb_agg(to_jsonb(t)) from public.enseignes t), '[]'),
      'boutiques',          coalesce((select jsonb_agg(to_jsonb(t)) from public.boutiques t), '[]'),
      'parametres',         coalesce((select jsonb_agg(to_jsonb(t)) from public.parametres t), '[]'),
      'categories',         coalesce((select jsonb_agg(to_jsonb(t) order by t.parent_id nulls first) from public.categories t), '[]'),
      'produits',           coalesce((select jsonb_agg(to_jsonb(t)) from public.produits t), '[]'),
      'produits_boutique',  coalesce((select jsonb_agg(to_jsonb(t)) from public.produits_boutique t), '[]'),
      'affectations',       coalesce((select jsonb_agg(to_jsonb(t)) from public.affectations t), '[]'),
      'stocks',             coalesce((select jsonb_agg(to_jsonb(t)) from public.stocks t), '[]'),
      'ventes',             coalesce((select jsonb_agg(to_jsonb(t)) from public.ventes t), '[]'),
      'lignes_vente',       coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_vente t), '[]'),
      'clotures_caisse',    coalesce((select jsonb_agg(to_jsonb(t)) from public.clotures_caisse t), '[]'),
      'transferts',         coalesce((select jsonb_agg(to_jsonb(t)) from public.transferts t), '[]'),
      'lignes_transfert',   coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_transfert t), '[]'),
      'mouvements_stock',   coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_stock t), '[]')
    )
  ) into doc;
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values (auth.uid(), 'EXPORT', 'sauvegarde', null, null, null);
  return doc;
end $$;

create function public.restaurer_sauvegarde(p_doc jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t jsonb;
  n int;
  bilan jsonb := '{}';
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut restaurer la base.' using errcode = '42501';
  end if;
  if p_doc is null or p_doc->>'format' is distinct from 'maxi-sauvegarde' or jsonb_typeof(p_doc->'tables') <> 'object' then
    raise exception 'Ce fichier n’est pas une sauvegarde MAXI.' using errcode = '22023';
  end if;
  if pg_column_size(p_doc) > 50 * 1024 * 1024 then
    raise exception 'Sauvegarde trop volumineuse.' using errcode = '22023';
  end if;
  t := p_doc->'tables';

  insert into public.enseignes select * from jsonb_populate_recordset(null::public.enseignes, coalesce(t->'enseignes', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('enseignes', n);
  update public.enseignes e set supprimee_le = null
    from jsonb_populate_recordset(null::public.enseignes, coalesce(t->'enseignes', '[]')) s
    where e.id = s.id and e.supprimee_le is not null and s.supprimee_le is null;

  insert into public.boutiques select * from jsonb_populate_recordset(null::public.boutiques, coalesce(t->'boutiques', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('boutiques', n);
  update public.boutiques b set supprimee_le = null
    from jsonb_populate_recordset(null::public.boutiques, coalesce(t->'boutiques', '[]')) s
    where b.id = s.id and b.supprimee_le is not null and s.supprimee_le is null;

  insert into public.parametres select * from jsonb_populate_recordset(null::public.parametres, coalesce(t->'parametres', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('parametres', n);

  -- Les catégories sont triées par niveau pour que les catégories mères passent avant leurs sous-catégories.
  insert into public.categories select * from jsonb_populate_recordset(null::public.categories, coalesce(t->'categories', '[]')) s order by s.parent_id nulls first on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('categories', n);

  insert into public.produits select * from jsonb_populate_recordset(null::public.produits, coalesce(t->'produits', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('produits', n);

  insert into public.produits_boutique select * from jsonb_populate_recordset(null::public.produits_boutique, coalesce(t->'produits_boutique', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('produits_boutique', n);

  -- Les affectations visent des comptes : on ne remet que celles dont le compte existe encore.
  insert into public.affectations select s.* from jsonb_populate_recordset(null::public.affectations, coalesce(t->'affectations', '[]')) s
    where exists (select 1 from public.profils p where p.id = s.profil_id) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('affectations', n);

  -- Seuils d'alerte : la ligne de stock est créée à zéro, les mouvements la rempliront.
  insert into public.stocks (boutique_id, produit_id, quantite, seuil_alerte)
    select s.boutique_id, s.produit_id, 0, s.seuil_alerte
    from jsonb_populate_recordset(null::public.stocks, coalesce(t->'stocks', '[]')) s
    where not exists (select 1 from public.stocks x where x.boutique_id = s.boutique_id and x.produit_id = s.produit_id)
      and not exists (select 1 from public.mouvements_stock m where m.boutique_id = s.boutique_id and m.produit_id = s.produit_id)
    on conflict do nothing;

  -- Les clôtures passent avant les ventes qui s'y rattachent ; l'écart se recalcule seul.
  insert into public.clotures_caisse (id, boutique_id, cloturee_par, cloturee_le, nb_ventes, especes_attendues, especes_comptees, mobile_attendu, commentaire)
    select s.id, s.boutique_id, s.cloturee_par, s.cloturee_le, s.nb_ventes, s.especes_attendues, s.especes_comptees, s.mobile_attendu, s.commentaire
    from jsonb_populate_recordset(null::public.clotures_caisse, coalesce(t->'clotures_caisse', '[]')) s on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('clotures_caisse', n);

  insert into public.ventes overriding system value select * from jsonb_populate_recordset(null::public.ventes, coalesce(t->'ventes', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('ventes', n);

  insert into public.lignes_vente select * from jsonb_populate_recordset(null::public.lignes_vente, coalesce(t->'lignes_vente', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('lignes_vente', n);


  insert into public.transferts overriding system value select * from jsonb_populate_recordset(null::public.transferts, coalesce(t->'transferts', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('transferts', n);

  insert into public.lignes_transfert select * from jsonb_populate_recordset(null::public.lignes_transfert, coalesce(t->'lignes_transfert', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('lignes_transfert', n);

  -- Les mouvements absents sont rejoués dans l'ordre : le stock se reconstruit seul.
  insert into public.mouvements_stock overriding system value
    select * from jsonb_populate_recordset(null::public.mouvements_stock, coalesce(t->'mouvements_stock', '[]')) s order by s.id
    on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('mouvements_stock', n);
  perform setval(pg_get_serial_sequence('public.mouvements_stock', 'id'), greatest((select max(id) from public.mouvements_stock), 1));

  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values (auth.uid(), 'RESTAURATION', 'sauvegarde', null, null, bilan);
  return bilan;
end $$;

revoke all on function public.exporter_sauvegarde() from public, anon;
revoke all on function public.restaurer_sauvegarde(jsonb) from public, anon;
grant execute on function public.exporter_sauvegarde() to authenticated;
grant execute on function public.restaurer_sauvegarde(jsonb) to authenticated;
