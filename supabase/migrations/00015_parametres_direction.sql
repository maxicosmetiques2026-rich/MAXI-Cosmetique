-- =====================================================================
-- 00015 : la direction règle tout elle-même depuis l'écran Paramètres
-- =====================================================================
-- Jusqu'ici, les plafonds de remise et les enseignes ne se modifiaient qu'en SQL.
-- Deux fonctions, réservées à la Directrice (super_admin), comblent ce manque.
-- Les deux tables sont déjà journalisées (00006) : chaque changement est tracé.

-- ---------------------------------------------------------------------
-- 1. Réglages du groupe (table parametres)
-- ---------------------------------------------------------------------
-- On ne crée pas de clé : on ne modifie que celles que l'app connaît,
-- et chaque clé a sa règle de validation.
create function public.modifier_parametre(p_cle text, p_valeur jsonb)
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
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
end $$;

-- ---------------------------------------------------------------------
-- 2. Enseignes : nom, couleur, active ou non
-- ---------------------------------------------------------------------
create function public.modifier_enseigne(p_enseigne uuid, p_nom text, p_couleur text, p_actif boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction modifie une enseigne' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_nom, ''))) < 2 then
    raise exception 'Le nom de l''enseigne fait au moins 2 caractères' using errcode = '22023';
  end if;
  if p_couleur is not null and p_couleur !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'Couleur attendue au format #RRGGBB' using errcode = '22023';
  end if;
  update public.enseignes set nom = trim(p_nom), couleur = p_couleur, actif = coalesce(p_actif, true)
   where id = p_enseigne;
  if not found then
    raise exception 'Enseigne introuvable' using errcode = '22023';
  end if;
end $$;

-- Ouvertes aux seuls comptes connectés ; chaque fonction vérifie le rôle elle-même.
revoke execute on function public.modifier_parametre(text, jsonb) from public, anon;
revoke execute on function public.modifier_enseigne(uuid, text, text, boolean) from public, anon;
grant execute on function public.modifier_parametre(text, jsonb) to authenticated;
grant execute on function public.modifier_enseigne(uuid, text, text, boolean) to authenticated;
