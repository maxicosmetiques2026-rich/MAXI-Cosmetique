-- =====================================================================
-- 00016 : activer ou désactiver la remise, par rôle
-- =====================================================================
-- La direction peut couper la remise d'une gérante ou d'un vendeur sans perdre
-- le plafond réglé : deux réglages « remise_active_* » (vrai par défaut).
-- La caisse (enregistrer_vente) les lit : remise coupée = plafond 0 %.

insert into public.parametres (cle, valeur) values
  ('remise_active_gerant', 'true'),
  ('remise_active_vendeur', 'true')
on conflict (cle) do nothing;

-- Validation : les plafonds restent des entiers de 0 à 100, les interrupteurs des booléens.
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
  elsif p_cle like 'remise_active_%' then
    if jsonb_typeof(p_valeur) <> 'boolean' then
      raise exception 'Valeur attendue : activée ou désactivée' using errcode = '22023';
    end if;
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
end $$;

-- La caisse tient compte de l'interrupteur (le reste de la fonction est inchangé, cf. 00012).
create or replace function public.enregistrer_vente(
  p_id uuid, p_boutique uuid, p_lignes jsonb, p_remise int,
  p_especes int, p_mobile int, p_reference_mobile text, p_realisee_le timestamptz)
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
                             montant_especes, montant_mobile, reference_mobile, realisee_le)
  values (p_id, p_boutique, m.id, v_sous_total, coalesce(p_remise, 0), v_total,
          coalesce(p_especes, 0), coalesce(p_mobile, 0), nullif(trim(p_reference_mobile), ''), p_realisee_le);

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
