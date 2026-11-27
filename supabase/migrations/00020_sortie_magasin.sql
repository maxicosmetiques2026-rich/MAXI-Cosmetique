-- =====================================================================
-- 00020 : sortie de magasin vers une boutique
-- =====================================================================
-- Le magasin fait sortir un produit ou un lot de produits pour une boutique,
-- sans attendre de demande : le transfert part directement « expédié ».
-- Le stock du magasin baisse tout de suite ; la boutique confirme la réception
-- (recevoir_transfert), ce qui fait entrer le stock chez elle.
-- La vente directe depuis le magasin passe par enregistrer_vente (déjà en place).
create function public.sortir_magasin(p_magasin uuid, p_destination uuid, p_lignes jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; l jsonb; v_qte int; v_stock int; v_produit uuid;
begin
  if not exists (select 1 from public.boutiques where id = p_magasin and magasin_general) then
    raise exception 'La sortie se fait depuis un magasin' using errcode = '22023';
  end if;
  if not public.peut_gerer_stock(p_magasin) then
    raise exception 'Seuls la direction et les responsables du magasin font une sortie' using errcode = '42501';
  end if;
  if p_destination = p_magasin or not exists (select 1 from public.boutiques where id = p_destination and actif) then
    raise exception 'Boutique de destination invalide' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 or jsonb_array_length(p_lignes) > 200 then
    raise exception 'Aucun produit à sortir';
  end if;

  insert into public.transferts (source_id, destination_id, statut, note, demande_par, traite_par, traite_le)
  values (p_magasin, p_destination, 'expedie', nullif(trim(p_note), ''), (select auth.uid()), (select auth.uid()), now())
  returning id into v_id;

  for l in select * from jsonb_array_elements(p_lignes) loop
    v_produit := (l->>'produit_id')::uuid; v_qte := (l->>'quantite')::int;
    if v_qte is null or v_qte <= 0 then raise exception 'Quantité invalide'; end if;
    select quantite into v_stock from public.stocks where boutique_id = p_magasin and produit_id = v_produit for update;
    if coalesce(v_stock, 0) < v_qte then
      raise exception 'Stock insuffisant au magasin (% en stock)', coalesce(v_stock, 0);
    end if;
    insert into public.lignes_transfert (transfert_id, produit_id, quantite_demandee, quantite_expediee)
    values (v_id, v_produit, v_qte, v_qte);
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
    values (p_magasin, v_produit, 'transfert_sortie', -v_qte, v_id, 'Sortie de magasin', (select auth.uid()));
  end loop;
  return v_id;
end $$;

revoke execute on function public.sortir_magasin(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.sortir_magasin(uuid, uuid, jsonb, text) to authenticated;
