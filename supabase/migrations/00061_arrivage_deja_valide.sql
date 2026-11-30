-- Arrivage déjà validé : il ne doit ni revenir, ni bloquer.
--
-- Cause du message « Identifiant de réception déjà utilisé » : l'enregistrement
-- automatique de l'écran d'arrivage pouvait partir juste après la validation et
-- recréer l'arrivage (même identifiant). Revalidé ensuite, surtout par un autre
-- compte, il tombait sur la réception déjà faite.

-- 1. Un arrivage déjà validé (sa réception existe) n'est jamais recréé.
create or replace function public.enregistrer_arrivage(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id', '')::uuid, gen_random_uuid()); v_boutique uuid := (p->>'boutique')::uuid;
        v_fournisseur uuid; v_date date; a public.arrivages;
begin
  if v_boutique is null or not public.peut_gerer_stock(v_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock enregistrent un arrivage' using errcode = '42501';
  end if;
  if exists (select 1 from public.receptions where id = v_id) then
    return v_id;   -- déjà validé : rien à enregistrer
  end if;
  select * into a from public.arrivages where id = v_id;
  if a.id is not null and a.boutique_id <> v_boutique then raise exception 'Arrivage d’un autre lieu' using errcode = '42501'; end if;
  v_fournisseur := coalesce(nullif(p->>'fournisseur', '')::uuid, public.fournisseur_par_nom(p->>'fournisseur_nom'));
  v_date := coalesce(nullif(p->>'date', '')::date, current_date);
  if v_date > current_date or v_date < current_date - 366 then raise exception 'Date de réception invalide' using errcode = '22023'; end if;
  insert into public.arrivages (id, boutique_id, fournisseur_id, numero, colis, recu_le, commentaire, lignes)
  values (v_id, v_boutique, v_fournisseur, nullif(left(trim(p->>'numero'), 60), ''), nullif(left(trim(p->>'colis'), 500), ''), v_date,
          nullif(left(trim(p->>'commentaire'), 500), ''), coalesce(case when jsonb_typeof(p->'lignes') = 'array' then p->'lignes' end, '[]'))
  on conflict (id) do update set fournisseur_id = excluded.fournisseur_id, numero = excluded.numero, colis = excluded.colis,
    recu_le = excluded.recu_le, commentaire = excluded.commentaire,
    lignes = case when p ? 'lignes' then excluded.lignes else public.arrivages.lignes end, maj_le = now();
  return v_id;
end $$;

-- 2. Valider un arrivage déjà validé : on retire le brouillon, sans rien ajouter
--    une seconde fois (ni stock, ni facture, ni paiement), et sans erreur.
create or replace function public.valider_arrivage_sans_doublon(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.arrivages;
begin
  select * into a from public.arrivages where id = p_id for update;
  if a.id is null then return null; end if;
  if not exists (select 1 from public.receptions where id = p_id) then return null; end if;
  if not public.peut_gerer_stock(a.boutique_id) then raise exception 'Droits insuffisants' using errcode = '42501'; end if;
  delete from public.arrivages where id = p_id;
  return p_id;
end $$;
revoke execute on function public.valider_arrivage_sans_doublon(uuid) from public, anon, authenticated;

do $$
declare v_def text;
begin
  -- Ajoute la garde en tête de valider_arrivage, sans recopier toute la fonction.
  v_def := pg_get_functiondef('public.valider_arrivage(uuid, jsonb)'::regprocedure);
  if position('valider_arrivage_sans_doublon' in v_def) = 0 then
    v_def := replace(v_def,
      'select * into a from public.arrivages where id = p_id for update;',
      'if public.valider_arrivage_sans_doublon(p_id) is not null then return p_id; end if;
  select * into a from public.arrivages where id = p_id for update;');
    if position('valider_arrivage_sans_doublon' in v_def) = 0 then raise exception 'valider_arrivage : garde non insérée'; end if;
    execute v_def;
  end if;
end $$;

-- 3. Les brouillons déjà recréés à tort disparaissent (leur stock est déjà entré).
delete from public.arrivages a where exists (select 1 from public.receptions r where r.id = a.id);
