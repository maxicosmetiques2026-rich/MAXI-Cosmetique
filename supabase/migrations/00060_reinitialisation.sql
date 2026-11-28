-- Réinitialisation de boutiques et de magasins (onglet Sauvegarde des Paramètres).
--
-- La direction choisit les lieux, puis ce qu'elle efface :
--   ventes      : ventes, caisse (sessions, mouvements, clôtures, sorties), retours,
--                 crédits clients, points de fidélité des ventes, commandes en ligne ;
--   stock       : quantités, lots, mouvements, pertes, inventaires, arrivages, étiquettes ;
--   transferts  : transferts partis du lieu ou arrivés au lieu ;
--   depenses    : dépenses, factures fournisseurs, budgets, mouvements des comptes du lieu.
-- Les produits, les prix, les clients, les comptes et le paramétrage ne sont jamais effacés.
--
-- Garde-fous : Directrice ou Assistante seulement, mot de confirmation obligatoire,
-- copie automatique de toute la base juste avant, trace dans le journal.

-- Les registres restent inaltérables, sauf pendant une réinitialisation voulue par la direction.
-- Le journal, lui, ne s'efface jamais.
create or replace function public.interdire_modification() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and tg_table_name <> 'journal'
     and current_setting('maxi.reinitialisation', true) = 'oui' then
    return old;
  end if;
  raise exception 'Cette table est un registre : on ne modifie ni ne supprime une ligne (%).', tg_table_name;
end $$;

create or replace function public.credit_inalterable() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('maxi.reinitialisation', true) = 'oui' then
    return old;
  end if;
  if tg_op = 'UPDATE' and current_setting('maxi.report_echeance', true) = 'oui'
     and (to_jsonb(new) - array['echeance', 'echeance_motif']) = (to_jsonb(old) - array['echeance', 'echeance_motif']) then
    return new;
  end if;
  raise exception 'Ce registre est inaltérable' using errcode = '42501';
end $$;

-- Ce qui serait effacé, sans rien effacer : affiché avant la confirmation.
create or replace function public.apercu_reinitialisation(p_lieux uuid[], p_parties text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb := '{}';
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction peut réinitialiser des lieux.' using errcode = '42501';
  end if;
  if 'ventes' = any(p_parties) then
    r := r || jsonb_build_object(
      'ventes', (select count(*) from public.ventes where boutique_id = any(p_lieux)),
      'sessions_caisse', (select count(*) from public.sessions_caisse where boutique_id = any(p_lieux)),
      'retours', (select count(*) from public.retours where boutique_id = any(p_lieux)),
      'commandes_en_ligne', (select count(*) from public.commandes_en_ligne where boutique_id = any(p_lieux)));
  end if;
  if 'stock' = any(p_parties) then
    r := r || jsonb_build_object(
      'produits_en_stock', (select count(*) from public.stocks where boutique_id = any(p_lieux) and quantite <> 0),
      'mouvements_stock', (select count(*) from public.mouvements_stock where boutique_id = any(p_lieux)),
      'receptions', (select count(*) from public.receptions where boutique_id = any(p_lieux)),
      'pertes', (select count(*) from public.pertes where boutique_id = any(p_lieux)),
      'inventaires', (select count(*) from public.inventaires where boutique_id = any(p_lieux)));
  end if;
  if 'transferts' = any(p_parties) then
    r := r || jsonb_build_object(
      'transferts', (select count(*) from public.transferts where source_id = any(p_lieux) or destination_id = any(p_lieux)));
  end if;
  if 'depenses' = any(p_parties) then
    r := r || jsonb_build_object(
      'depenses', (select count(*) from public.depenses where boutique_id = any(p_lieux)),
      'factures', (select count(*) from public.factures where boutique_id = any(p_lieux)));
  end if;
  return r;
end $$;

create or replace function public.reinitialiser_lieux(p_lieux uuid[], p_parties text[], p_confirmation text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb := '{}';
  n int;
  v_ventes uuid[]; v_sessions uuid[]; v_mvt_caisse bigint[]; v_lots uuid[]; v_mvt_stock bigint[];
  v_receptions uuid[]; v_transferts uuid[]; v_depenses uuid[]; v_factures uuid[];
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction peut réinitialiser des lieux.' using errcode = '42501';
  end if;
  if p_confirmation is distinct from 'REINITIALISER' then
    raise exception 'Tapez REINITIALISER pour confirmer.' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_lieux), 0) = 0 then
    raise exception 'Choisissez au moins une boutique ou un magasin.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_lieux) l where not exists (select 1 from public.boutiques b where b.id = l)) then
    raise exception 'Lieu inconnu.' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_parties), 0) = 0
     or exists (select 1 from unnest(p_parties) x where x not in ('ventes', 'stock', 'transferts', 'depenses')) then
    raise exception 'Choisissez ce qu’il faut réinitialiser.' using errcode = '22023';
  end if;

  -- Filet de sécurité : une copie complète de la base, restaurable depuis l'onglet Sauvegarde.
  perform public.sauvegarde_automatique();

  perform set_config('maxi.reinitialisation', 'oui', true);
  perform set_config('maxi.restauration', 'oui', true);

  -- ---- Ventes et caisse ---------------------------------------------------
  if 'ventes' = any(p_parties) then
    select coalesce(array_agg(id), '{}') into v_ventes from public.ventes where boutique_id = any(p_lieux);
    select coalesce(array_agg(id), '{}') into v_sessions from public.sessions_caisse where boutique_id = any(p_lieux);
    select coalesce(array_agg(id), '{}') into v_mvt_caisse from public.mouvements_caisse
     where boutique_id = any(p_lieux) or session_id = any(v_sessions);

    delete from public.lignes_retour where retour_id in
      (select id from public.retours where boutique_id = any(p_lieux) or vente_id = any(v_ventes));
    delete from public.retours where boutique_id = any(p_lieux) or vente_id = any(v_ventes);
    delete from public.mouvements_points where vente_id = any(v_ventes);
    delete from public.mouvements_credit where boutique_id = any(p_lieux) or vente_id = any(v_ventes);
    delete from public.lignes_vente where vente_id = any(v_ventes);
    update public.depenses set mouvement_caisse_id = null where mouvement_caisse_id = any(v_mvt_caisse);
    delete from public.sorties_caisse where boutique_id = any(p_lieux) or mouvement_caisse_id = any(v_mvt_caisse);
    delete from public.ventes where id = any(v_ventes);
    get diagnostics n = row_count; r := r || jsonb_build_object('ventes', n);
    delete from public.mouvements_caisse where id = any(v_mvt_caisse);
    -- Sessions et clôtures se citent l'une l'autre : effacées dans la même instruction.
    with c as (delete from public.clotures_caisse where boutique_id = any(p_lieux) or session_id = any(v_sessions))
    delete from public.sessions_caisse where id = any(v_sessions);
    get diagnostics n = row_count; r := r || jsonb_build_object('sessions_caisse', n);
    delete from public.commandes_en_ligne where boutique_id = any(p_lieux);
    get diagnostics n = row_count; r := r || jsonb_build_object('commandes_en_ligne', n);
  end if;

  -- ---- Stock --------------------------------------------------------------
  if 'stock' = any(p_parties) then
    select coalesce(array_agg(id), '{}') into v_lots from public.lots where boutique_id = any(p_lieux);
    select coalesce(array_agg(id), '{}') into v_mvt_stock from public.mouvements_stock where boutique_id = any(p_lieux);
    select coalesce(array_agg(id), '{}') into v_receptions from public.receptions where boutique_id = any(p_lieux);

    delete from public.mouvements_lot where lot_id = any(v_lots) or mouvement_id = any(v_mvt_stock);
    delete from public.pertes where boutique_id = any(p_lieux) or lot_id = any(v_lots);
    delete from public.lots where id = any(v_lots);
    delete from public.mouvements_stock where id = any(v_mvt_stock);
    get diagnostics n = row_count; r := r || jsonb_build_object('mouvements_stock', n);
    delete from public.stocks where boutique_id = any(p_lieux);
    get diagnostics n = row_count; r := r || jsonb_build_object('stocks', n);
    delete from public.lignes_inventaire where inventaire_id in (select id from public.inventaires where boutique_id = any(p_lieux));
    delete from public.inventaires where boutique_id = any(p_lieux);
    delete from public.impressions_etiquettes where boutique_id = any(p_lieux) or reception_id = any(v_receptions);
    update public.factures set reception_id = null where reception_id = any(v_receptions);
    delete from public.receptions where id = any(v_receptions);
    get diagnostics n = row_count; r := r || jsonb_build_object('receptions', n);
    delete from public.arrivages where boutique_id = any(p_lieux);
  end if;

  -- ---- Transferts ---------------------------------------------------------
  if 'transferts' = any(p_parties) then
    select coalesce(array_agg(id), '{}') into v_transferts from public.transferts
     where source_id = any(p_lieux) or destination_id = any(p_lieux);
    delete from public.lignes_transfert where transfert_id = any(v_transferts);
    delete from public.etapes_transfert where transfert_id = any(v_transferts);
    delete from public.transferts where id = any(v_transferts);
    get diagnostics n = row_count; r := r || jsonb_build_object('transferts', n);
  end if;

  -- ---- Dépenses -----------------------------------------------------------
  if 'depenses' = any(p_parties) then
    select coalesce(array_agg(id), '{}') into v_depenses from public.depenses where boutique_id = any(p_lieux);
    select coalesce(array_agg(id), '{}') into v_factures from public.factures where boutique_id = any(p_lieux);
    update public.sorties_caisse set depense_id = null where depense_id = any(v_depenses);
    delete from public.depenses where id = any(v_depenses);
    get diagnostics n = row_count; r := r || jsonb_build_object('depenses', n);
    update public.depenses set facture_id = null where facture_id = any(v_factures);
    delete from public.factures where id = any(v_factures);
    get diagnostics n = row_count; r := r || jsonb_build_object('factures', n);
    delete from public.budgets where boutique_id = any(p_lieux);
    delete from public.mouvements_tresorerie where compte_id in
      (select id from public.comptes_tresorerie where boutique_id = any(p_lieux));
  end if;

  perform set_config('maxi.reinitialisation', '', true);
  perform set_config('maxi.restauration', '', true);

  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values ((select auth.uid()), 'REINITIALISATION', 'sauvegarde', null, null,
          jsonb_build_object('lieux', to_jsonb(p_lieux), 'parties', to_jsonb(p_parties), 'effaces', r));
  return r;
end $$;

revoke execute on function public.apercu_reinitialisation(uuid[], text[]), public.reinitialiser_lieux(uuid[], text[], text) from public, anon;
grant execute on function public.apercu_reinitialisation(uuid[], text[]), public.reinitialiser_lieux(uuid[], text[], text) to authenticated;
