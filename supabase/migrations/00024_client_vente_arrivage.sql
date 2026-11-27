-- =====================================================================
-- 00024 : client sur la vente, détail des arrivages (coût, provenance, lot)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Le client d'une vente (nom, téléphone facultatif) : il figure sur la facture.
-- ---------------------------------------------------------------------
alter table public.ventes add column client_nom text check (length(client_nom) <= 80);
alter table public.ventes add column client_telephone text check (length(client_telephone) <= 30);

drop function public.enregistrer_vente(uuid, uuid, jsonb, int, int, int, text, timestamptz);
create function public.enregistrer_vente(
  p_id uuid, p_boutique uuid, p_lignes jsonb, p_remise int,
  p_especes int, p_mobile int, p_reference_mobile text, p_realisee_le timestamptz,
  p_client_nom text default null, p_client_telephone text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_suffixe text;
  m public.profils; v_existante public.ventes; l jsonb;
  v_prix int; v_qte int; v_sous_total int := 0; v_total int; v_max_pct int;
begin
  m := public.moi();
  if m.id is null or not public.peut_vendre(p_boutique) then
    raise exception 'Vous ne pouvez pas vendre dans cette boutique' using errcode = '42501';
  end if;

  select * into v_existante from public.ventes where id = p_id;
  if v_existante.id is not null then
    if v_existante.vendeur_id <> m.id then raise exception 'Identifiant de vente déjà utilisé' using errcode = '42501'; end if;
    return jsonb_build_object('id', v_existante.id, 'numero', v_existante.numero, 'total', v_existante.total, 'deja_recue', true);
  end if;

  if p_realisee_le > now() + interval '5 minutes' or p_realisee_le < now() - interval '7 days' then
    raise exception 'Heure de vente incohérente : vérifiez l''heure du téléphone';
  end if;
  -- Hors des jours et heures d'ouverture, seule la direction peut encore vendre.
  if m.role not in ('super_admin','responsable_enseigne') and not public.boutique_ouverte(p_boutique, p_realisee_le) then
    raise exception 'La boutique est fermée à cette heure : vente impossible' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 or jsonb_array_length(p_lignes) > 200 then
    raise exception 'Panier vide ou trop long';
  end if;

  for l in select * from jsonb_array_elements(p_lignes) loop
    v_prix := public.prix_effectif(p_boutique, (l->>'produit_id')::uuid);
    if v_prix is null then raise exception 'Produit inconnu ou non vendu dans cette boutique'; end if;
    v_qte := (l->>'quantite')::int;
    if v_qte is null or v_qte < 1 then raise exception 'Quantité invalide'; end if;
    v_sous_total := v_sous_total + v_prix * v_qte;
  end loop;

  if m.role in ('super_admin','responsable_enseigne') then
    v_max_pct := 100;
  else
    -- Remise désactivée par la direction pour ce rôle : plafond à 0, aucune remise possible.
    v_suffixe := case when public.role_dans(p_boutique) = 'gerant' then 'gerant' else 'vendeur' end;
    if coalesce((select (valeur #>> '{}')::boolean from public.parametres where cle = 'remise_active_' || v_suffixe), true) then
      select (valeur #>> '{}')::int into v_max_pct from public.parametres where cle = 'remise_max_pct_' || v_suffixe;
    else
      v_max_pct := 0;
    end if;
  end if;
  if coalesce(p_remise, 0) < 0 or coalesce(p_remise, 0) > v_sous_total * coalesce(v_max_pct, 0) / 100 then
    raise exception 'Remise supérieure à votre plafond (% %%)', coalesce(v_max_pct, 0);
  end if;
  v_total := v_sous_total - coalesce(p_remise, 0);

  if coalesce(p_especes, 0) + coalesce(p_mobile, 0) <> v_total then
    raise exception 'Le paiement (% FCFA) ne correspond pas au total (% FCFA)', coalesce(p_especes,0) + coalesce(p_mobile,0), v_total;
  end if;
  if coalesce(p_mobile, 0) > 0 then
    if coalesce(trim(p_reference_mobile), '') = '' then
      raise exception 'Saisissez la référence de la transaction Mobile Money';
    end if;
    if exists (select 1 from public.ventes where reference_mobile = trim(p_reference_mobile)) then
      raise exception 'Cette référence Mobile Money a déjà été utilisée pour une autre vente';
    end if;
  end if;

  insert into public.ventes (id, boutique_id, vendeur_id, sous_total, remise, total,
                             montant_especes, montant_mobile, reference_mobile, realisee_le, client_nom, client_telephone)
  values (p_id, p_boutique, m.id, v_sous_total, coalesce(p_remise, 0), v_total,
          coalesce(p_especes, 0), coalesce(p_mobile, 0), nullif(trim(p_reference_mobile), ''), p_realisee_le,
          nullif(left(trim(p_client_nom), 80), ''), nullif(left(trim(p_client_telephone), 30), ''));

  for l in select * from jsonb_array_elements(p_lignes) loop
    insert into public.lignes_vente (vente_id, produit_id, quantite, prix_unitaire)
    values (p_id, (l->>'produit_id')::uuid, (l->>'quantite')::int, public.prix_effectif(p_boutique, (l->>'produit_id')::uuid))
    on conflict (vente_id, produit_id) do update set quantite = public.lignes_vente.quantite + excluded.quantite;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, auteur_id)
    values (p_boutique, (l->>'produit_id')::uuid, 'vente', -(l->>'quantite')::int, p_id, m.id);
  end loop;

  return jsonb_build_object('id', p_id, 'numero', (select numero from public.ventes where id = p_id),
                            'total', v_total, 'deja_recue', false);
end $$;

-- ---------------------------------------------------------------------
-- 2. Un arrivage en stock : coût d'achat, provenance (fournisseur), numéro de lot
-- ---------------------------------------------------------------------
alter table public.mouvements_stock add column cout_unitaire int check (cout_unitaire >= 0);
alter table public.mouvements_stock add column provenance text check (length(provenance) <= 120);
alter table public.mouvements_stock add column numero_lot text check (length(numero_lot) <= 60);

drop function public.receptionner(uuid, jsonb, text);
create function public.receptionner(p_boutique uuid, p_lignes jsonb, p_motif text default null, p_provenance text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_ref uuid := gen_random_uuid(); l jsonb; v_cout int;
begin
  if not public.peut_gerer_stock(p_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock enregistrent une réception' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then
    raise exception 'Aucune ligne à réceptionner';
  end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    if (l->>'quantite')::int <= 0 then raise exception 'Quantité invalide'; end if;
    v_cout := nullif(l->>'cout_unitaire', '')::int;
    if v_cout is not null and v_cout < 0 then raise exception 'Coût d''achat invalide'; end if;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id,
                                         peremption, cout_unitaire, provenance, numero_lot)
    values (p_boutique, (l->>'produit_id')::uuid, 'reception', (l->>'quantite')::int, v_ref, p_motif, (select auth.uid()),
            nullif(l->>'peremption', '')::date, v_cout, nullif(left(trim(p_provenance), 120), ''), nullif(left(trim(l->>'lot'), 60), ''));
    -- Le dernier coût d'achat connu devient le prix d'achat du produit.
    if v_cout is not null then update public.produits set prix_achat = v_cout where id = (l->>'produit_id')::uuid; end if;
  end loop;
  return v_ref;
end $$;

revoke execute on function public.enregistrer_vente(uuid, uuid, jsonb, int, int, int, text, timestamptz, text, text),
  public.receptionner(uuid, jsonb, text, text) from public, anon;
grant execute on function public.enregistrer_vente(uuid, uuid, jsonb, int, int, int, text, timestamptz, text, text),
  public.receptionner(uuid, jsonb, text, text) to authenticated;
