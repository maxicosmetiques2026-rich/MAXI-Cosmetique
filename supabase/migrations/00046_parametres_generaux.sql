-- =====================================================================
-- 00046 Paramètres généraux : ticket, modes de paiement, retours, clôture
-- =====================================================================
-- 1. Ticket : en-tête, pied, mentions légales (NIF, RCCM…), caissier affiché
--    ou non, format de date (court ou long).
-- 2. Modes de paiement activables (TMoney, Flooz, carte, crédit) : la base
--    refuse une vente payée par un mode coupé, même envoyée hors connexion.
-- 3. Retours : délai réglable après la vente (0 : sans limite) ; au-delà,
--    seule la direction enregistre le retour.
-- 4. Clôture : écart de caisse toléré (au-delà, l'alerte est urgente) et, si la
--    direction le demande, commentaire exigé pour tout écart au-delà.
-- =====================================================================

insert into public.parametres (cle, valeur) values
  ('ticket_entete', '""'), ('ticket_pied', '"Merci de votre visite !"'), ('ticket_mentions', '""'), ('ticket_afficher_caissier', 'true'),
  ('format_date', '"court"'),
  ('paiement_tmoney_actif', 'true'), ('paiement_flooz_actif', 'true'), ('paiement_carte_actif', 'true'), ('paiement_credit_actif', 'true'),
  ('retour_delai_jours', '0'), ('cloture_ecart_tolere', '0'), ('cloture_justifier_ecart', 'false')
on conflict (cle) do nothing;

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
  elsif p_cle like 'remise_active_%' or p_cle like 'paiement_%_actif' or p_cle in ('credit_bloquer_si_echu', 'ticket_afficher_caissier', 'cloture_justifier_ecart') then
    if jsonb_typeof(p_valeur) <> 'boolean' then
      raise exception 'Valeur attendue : activée ou désactivée' using errcode = '22023';
    end if;
  elsif p_cle = 'seuil_critique_defaut' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Le seuil doit être un nombre' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 100000 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'Le seuil est un nombre entier d''unités, de 0 à 100 000' using errcode = '22023';
    end if;
  elsif p_cle like 'fidelite_%' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 10000 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'Un nombre entier de 0 à 10 000' using errcode = '22023';
    end if;
  elsif p_cle = 'deconnexion_inactivite_min' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre de minutes' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 1440 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'De 0 (jamais) à 1 440 minutes' using errcode = '22023';
    end if;
  elsif p_cle in ('credit_delai_jours', 'fournisseur_delai_jours') then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre de jours' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 1 or v_nb > 365 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'De 1 à 365 jours' using errcode = '22023';
    end if;
  elsif p_cle = 'promo_globale_pct' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un pourcentage' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 90 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'La promotion va de 0 à 90 %%' using errcode = '22023';
    end if;
  elsif p_cle in ('promo_globale_debut', 'promo_globale_fin') then
    -- Une chaîne vide : pas de date.
    if jsonb_typeof(p_valeur) <> 'string' then
      raise exception 'Valeur attendue : une date' using errcode = '22023';
    end if;
    if (p_valeur #>> '{}') <> '' then
      perform (p_valeur #>> '{}')::timestamptz;
    end if;
  elsif p_cle in ('marge_minimale_pct', 'alerte_variation_prix_pct') then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un pourcentage' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 90 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'Un pourcentage entier de 0 à 90' using errcode = '22023';
    end if;
  elsif p_cle in ('retour_delai_jours') then
    if jsonb_typeof(p_valeur) <> 'number' then raise exception 'Valeur attendue : un nombre de jours' using errcode = '22023'; end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 365 or (p_valeur #>> '{}')::numeric <> v_nb then raise exception 'De 0 (sans limite) à 365 jours' using errcode = '22023'; end if;
  elsif p_cle in ('cloture_ecart_tolere', 'seuil_depense_importante') then
    if jsonb_typeof(p_valeur) <> 'number' then raise exception 'Valeur attendue : un montant' using errcode = '22023'; end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 100000000 or (p_valeur #>> '{}')::numeric <> v_nb then raise exception 'Un montant entier de 0 à 100 000 000 FCFA' using errcode = '22023'; end if;
  elsif p_cle in ('ticket_entete', 'ticket_pied', 'ticket_mentions') then
    if jsonb_typeof(p_valeur) <> 'string' then raise exception 'Valeur attendue : un texte' using errcode = '22023'; end if;
    if length(p_valeur #>> '{}') > 300 then raise exception 'Texte trop long (300 caractères au plus)' using errcode = '22023'; end if;
  elsif p_cle = 'format_date' then
    if jsonb_typeof(p_valeur) <> 'string' or (p_valeur #>> '{}') not in ('court', 'long') then raise exception 'Format de date inconnu' using errcode = '22023'; end if;
  elsif p_cle = 'promo_globale_active' then
    if jsonb_typeof(p_valeur) <> 'boolean' then
      raise exception 'Valeur attendue : activée ou désactivée' using errcode = '22023';
    end if;
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
  if p_cle in ('promo_globale_debut', 'promo_globale_fin') and exists (
       select 1 from public.parametres d, public.parametres f
        where d.cle = 'promo_globale_debut' and f.cle = 'promo_globale_fin'
          and (d.valeur #>> '{}') <> '' and (f.valeur #>> '{}') <> ''
          and (f.valeur #>> '{}')::timestamptz <= (d.valeur #>> '{}')::timestamptz) then
    raise exception 'La fin de la promotion doit suivre son début' using errcode = '22023';
  end if;
end $$;

create function public.reglage_actif(p_cle text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (valeur #>> '{}')::boolean from public.parametres where cle = p_cle and jsonb_typeof(valeur) = 'boolean'), true)
$$;

-- Modes de paiement coupés : vente refusée.
create function public.controler_modes_paiement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  if coalesce(new.montant_mobile, 0) > 0 and new.operateur_mobile = 'tmoney' and not public.reglage_actif('paiement_tmoney_actif') then
    raise exception 'Le paiement TMoney est désactivé' using errcode = '42501';
  end if;
  if coalesce(new.montant_mobile, 0) > 0 and new.operateur_mobile = 'flooz' and not public.reglage_actif('paiement_flooz_actif') then
    raise exception 'Le paiement Flooz est désactivé' using errcode = '42501';
  end if;
  if coalesce(new.montant_carte, 0) > 0 and not public.reglage_actif('paiement_carte_actif') then
    raise exception 'Le paiement par carte est désactivé' using errcode = '42501';
  end if;
  if coalesce(new.montant_credit, 0) > 0 and not public.reglage_actif('paiement_credit_actif') then
    raise exception 'La vente à crédit est désactivée' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger modes_paiement before insert on public.ventes for each row execute function public.controler_modes_paiement();

-- Délai de retour.
create function public.controler_delai_retour() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_delai int := public.parametre_entier('retour_delai_jours', 0); v_le timestamptz;
begin
  if current_setting('maxi.restauration', true) = 'oui' or v_delai = 0 then return new; end if;
  select realisee_le into v_le from public.ventes where id = new.vente_id;
  if v_le < now() - make_interval(days => v_delai) and not public.est_direction() then
    raise exception 'Retour refusé : la vente date de plus de % jours. Seule la direction peut l''accepter.', v_delai using errcode = '42501';
  end if;
  return new;
end $$;
create trigger delai_retour before insert on public.retours for each row execute function public.controler_delai_retour();

-- Écart de clôture au-delà de la tolérance : commentaire exigé.
create function public.controler_ecart_cloture() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ecart int;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  v_ecart := coalesce(new.especes_comptees, 0) - coalesce(new.especes_attendues, 0);
  if coalesce((select (valeur #>> '{}')::boolean from public.parametres where cle = 'cloture_justifier_ecart' and jsonb_typeof(valeur) = 'boolean'), false)
     and abs(v_ecart) > public.parametre_entier('cloture_ecart_tolere', 0) and coalesce(length(trim(new.commentaire)), 0) < 5 then
    raise exception 'Écart de % FCFA au-delà de la tolérance (% FCFA) : expliquez-le dans le commentaire', v_ecart, public.parametre_entier('cloture_ecart_tolere', 0)
      using errcode = '22023';
  end if;
  return new;
end $$;
create trigger ecart_cloture before insert on public.clotures_caisse for each row execute function public.controler_ecart_cloture();

create or replace function public.alerte_cloture() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ecart int; v_reel int;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return null; end if;
  v_ecart := coalesce(new.especes_comptees, 0) - coalesce(new.especes_attendues, 0);
  v_reel := v_ecart;
  -- Un écart dans la tolérance reste une simple information.
  if abs(v_ecart) <= public.parametre_entier('cloture_ecart_tolere', 0) then v_ecart := 0; end if;
  perform public.notifier(public.destinataires('cloture_caisse', new.boutique_id) || case when v_ecart <> 0 then public.directrices() else '{}'::uuid[] end,
    'rappel', case when v_ecart <> 0 then 'urgent' else 'information' end::public.niveau_notification,
    case when v_ecart < 0 then 'Caisse clôturée : il manque des espèces' when v_ecart > 0 then 'Caisse clôturée : espèces en trop' else 'Caisse clôturée' end,
    (select nom from public.boutiques where id = new.boutique_id) || ' : ' || coalesce(new.nb_ventes, 0) || ' vente(s)'
      || case when v_ecart <> 0 then ', écart ' || v_ecart || ' FCFA' when v_reel <> 0 then ', écart toléré de ' || v_reel || ' FCFA' else ', caisse juste' end,
    '/boutique/' || new.boutique_id || '/caisse', 'cloture:' || new.id);
  return null;
end $$;

revoke execute on function public.reglage_actif(text), public.controler_modes_paiement(), public.controler_delai_retour(), public.controler_ecart_cloture() from public, anon;
revoke execute on function public.controler_modes_paiement(), public.controler_delai_retour(), public.controler_ecart_cloture() from authenticated;
grant execute on function public.reglage_actif(text) to authenticated;
