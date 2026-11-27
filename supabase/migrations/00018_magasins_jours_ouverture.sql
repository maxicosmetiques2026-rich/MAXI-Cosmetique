-- =====================================================================
-- 00018 : plusieurs magasins, jours d'ouverture, boutique fermée = pas de vente
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Plusieurs magasins (dépôts)
-- ---------------------------------------------------------------------
-- Le groupe peut avoir plusieurs magasins. Chacun reste hors enseigne, créé et
-- modifié par la direction seule ; toute l'équipe active voit leur stock (00014).
drop index if exists public.boutiques_un_magasin_general;

create or replace function public.creer_magasin_general(p_nom text, p_code text, p_adresse text default null, p_telephone text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction crée un magasin' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_nom, ''))) < 2 then
    raise exception 'Le nom du magasin fait au moins 2 caractères' using errcode = '22023';
  end if;
  if upper(trim(coalesce(p_code, ''))) !~ '^[A-Z0-9]{2,10}$' then
    raise exception 'Le code fait 2 à 10 lettres majuscules ou chiffres' using errcode = '22023';
  end if;
  insert into public.boutiques (enseigne_id, magasin_general, nom, code, adresse, telephone)
  values (null, true, trim(p_nom), upper(trim(p_code)), nullif(trim(p_adresse), ''), nullif(trim(p_telephone), ''))
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 2. Ouverte en ce moment ?
-- ---------------------------------------------------------------------
-- Horaires : « HH:MM-HH:MM », suivis éventuellement de « |jours » (1 = lundi ... 7 = dimanche).
-- Sans horaires lisibles, la boutique est considérée ouverte. Fermée si elle n'est plus en service.
-- Lomé est à l'heure UTC toute l'année (pas d'heure d'été) : on compare en UTC.
create function public.boutique_ouverte(p_boutique uuid, p_moment timestamptz default now())
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_h text; v_actif boolean; v_local timestamp; v_t time; v_o time; v_f time; v_jours text; v_jour int;
begin
  select horaires, actif into v_h, v_actif from public.boutiques where id = p_boutique;
  if not coalesce(v_actif, false) then return false; end if;
  if v_h is null or v_h !~ '^[0-2][0-9]:[0-5][0-9]-[0-2][0-9]:[0-5][0-9](\|[1-7]{1,7})?$' then return true; end if;
  v_local := p_moment at time zone 'UTC';
  v_t := v_local::time; v_o := substr(v_h, 1, 5)::time; v_f := substr(v_h, 7, 5)::time;
  v_jours := split_part(v_h, '|', 2);
  v_jour := extract(isodow from v_local)::int;
  if v_o > v_f and v_t < v_f then
    -- Après minuit : c'est la journée de la veille qui continue.
    v_jour := case when v_jour = 1 then 7 else v_jour - 1 end;
  end if;
  if v_jours <> '' and position(v_jour::text in v_jours) = 0 then return false; end if;
  return case when v_o <= v_f then v_t >= v_o and v_t < v_f else v_t >= v_o or v_t < v_f end;
end $$;

-- ---------------------------------------------------------------------
-- 3. La caisse refuse une vente quand la boutique est fermée (sauf direction)
-- ---------------------------------------------------------------------
-- On juge à l'heure de la vente (p_realisee_le) : une vente faite hors connexion
-- pendant l'ouverture et envoyée plus tard reste valable.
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


revoke execute on function public.boutique_ouverte(uuid, timestamptz) from public, anon;
grant execute on function public.boutique_ouverte(uuid, timestamptz) to authenticated;
