-- =====================================================================
-- 00054 Transferts : autorisation de la direction
-- =====================================================================
-- Tout transfert (boutique → boutique, magasin → boutique, magasin →
-- magasin, boutique → magasin) passe par une autorisation donnée par la
-- Directrice ou l'Assistante de direction (comptes super_admin). Tant
-- qu'il n'est pas autorisé, personne ne le prépare ni ne l'expédie.
-- La direction peut expédier directement : son expédition vaut
-- autorisation (elle est notée comme telle dans les étapes).
-- Une sortie de magasin faite par un responsable devient une demande à
-- autoriser ; faite par la direction, elle part tout de suite.

-- Autorise d'office un transfert en attente quand c'est la direction qui agit ;
-- sinon refuse l'étape demandée.
create function public.exiger_autorisation_transfert(p_transfert uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_statut public.statut_transfert;
begin
  select statut into v_statut from public.transferts where id = p_transfert;
  if v_statut <> 'demande' then return; end if;
  if not public.est_super_admin() then
    raise exception 'Ce transfert attend l''autorisation de la Directrice ou de l''Assistante' using errcode = '42501';
  end if;
  update public.transferts set statut = 'valide', valide_par = (select auth.uid()), valide_le = now() where id = p_transfert;
  update public.lignes_transfert set quantite_validee = quantite_demandee where transfert_id = p_transfert and quantite_validee is null;
  perform public.noter_etape(p_transfert, 'validation', 'Autorisé par la direction');
end $$;
revoke execute on function public.exiger_autorisation_transfert(uuid) from public, anon, authenticated;

-- Validation : la direction seulement.
create or replace function public.valider_transfert(p_transfert uuid, p_lignes jsonb default null, p_commentaire text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int; v_stock int; v_modif boolean := false; v_total int := 0;
begin
  perform public.exiger_droit('transfert_valider');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.est_super_admin() then
    raise exception 'Seules la Directrice et l''Assistante autorisent un transfert' using errcode = '42501';
  end if;
  if t.statut <> 'demande' then raise exception 'Seule une demande en attente se valide'; end if;
  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    v_qte := null;
    if p_lignes is not null then
      select (e->>'quantite')::int into v_qte from jsonb_array_elements(p_lignes) e where (e->>'produit_id')::uuid = lt.produit_id;
    end if;
    v_qte := coalesce(v_qte, lt.quantite_demandee);
    if v_qte < 0 then raise exception 'Quantité validée invalide'; end if;
    select quantite into v_stock from public.stocks where boutique_id = t.source_id and produit_id = lt.produit_id;
    if v_qte > coalesce(v_stock, 0) then
      raise exception 'Stock insuffisant au départ pour valider (% en stock)', coalesce(v_stock, 0);
    end if;
    if v_qte <> lt.quantite_demandee then v_modif := true; end if;
    update public.lignes_transfert set quantite_validee = v_qte where transfert_id = p_transfert and produit_id = lt.produit_id;
    v_total := v_total + v_qte;
  end loop;
  if v_total = 0 then raise exception 'Rien à valider : refusez plutôt la demande'; end if;
  if v_modif and coalesce(length(trim(p_commentaire)), 0) < 3 then raise exception 'Les quantités ont changé : expliquez-le dans le commentaire'; end if;
  update public.transferts set statut = 'valide', valide_par = (select auth.uid()), valide_le = now(),
         commentaire_validation = nullif(left(trim(p_commentaire), 300), '') where id = p_transfert;
  perform public.noter_etape(p_transfert, 'validation', p_commentaire, p_lignes);
end $$;

-- Préparation : seulement après l'autorisation.
create or replace function public.preparer_transfert(p_transfert uuid, p_lignes jsonb, p_observation text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int; v_cible int; v_stock int; v_manques jsonb := '[]';
begin
  perform public.exiger_droit('transfert_preparer');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_stock(t.source_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock du lieu de départ préparent' using errcode = '42501';
  end if;
  if t.statut not in ('demande', 'valide', 'prepare') then raise exception 'Ce transfert ne se prépare plus'; end if;
  perform public.exiger_autorisation_transfert(p_transfert);
  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    select (e->>'quantite')::int into v_qte from jsonb_array_elements(p_lignes) e where (e->>'produit_id')::uuid = lt.produit_id;
    v_qte := coalesce(v_qte, 0);
    v_cible := coalesce(lt.quantite_validee, lt.quantite_demandee);
    if v_qte < 0 or v_qte > v_cible then raise exception 'On ne prépare pas plus que la quantité % (% prévue)', case when lt.quantite_validee is null then 'demandée' else 'validée' end, v_cible; end if;
    select quantite into v_stock from public.stocks where boutique_id = t.source_id and produit_id = lt.produit_id;
    if v_qte > coalesce(v_stock, 0) then raise exception 'Stock insuffisant au départ (% en stock)', coalesce(v_stock, 0); end if;
    if v_qte < v_cible then v_manques := v_manques || jsonb_build_object('produit_id', lt.produit_id, 'prevu', v_cible, 'prepare', v_qte); end if;
    update public.lignes_transfert set quantite_preparee = v_qte where transfert_id = p_transfert and produit_id = lt.produit_id;
  end loop;
  update public.transferts set statut = 'prepare', prepare_par = (select auth.uid()), prepare_le = now(),
         observation_preparation = nullif(left(trim(p_observation), 300), '') where id = p_transfert;
  perform public.noter_etape(p_transfert, 'preparation', p_observation, jsonb_build_object('lignes', p_lignes, 'manques', v_manques));
  return jsonb_build_object('manques', v_manques);
end $$;

-- Expédition : seulement après l'autorisation (celle de la direction vaut autorisation).
create or replace function public.expedier_transfert_complet(p_transfert uuid, p_lignes jsonb, p_transporteur text default null, p_observation text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int; v_max int; v_stock int; v_total int := 0;
begin
  perform public.exiger_droit('transfert_expedier');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_stock(t.source_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock de la boutique sollicitée peuvent expédier' using errcode = '42501';
  end if;
  if t.statut not in ('demande', 'valide', 'prepare') then raise exception 'Demande déjà traitée'; end if;
  perform public.exiger_autorisation_transfert(p_transfert);
  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    v_qte := null;
    if p_lignes is not null then
      select (e->>'quantite')::int into v_qte from jsonb_array_elements(p_lignes) e where (e->>'produit_id')::uuid = lt.produit_id;
    end if;
    v_max := coalesce(lt.quantite_preparee, lt.quantite_validee, lt.quantite_demandee);
    v_qte := coalesce(v_qte, case when p_lignes is null then v_max else 0 end);
    if v_qte < 0 or v_qte > v_max then raise exception 'Quantité expédiée invalide (% au plus)', v_max; end if;
    if v_qte > 0 then
      select quantite into v_stock from public.stocks where boutique_id = t.source_id and produit_id = lt.produit_id for update;
      if coalesce(v_stock, 0) < v_qte then raise exception 'Stock insuffisant pour expédier (% en stock)', coalesce(v_stock, 0); end if;
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (t.source_id, lt.produit_id, 'transfert_sortie', -v_qte, t.id, 'Transfert n° ' || t.numero, (select auth.uid()));
    end if;
    update public.lignes_transfert set quantite_expediee = v_qte where transfert_id = p_transfert and produit_id = lt.produit_id;
    v_total := v_total + v_qte;
  end loop;
  if v_total = 0 then raise exception 'Rien à expédier : refusez plutôt la demande'; end if;
  update public.transferts set statut = 'expedie', traite_par = (select auth.uid()), traite_le = now(),
         expedie_par = (select auth.uid()), expedie_le = now(),
         transporteur = nullif(left(trim(p_transporteur), 120), ''), observation_expedition = nullif(left(trim(p_observation), 300), '')
   where id = p_transfert;
  perform public.noter_etape(p_transfert, 'expedition', p_observation, jsonb_build_object('transporteur', p_transporteur, 'lignes', p_lignes));
end $$;

-- Sortie de magasin : directe pour la direction, demande à autoriser pour les autres.
create or replace function public.sortir_magasin(p_magasin uuid, p_destination uuid, p_lignes jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; l jsonb; v_qte int; v_stock int; v_produit uuid; v_direct boolean := public.est_super_admin();
begin
  perform public.exiger_droit('transfert_expedier');
  if not exists (select 1 from public.boutiques where id = p_magasin and magasin_general) then
    raise exception 'La sortie se fait depuis un magasin' using errcode = '22023';
  end if;
  if not public.peut_gerer_stock(p_magasin) then
    raise exception 'Seuls la direction et les responsables du magasin font une sortie' using errcode = '42501';
  end if;
  if p_destination = p_magasin or not exists (select 1 from public.boutiques where id = p_destination and actif) then
    raise exception 'Boutique de destination invalide' using errcode = '22023';
  end if;
  if not public.route_autorisee(p_magasin, p_destination) then
    raise exception 'Ce transfert n''est pas autorisé entre ces deux lieux' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 or jsonb_array_length(p_lignes) > 200 then
    raise exception 'Aucun produit à sortir';
  end if;
  if v_direct then
    insert into public.transferts (source_id, destination_id, statut, note, demande_par, valide_par, valide_le, traite_par, traite_le, expedie_par, expedie_le, motif)
    values (p_magasin, p_destination, 'expedie', nullif(trim(p_note), ''), (select auth.uid()), (select auth.uid()), now(), (select auth.uid()), now(),
            (select auth.uid()), now(), 'Sortie de magasin')
    returning id into v_id;
  else
    insert into public.transferts (source_id, destination_id, statut, note, demande_par, motif)
    values (p_magasin, p_destination, 'demande', nullif(trim(p_note), ''), (select auth.uid()), 'Sortie de magasin')
    returning id into v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    v_produit := (l->>'produit_id')::uuid; v_qte := (l->>'quantite')::int;
    if v_qte is null or v_qte <= 0 then raise exception 'Quantité invalide'; end if;
    select quantite into v_stock from public.stocks where boutique_id = p_magasin and produit_id = v_produit for update;
    if coalesce(v_stock, 0) < v_qte then
      raise exception 'Stock insuffisant au magasin (% en stock)', coalesce(v_stock, 0);
    end if;
    if v_direct then
      insert into public.lignes_transfert (transfert_id, produit_id, quantite_demandee, quantite_validee, quantite_expediee)
      values (v_id, v_produit, v_qte, v_qte, v_qte);
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (p_magasin, v_produit, 'transfert_sortie', -v_qte, v_id, 'Sortie de magasin', (select auth.uid()));
    else
      insert into public.lignes_transfert (transfert_id, produit_id, quantite_demandee) values (v_id, v_produit, v_qte);
    end if;
  end loop;
  perform public.noter_etape(v_id, case when v_direct then 'expedition' else 'demande' end, p_note, jsonb_build_object('sortie_magasin', true));
  return v_id;
end $$;

-- Notifications : une demande va aussi à la direction, qui doit l'autoriser.
create or replace function public.notifier_transfert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_src text; v_dst text; v_n text := 'n° ' || new.numero; v_lien text := '/transferts/' || new.id;
begin
  if tg_op = 'UPDATE' and old.statut = new.statut then return new; end if;
  select nom into v_src from public.boutiques where id = new.source_id;
  select nom into v_dst from public.boutiques where id = new.destination_id;
  case new.statut
    when 'demande' then
      perform public.notifier(public.directrices(), 'transfert', 'important',
        'Transfert à autoriser', v_src || ' → ' || v_dst || ' (' || v_n || ') attend votre autorisation', v_lien, 'autoriser:' || v_lien);
      perform public.notifier(public.responsables_boutique(new.source_id) || public.responsables_boutique(new.destination_id), 'transfert', 'important',
        'Nouvelle demande de transfert', v_dst || ' attend des produits de ' || v_src || ' (' || v_n || ')', v_lien, v_lien);
    when 'valide' then perform public.notifier(public.responsables_boutique(new.source_id) || public.responsables_boutique(new.destination_id) || new.demande_par, 'transfert', 'information',
      'Transfert autorisé, à préparer', 'Le transfert ' || v_n || ' de ' || v_src || ' vers ' || v_dst || ' est autorisé par la direction', v_lien, v_lien);
    when 'prepare' then perform public.notifier(public.responsables_boutique(new.destination_id), 'transfert', 'information',
      'Transfert prêt à partir', 'Le transfert ' || v_n || ' est préparé à ' || v_src, v_lien, v_lien);
    when 'expedie' then perform public.notifier(public.equipe_boutique(new.destination_id), 'transfert', 'information',
      'Transfert en route', v_src || ' a expédié le transfert ' || v_n || coalesce(' (transport : ' || new.transporteur || ')', ''), v_lien, v_lien);
    when 'partiel' then perform public.notifier(public.responsables_boutique(new.source_id), 'transfert', 'important',
      'Transfert reçu en partie', v_dst || ' a reçu une partie du transfert ' || v_n || ' ; le reste est en transit', v_lien, v_lien);
    when 'ecart' then perform public.notifier(public.responsables_boutique(new.source_id) || public.responsables_boutique(new.destination_id), 'transfert', 'urgent',
      'Écart de réception', 'Le transfert ' || v_n || ' de ' || v_src || ' vers ' || v_dst || ' présente un écart à régler', v_lien, v_lien);
    when 'refuse' then perform public.notifier(public.responsables_boutique(new.destination_id) || new.demande_par, 'transfert', 'important',
      'Demande refusée', v_src || ' a refusé la demande ' || v_n || coalesce(' : ' || new.motif_refus, ''), v_lien, v_lien);
    when 'annule' then perform public.notifier(public.responsables_boutique(new.source_id) || public.responsables_boutique(new.destination_id), 'transfert', 'information',
      'Transfert annulé', 'Le transfert ' || v_n || ' est annulé', v_lien, v_lien);
    when 'recu' then perform public.notifier(public.responsables_boutique(new.source_id), 'transfert', 'information',
      'Transfert reçu', v_dst || ' a bien reçu le transfert ' || v_n, v_lien, v_lien);
    else null;
  end case;
  return new;
end $$;
