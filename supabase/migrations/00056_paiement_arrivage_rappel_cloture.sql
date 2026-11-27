-- =====================================================================
-- 00056 Paiement d'un arrivage, alerte des factures, rappel de clôture
-- =====================================================================
-- 1. À la validation d'un arrivage, on dit ce qui a été payé au fournisseur :
--    tout, une partie ou rien. La facture du fournisseur est créée et liée à la
--    réception ; ce qui a été payé devient un paiement de cette facture (payé
--    sur un compte par la direction, ou à confirmer par elle sinon). S'il reste
--    à payer, la direction est prévenue : « Facture fournisseur à régler ».
-- 2. Rappel de clôture : 15 minutes avant l'heure de fermeture, l'équipe d'une
--    boutique dont la caisse est encore ouverte reçoit un rappel (une fois par jour).

-- ---------------------------------------------------------------------
-- 1. Paiement de l'arrivage
-- ---------------------------------------------------------------------
-- p_paiement : { total?, paye, mode?, echeance?, compte? }   (null = rien à noter)
drop function if exists public.valider_arrivage(uuid);
create function public.valider_arrivage(p_id uuid, p_paiement jsonb default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.arrivages; v_rec uuid; r public.receptions; f public.fournisseurs; v_total bigint; v_paye bigint;
        v_facture uuid; v_dep uuid; v_mode public.mode_paiement; v_dir boolean := public.est_super_admin(); v_ech date; v_nom text;
begin
  select * into a from public.arrivages where id = p_id for update;
  if a.id is null then raise exception 'Arrivage introuvable (déjà validé ?)' using errcode = 'P0002'; end if;
  if not public.peut_gerer_stock(a.boutique_id) then raise exception 'Droits insuffisants' using errcode = '42501'; end if;
  if jsonb_array_length(a.lignes) = 0 then raise exception 'Scannez au moins un article avant de valider' using errcode = '22023'; end if;
  if p_paiement is not null and a.fournisseur_id is null then
    raise exception 'Indiquez le fournisseur pour noter le paiement' using errcode = '22023';
  end if;
  v_rec := public.enregistrer_reception(jsonb_build_object('id', a.id, 'boutique', a.boutique_id, 'fournisseur', a.fournisseur_id,
    'numero', a.numero, 'date', a.recu_le, 'commentaire', a.commentaire, 'lignes', a.lignes));
  update public.receptions set colis = a.colis where id = v_rec;
  delete from public.arrivages where id = a.id;
  if p_paiement is null then return v_rec; end if;

  select * into r from public.receptions where id = v_rec;
  select * into f from public.fournisseurs where id = a.fournisseur_id;
  v_total := coalesce(nullif(p_paiement->>'total', '')::bigint, nullif(r.montant_total, 0));
  if v_total is null or v_total <= 0 or v_total > 1000000000 then
    raise exception 'Indiquez le montant total à payer au fournisseur' using errcode = '22023';
  end if;
  v_paye := coalesce(nullif(p_paiement->>'paye', '')::bigint, 0);
  if v_paye < 0 or v_paye > v_total then raise exception 'Le montant payé dépasse le total (% FCFA)', v_total using errcode = '22023'; end if;
  v_mode := coalesce(nullif(p_paiement->>'mode', ''), 'especes')::public.mode_paiement;
  v_ech := coalesce(nullif(p_paiement->>'echeance', '')::date, r.recue_le + public.parametre_entier('fournisseur_delai_jours', 30));
  if v_ech < r.recue_le then raise exception 'L’échéance précède la date de l’arrivage' using errcode = '22023'; end if;
  v_nom := left(coalesce(nullif(trim(f.societe), ''), f.nom), 120);

  insert into public.factures (fournisseur, fournisseur_id, reception_id, numero, objet, boutique_id, categorie, montant, date_facture, echeance, cree_par)
  values (v_nom, f.id, r.id, left(nullif(trim(a.numero), ''), 60),
          'Arrivage ' || coalesce(nullif(trim(a.numero), ''), to_char(r.recue_le, 'DD/MM/YYYY')), r.boutique_id, 'marchandises',
          v_total, r.recue_le, v_ech, (select auth.uid()))
  returning id into v_facture;

  if v_paye > 0 then
    insert into public.depenses (boutique_id, facture_id, categorie, libelle, beneficiaire, montant, mode, date_depense, note, demande_par)
    values (r.boutique_id, v_facture, 'marchandises', 'Arrivage ' || v_nom || coalesce(' ' || nullif(trim(a.numero), ''), ''), v_nom,
            v_paye, v_mode, r.recue_le, 'Payé à la réception', (select auth.uid()))
    returning id into v_dep;
    if v_dir and nullif(p_paiement->>'compte', '') is not null then
      perform public.payer_depense(v_dep, (p_paiement->>'compte')::uuid);
    elsif not v_dir then
      perform public.notifier(public.directrices(), 'demande', 'important', 'Paiement d’arrivage à confirmer',
        v_paye || ' FCFA payés à ' || v_nom || ' à la réception', '/depenses/depenses');
    end if;
  end if;
  if v_paye < v_total then
    perform public.notifier(public.directrices(), 'rappel', 'important', 'Facture fournisseur à régler',
      v_nom || ' : reste ' || (v_total - v_paye) || ' FCFA, échéance le ' || to_char(v_ech, 'DD/MM/YYYY'), '/depenses/factures', 'facture:' || v_facture);
  end if;
  return v_rec;
end $$;
revoke execute on function public.valider_arrivage(uuid, jsonb) from public, anon;
grant execute on function public.valider_arrivage(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Rappel de clôture de la caisse, 15 minutes avant la fermeture
-- ---------------------------------------------------------------------
create function public.rappeler_cloture_caisse(p_minutes int default 15) returns int
language plpgsql security definer set search_path = '' as $$
declare b record; v_total int := 0; v_cle text;
begin
  for b in select x.id, x.nom, x.horaires from public.boutiques x
            where x.actif and x.supprimee_le is null
              and exists (select 1 from public.sessions_caisse s where s.boutique_id = x.id and s.statut = 'ouverte')
              and x.horaires ~ '^[0-2][0-9]:[0-5][0-9]-[0-2][0-9]:[0-5][0-9](\|[1-7]{1,7})?$'
  loop
    -- Ouverte maintenant, fermée dans p_minutes : c'est l'heure du rappel.
    if public.boutique_ouverte(b.id, now()) and not public.boutique_ouverte(b.id, now() + make_interval(mins => p_minutes)) then
      v_cle := 'cloture:' || b.id || ':' || current_date;
      if not exists (select 1 from public.notifications where groupe = v_cle) then
        v_total := v_total + public.notifier(public.equipe_boutique(b.id) || public.responsables_boutique(b.id), 'rappel', 'urgent',
          'Clôturez la caisse', b.nom || ' ferme à ' || substr(b.horaires, 7, 5) || ' : pensez à clôturer la caisse et à compter les espèces',
          '/boutique/' || b.id || '/caisse', v_cle);
      end if;
    end if;
  end loop;
  return v_total;
end $$;
revoke execute on function public.rappeler_cloture_caisse(int) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $c$select cron.schedule('maxi-rappel-cloture', '*/5 * * * *', 'select public.rappeler_cloture_caisse(15)')$c$;
  end if;
end $$;
