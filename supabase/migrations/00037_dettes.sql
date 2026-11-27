-- =====================================================================
-- 00037 Dettes fournisseurs et crédits clients
-- =====================================================================
-- 1. Factures fournisseurs : liées à une fiche fournisseur et, pour un achat
--    à crédit, à la réception des produits. Échéance par défaut réglable.
--    Dettes en cours, bientôt dues et échues ; relevé d'un fournisseur.
-- 2. Crédits clients : chaque crédit a une échéance (délai réglable), que
--    seul un responsable reporte, avec trace au journal. Les remboursements
--    soldent les crédits les plus anciens d'abord. Crédits échus, relevé.
-- 3. Le droit « ventes_credit » (retirable) autorise la vente à crédit, et
--    un client qui a un crédit échu n'en reçoit pas d'autre (réglable).
-- 4. Alerte quotidienne des échéances, rapports des dettes et des crédits.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Réglages
-- ---------------------------------------------------------------------
insert into public.parametres (cle, valeur) values
  ('credit_delai_jours', '30'), ('fournisseur_delai_jours', '30'), ('credit_bloquer_si_echu', 'true')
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
  elsif p_cle like 'remise_active_%' or p_cle = 'credit_bloquer_si_echu' then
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
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
end $$;

create function public.parametre_entier(p_cle text, p_defaut int) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (valeur #>> '{}')::int from public.parametres where cle = p_cle and jsonb_typeof(valeur) = 'number'), p_defaut)
$$;

-- ---------------------------------------------------------------------
-- 2. Factures fournisseurs liées aux fiches et aux réceptions
-- ---------------------------------------------------------------------
alter table public.factures add column fournisseur_id uuid references public.fournisseurs(id);
alter table public.factures add column reception_id uuid references public.receptions(id);
create unique index factures_reception_unique on public.factures (reception_id) where reception_id is not null and not annulee;
create index on public.factures (fournisseur_id);

-- p : { fournisseur_id, reception_id?, montant?, numero?, objet?, boutique?, categorie?, date?, echeance? }
-- Avec une réception, le montant, le lieu et le fournisseur en viennent par défaut.
create function public.enregistrer_facture_fournisseur(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare f public.fournisseurs; r public.receptions; v_id uuid; v_montant bigint; v_date date; v_ech date; v_boutique uuid;
begin
  perform public.exiger_directrice();
  if not public.a_le_droit('depenses') then raise exception 'Ce droit vous a été retiré (depenses)' using errcode = '42501'; end if;
  if nullif(p->>'reception_id', '') is not null then
    select * into r from public.receptions where id = (p->>'reception_id')::uuid;
    if r.id is null then raise exception 'Réception introuvable' using errcode = '22023'; end if;
    if exists (select 1 from public.factures where reception_id = r.id and not annulee) then
      raise exception 'Cette réception est déjà facturée' using errcode = '22023';
    end if;
  end if;
  select * into f from public.fournisseurs
   where id = coalesce(nullif(p->>'fournisseur_id', '')::uuid, r.fournisseur_id);
  if f.id is null then raise exception 'Choisissez le fournisseur' using errcode = '22023'; end if;
  if r.id is not null and r.fournisseur_id is not null and r.fournisseur_id <> f.id then
    raise exception 'Cette réception vient d''un autre fournisseur' using errcode = '22023';
  end if;
  v_montant := coalesce(nullif(p->>'montant', '')::bigint, nullif(r.montant_total, 0));
  if v_montant is null or v_montant <= 0 or v_montant > 1000000000 then raise exception 'Montant invalide.' using errcode = '22023'; end if;
  v_date := coalesce(nullif(p->>'date', '')::date, r.recue_le, current_date);
  if v_date > current_date + 1 then raise exception 'La date de la facture est dans le futur' using errcode = '22023'; end if;
  v_ech := coalesce(nullif(p->>'echeance', '')::date, v_date + public.parametre_entier('fournisseur_delai_jours', 30));
  if v_ech < v_date then raise exception 'L’échéance précède la date de la facture.' using errcode = '22023'; end if;
  v_boutique := coalesce(nullif(p->>'boutique', '')::uuid, r.boutique_id);
  if v_boutique is not null and not exists (select 1 from public.boutiques where id = v_boutique) then
    raise exception 'Lieu introuvable' using errcode = '22023';
  end if;
  insert into public.factures (fournisseur, fournisseur_id, reception_id, numero, objet, boutique_id, categorie, montant, date_facture, echeance, cree_par)
  values (left(coalesce(nullif(trim(f.societe), ''), f.nom), 120), f.id, r.id, left(nullif(trim(p->>'numero'), ''), 60),
          left(coalesce(nullif(trim(p->>'objet'), ''), case when r.id is not null then 'Achat à crédit, réception ' || coalesce(r.numero_document, to_char(r.recue_le, 'DD/MM/YYYY')) end), 200),
          v_boutique, left(coalesce(nullif(trim(p->>'categorie'), ''), 'marchandises'), 40), v_montant, v_date, v_ech, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- Statut d'une dette : soldée, échue, due sous 7 jours ou en cours.
create function public.dettes_fournisseurs() returns table (
  id uuid, fournisseur_id uuid, fournisseur text, numero text, objet text, boutique_id uuid, boutique text, reception_id uuid,
  montant bigint, paye bigint, reste bigint, date_facture date, echeance date, jours_retard int, statut text)
language sql stable security definer set search_path = '' as $$
  select f.id, f.fournisseur_id, f.fournisseur, f.numero, f.objet, f.boutique_id, b.nom, f.reception_id, f.montant, x.paye,
         f.montant - x.paye, f.date_facture, f.echeance,
         case when f.echeance is not null and f.echeance < current_date and f.montant > x.paye then current_date - f.echeance else 0 end,
         case when f.montant <= x.paye then 'soldee'
              when f.echeance is not null and f.echeance < current_date then 'echue'
              when f.echeance is not null and f.echeance <= current_date + 7 then 'bientot'
              else 'en_cours' end
    from public.factures f
    left join public.boutiques b on b.id = f.boutique_id
    cross join lateral (select coalesce(sum(d.montant) filter (where d.statut = 'payee'), 0)::bigint as paye
                          from public.depenses d where d.facture_id = f.id) x
   where not f.annulee and public.a_le_droit('depenses')
     and (public.est_super_admin() or (f.boutique_id is not null and public.peut_voir_finances(f.boutique_id)))
   order by (f.montant <= x.paye), f.echeance nulls last, f.date_facture
$$;

-- Relevé d'un fournisseur : factures, paiements, totaux.
create function public.releve_fournisseur(p_fournisseur uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare f public.fournisseurs; v_factures jsonb;
begin
  if not public.a_le_droit('depenses') or not (public.est_super_admin() or exists (select 1 from public.lieux_finances(null))) then
    raise exception 'Relevé réservé aux responsables financiers' using errcode = '42501';
  end if;
  select * into f from public.fournisseurs where id = p_fournisseur;
  if f.id is null then raise exception 'Fournisseur introuvable' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id, 'numero', d.numero, 'objet', d.objet, 'boutique', d.boutique, 'montant', d.montant, 'paye', d.paye,
           'reste', d.reste, 'date', d.date_facture, 'echeance', d.echeance, 'jours_retard', d.jours_retard, 'statut', d.statut,
           'paiements', (select coalesce(jsonb_agg(jsonb_build_object('date', coalesce(dp.paye_le::date, dp.date_depense), 'montant', dp.montant,
                                 'mode', dp.mode, 'numero', dp.numero) order by dp.paye_le), '[]')
                           from public.depenses dp where dp.facture_id = d.id and dp.statut = 'payee'))
         order by d.date_facture), '[]')
    into v_factures from public.dettes_fournisseurs() d where d.fournisseur_id = p_fournisseur;
  return jsonb_build_object(
    'fournisseur', jsonb_build_object('nom', f.nom, 'societe', f.societe, 'telephone', f.telephone, 'email', f.email, 'adresse', f.adresse),
    'factures', v_factures,
    'total', (select coalesce(sum((e->>'montant')::bigint), 0) from jsonb_array_elements(v_factures) e),
    'paye', (select coalesce(sum((e->>'paye')::bigint), 0) from jsonb_array_elements(v_factures) e),
    'reste', (select coalesce(sum((e->>'reste')::bigint), 0) from jsonb_array_elements(v_factures) e),
    'echu', (select coalesce(sum((e->>'reste')::bigint), 0) from jsonb_array_elements(v_factures) e where e->>'statut' = 'echue'),
    'edite_le', now());
end $$;

-- ---------------------------------------------------------------------
-- 3. Crédits clients : échéance, report tracé, droit, blocage si échu
-- ---------------------------------------------------------------------
alter table public.mouvements_credit add column echeance date;
alter table public.mouvements_credit add column echeance_motif text check (length(echeance_motif) <= 200);

-- Le registre reste inaltérable, sauf le report d'une échéance par
-- reporter_echeance_credit (seules ces deux colonnes peuvent changer).
create function public.credit_inalterable() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and current_setting('maxi.report_echeance', true) = 'oui'
     and (to_jsonb(new) - array['echeance', 'echeance_motif']) = (to_jsonb(old) - array['echeance', 'echeance_motif']) then
    return new;
  end if;
  raise exception 'Ce registre est inaltérable' using errcode = '42501';
end $$;
drop trigger inalterable on public.mouvements_credit;
create trigger inalterable before update or delete on public.mouvements_credit for each row execute function public.credit_inalterable();
-- Le journal garde l'identifiant de la ligne modifiée (il était retiré avec
-- les champs inchangés, donc perdu à chaque modification).
create or replace function public.journaliser() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_avant jsonb; v_apres jsonb; k text; v_cible text;
begin
  if tg_op in ('UPDATE','DELETE') then v_avant := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_apres := to_jsonb(new); end if;
  v_cible := coalesce(v_apres->>'id', v_avant->>'id', v_apres->>'cle', v_avant->>'cle', v_apres->>'profil_id', v_avant->>'profil_id');
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(v_apres) loop
      if v_avant->k = v_apres->k then v_avant := v_avant - k; v_apres := v_apres - k; end if;
    end loop;
    if v_apres = '{}'::jsonb then return new; end if;
  end if;
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values ((select auth.uid()), tg_op, tg_table_name, v_cible, v_avant, v_apres);
  return coalesce(new, old);
end $$;
create trigger audit after update on public.mouvements_credit for each row execute function public.journaliser();

-- Restes dus par crédit : les remboursements soldent les plus anciens d'abord.
create function public.credits_restants(p_client uuid) returns table (
  id bigint, boutique_id uuid, vente_id uuid, montant int, reste int, cree_le timestamptz, echeance date)
language sql stable security definer set search_path = '' as $$
  with c as (
    select m.id, m.boutique_id, m.vente_id, m.montant, m.cree_le, m.echeance,
           sum(m.montant) over (order by m.cree_le, m.id) as cumul
      from public.mouvements_credit m where m.client_id = p_client and m.nature = 'credit'),
  r as (select coalesce(sum(montant), 0) as rendu from public.mouvements_credit where client_id = p_client and nature <> 'credit')
  select c.id, c.boutique_id, c.vente_id, c.montant,
         greatest(0, least(c.montant, c.cumul - r.rendu))::int, c.cree_le, c.echeance
    from c, r
$$;

create function public.credit_echu(p_client uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(reste), 0)::int from public.credits_restants(p_client) where reste > 0 and echeance < current_date
$$;

create function public.controler_credit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Une restauration réinsère l'historique tel quel.
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  if new.nature = 'credit' then
    if not public.a_le_droit('ventes_credit') then
      raise exception 'Ce droit vous a été retiré (ventes à crédit) : voyez la Directrice' using errcode = '42501';
    end if;
    if coalesce((select (valeur #>> '{}')::boolean from public.parametres where cle = 'credit_bloquer_si_echu'), true)
       and public.credit_echu(new.client_id) > 0 then
      raise exception 'Crédit refusé : ce client a % FCFA de crédit échu à régler d''abord', public.credit_echu(new.client_id) using errcode = '42501';
    end if;
    new.echeance := coalesce(new.echeance, current_date + public.parametre_entier('credit_delai_jours', 30));
    if new.echeance < current_date then raise exception 'Échéance invalide'; end if;
  else
    new.echeance := null;
  end if;
  return new;
end $$;
create trigger controle before insert on public.mouvements_credit for each row execute function public.controler_credit();

alter table public.droits_retires drop constraint droits_retires_droit_check;
alter table public.droits_retires add constraint droits_retires_droit_check check (droit in (
  'ajout_produits', 'modification_prix', 'entrees_stock', 'remises', 'annulations', 'retours', 'inventaires',
  'benefices', 'depenses', 'cloture_caisse', 'rapports', 'exports', 'consultation_stock',
  'transfert_creer', 'transfert_valider', 'transfert_preparer', 'transfert_expedier', 'transfert_recevoir',
  'transfert_ecarts', 'transfert_annuler', 'transfert_consulter', 'pertes_valider', 'ventes_credit'));

-- Report d'une échéance : responsable du lieu du crédit, motif obligatoire.
create function public.reporter_echeance_credit(p_mouvement bigint, p_echeance date, p_motif text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.mouvements_credit;
begin
  select * into m from public.mouvements_credit where id = p_mouvement;
  if m.id is null or m.nature <> 'credit' then raise exception 'Crédit introuvable' using errcode = '22023'; end if;
  if not (public.est_super_admin() or public.peut_gerer_boutique(m.boutique_id)) then
    raise exception 'Seuls la gérante et la direction reportent une échéance' using errcode = '42501';
  end if;
  if p_echeance is null or p_echeance < current_date or p_echeance > current_date + 365 then
    raise exception 'Nouvelle échéance invalide (dans l''année à venir)' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Indiquez le motif du report' using errcode = '22023'; end if;
  if not exists (select 1 from public.credits_restants(m.client_id) c where c.id = m.id and c.reste > 0) then
    raise exception 'Ce crédit est déjà réglé' using errcode = '22023';
  end if;
  perform set_config('maxi.report_echeance', 'oui', true);
  update public.mouvements_credit set echeance = p_echeance, echeance_motif = left(trim(p_motif), 200) where id = p_mouvement;
  perform set_config('maxi.report_echeance', '', true);
end $$;

-- Crédits non réglés des lieux visibles : un ligne par client et par lieu.
create function public.credits_en_cours(p_boutique uuid default null) returns table (
  client_id uuid, client text, telephone text, boutique_id uuid, boutique text, du int, echu int,
  prochaine_echeance date, plus_ancienne_echeance date, jours_retard int, nb_credits int)
language sql stable security definer set search_path = '' as $$
  select cl.id, cl.nom || coalesce(' ' || cl.prenom, ''), cl.telephone, c.boutique_id, b.nom,
         sum(c.reste)::int, coalesce(sum(c.reste) filter (where c.echeance < current_date), 0)::int,
         min(c.echeance) filter (where c.echeance >= current_date), min(c.echeance),
         greatest(0, current_date - min(c.echeance))::int, count(*)::int
    from public.clients cl
    cross join lateral public.credits_restants(cl.id) c
    join public.boutiques b on b.id = c.boutique_id
   where c.reste > 0
     and (p_boutique is null or c.boutique_id = p_boutique)
     and (public.est_super_admin() or public.peut_vendre(c.boutique_id) or public.peut_voir_finances(c.boutique_id))
     and exists (select 1 from public.mouvements_credit m where m.client_id = cl.id and m.nature = 'credit')
   group by cl.id, c.boutique_id, b.nom
   order by coalesce(sum(c.reste) filter (where c.echeance < current_date), 0) desc, min(c.echeance)
$$;

-- Relevé d'un client : mouvements des lieux visibles, crédits restants, solde.
create function public.releve_client(p_client uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare cl public.clients; v_mouv jsonb; v_credits jsonb;
begin
  if not public.sert_les_clients() then raise exception 'Accès réservé à l''équipe de vente' using errcode = '42501'; end if;
  select * into cl from public.clients where id = p_client;
  if cl.id is null then raise exception 'Client introuvable' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('date', m.cree_le, 'nature', m.nature, 'montant', m.montant, 'mode', m.mode,
           'reference', m.reference, 'boutique', b.nom, 'vente', v.numero, 'echeance', m.echeance, 'auteur', pr.nom_complet,
           'solde', m.solde) order by m.cree_le, m.id), '[]')
    into v_mouv
    from (select x.*, sum(case when x.nature = 'credit' then x.montant else -x.montant end) over (order by x.cree_le, x.id) as solde
            from public.mouvements_credit x where x.client_id = p_client) m
    join public.boutiques b on b.id = m.boutique_id
    left join public.ventes v on v.id = m.vente_id
    left join public.profils pr on pr.id = m.auteur_id
   where public.est_super_admin() or public.peut_vendre(m.boutique_id) or public.peut_voir_finances(m.boutique_id);
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'date', c.cree_le, 'montant', c.montant, 'reste', c.reste,
           'echeance', c.echeance, 'boutique', b.nom, 'vente', v.numero,
           'jours_retard', greatest(0, current_date - c.echeance), 'echu', c.echeance < current_date) order by c.cree_le), '[]')
    into v_credits
    from public.credits_restants(p_client) c join public.boutiques b on b.id = c.boutique_id
    left join public.ventes v on v.id = c.vente_id
   where c.reste > 0;
  return jsonb_build_object(
    'client', jsonb_build_object('nom', cl.nom, 'prenom', cl.prenom, 'telephone', cl.telephone, 'plafond', cl.plafond_credit),
    'mouvements', v_mouv, 'credits', v_credits,
    'solde', public.solde_credit(p_client), 'echu', public.credit_echu(p_client), 'edite_le', now());
end $$;

-- ---------------------------------------------------------------------
-- 4. Alerte quotidienne des échéances
-- ---------------------------------------------------------------------
create function public.alerter_echeances(p_jours int default 3) returns int
language plpgsql security definer set search_path = '' as $$
declare b record; v_total int := 0; v_echues int; v_proches int; v_reste bigint;
begin
  select count(*) filter (where d.echeance < current_date), count(*) filter (where d.echeance >= current_date), coalesce(sum(d.reste), 0)
    into v_echues, v_proches, v_reste
    from (select f.echeance, f.montant - coalesce((select sum(dp.montant) from public.depenses dp where dp.facture_id = f.id and dp.statut = 'payee'), 0) as reste
            from public.factures f where not f.annulee and f.echeance is not null and f.echeance <= current_date + p_jours) d
   where d.reste > 0;
  if v_echues + v_proches > 0 then
    v_total := v_total + public.notifier(public.directrices(), 'rappel',
      case when v_echues > 0 then 'urgent' else 'important' end::public.niveau_notification,
      case when v_echues > 0 then 'Factures fournisseurs échues' else 'Factures fournisseurs à régler' end,
      concat_ws(', ', case when v_echues > 0 then v_echues || ' facture(s) échue(s)' end,
                      case when v_proches > 0 then v_proches || ' à régler d''ici ' || p_jours || ' jours' end) || ' : ' || v_reste || ' FCFA',
      '/depenses/factures', 'echeances-factures:' || current_date);
  end if;
  for b in
    select c.boutique_id, bo.nom, count(distinct cl.id) as clients, sum(c.reste) as montant
      from public.clients cl cross join lateral public.credits_restants(cl.id) c
      join public.boutiques bo on bo.id = c.boutique_id and bo.supprimee_le is null
     where c.reste > 0 and c.echeance < current_date
       and exists (select 1 from public.mouvements_credit m where m.client_id = cl.id and m.nature = 'credit')
     group by c.boutique_id, bo.nom
  loop
    v_total := v_total + public.notifier(public.responsables_boutique(b.boutique_id), 'rappel', 'important',
      'Crédits clients échus', b.nom || ' : ' || b.clients || ' client(s), ' || b.montant || ' FCFA à recouvrer',
      '/boutique/' || b.boutique_id || '/clients', 'credits-echus:' || b.boutique_id || ':' || current_date);
  end loop;
  return v_total;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $c$select cron.schedule('maxi-alerte-echeances', '30 7 * * *', 'select public.alerter_echeances(3)')$c$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. Rapports des dettes fournisseurs et des crédits clients
-- ---------------------------------------------------------------------
create or replace function public.rapport(p_type text, p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not public.a_le_droit('rapports') then raise exception 'Le droit de consulter les rapports vous a été retiré' using errcode = '42501'; end if;
  if p_type in ('transferts', 'pertes', 'dettes_fournisseurs', 'credits_clients') then
    if p_debut is null or p_fin is null or p_fin <= p_debut or p_fin - p_debut > interval '400 days' then raise exception 'Période invalide (400 jours au plus)'; end if;
    if p_boutique is null then
      if not exists (select 1 from public.profils where id = (select auth.uid()) and actif and role in ('super_admin','responsable_enseigne')) then
        raise exception 'Les rapports du groupe sont réservés à la direction' using errcode = '42501';
      end if;
    elsif p_type = 'dettes_fournisseurs' and not public.peut_voir_finances(p_boutique) then
      raise exception 'Ce rapport est réservé aux responsables financiers du lieu' using errcode = '42501';
    elsif not (public.peut_gerer_stock(p_boutique) or public.peut_voir_finances(p_boutique)) then
      raise exception 'Ce rapport est réservé aux responsables du lieu' using errcode = '42501';
    end if;
  end if;
  if p_type = 'dettes_fournisseurs' then
    select coalesce(jsonb_agg(x order by x.echeance nulls last), '[]') into r from (
      select d.fournisseur, d.numero, d.boutique as lieu, to_char(d.date_facture, 'YYYY-MM-DD') as date,
             to_char(d.echeance, 'YYYY-MM-DD') as echeance, d.montant, d.paye, d.reste, d.jours_retard,
             case d.statut when 'soldee' then 'Soldée' when 'echue' then 'Échue' when 'bientot' then 'Bientôt due' else 'En cours' end as statut
        from public.dettes_fournisseurs() d
       where d.date_facture >= p_debut::date and d.date_facture < p_fin::date + 1
         and (p_boutique is null or d.boutique_id = p_boutique)) x;
    return r;
  end if;
  if p_type = 'credits_clients' then
    select coalesce(jsonb_agg(x order by x.echu desc, x.du desc), '[]') into r from (
      select c.client, c.telephone, c.boutique as lieu, c.du, c.echu, c.nb_credits as credits,
             to_char(c.plus_ancienne_echeance, 'YYYY-MM-DD') as echeance, c.jours_retard
        from public.credits_en_cours(p_boutique) c) x;
    return r;
  end if;
  if p_type = 'pertes' then
    select coalesce(jsonb_agg(x order by x.date desc), '[]') into r from (
      select pe.numero, to_char(pe.declare_le, 'YYYY-MM-DD HH24:MI') as date, b.nom as lieu, p.nom || coalesce(' ' || p.variante, '') as produit,
             c.nom as categorie, public.libelle_nature_perte(pe.nature) as nature, pe.quantite,
             coalesce(pe.valeur, pe.quantite::bigint * coalesce(p.prix_achat, 0)) as valeur, pe.motif,
             case pe.statut when 'validee' then 'Validée' when 'refusee' then 'Refusée' else 'À valider' end as statut,
             d.nom_complet as declare_par, v.nom_complet as decide_par
        from public.pertes pe join public.boutiques b on b.id = pe.boutique_id join public.produits p on p.id = pe.produit_id
        join public.categories c on c.id = public.racine_categorie(p.categorie_id)
        join public.profils d on d.id = pe.declare_par left join public.profils v on v.id = pe.decide_par
       where pe.declare_le >= p_debut and pe.declare_le < p_fin
         and (p_boutique is null or pe.boutique_id = p_boutique)
         and (p_boutique is not null or pe.boutique_id in (select public.lieux_finances(null)))) x;
    if not public.a_le_droit('benefices') then
      select coalesce(jsonb_agg(e - 'valeur'), '[]') into r from jsonb_array_elements(r) e;
    end if;
    return r;
  end if;
  if p_type = 'transferts' then
    select coalesce(jsonb_agg(x order by x.date desc), '[]') into r from (
      select t.numero, to_char(t.demande_le, 'YYYY-MM-DD HH24:MI') as date, s.nom as depart, d.nom as arrivee, t.statut::text as statut,
             t.motif, count(lt.*) as produits, coalesce(sum(lt.quantite_demandee), 0) as demandees, coalesce(sum(lt.quantite_expediee), 0) as expediees,
             coalesce(sum(lt.quantite_recue), 0) as recues, coalesce(sum(lt.quantite_endommagee), 0) as endommagees,
             coalesce(sum(lt.quantite_expediee), 0) - coalesce(sum(lt.quantite_recue), 0) - coalesce(sum(lt.quantite_endommagee), 0) as ecart,
             to_char(t.expedie_le, 'YYYY-MM-DD') as expedie_le, to_char(t.recu_le, 'YYYY-MM-DD') as recu_le, t.transporteur
        from public.transferts t join public.boutiques s on s.id = t.source_id join public.boutiques d on d.id = t.destination_id
        left join public.lignes_transfert lt on lt.transfert_id = t.id
       where t.demande_le >= p_debut and t.demande_le < p_fin
         and (p_boutique is null or t.source_id = p_boutique or t.destination_id = p_boutique)
         and (p_boutique is not null or exists (select 1 from public.lieux_finances(null) f where f = t.source_id or f = t.destination_id))
       group by t.id, s.nom, d.nom) x;
    return r;
  end if;
  if p_type = 'benefices' and not public.a_le_droit('benefices') then
    raise exception 'Le droit de consulter les bénéfices vous a été retiré' using errcode = '42501';
  end if;
  r := public.rapport_brut(p_type, p_boutique, p_debut, p_fin);
  if not public.a_le_droit('benefices') then
    select coalesce(jsonb_agg(e - array['marge', 'marge_pct', 'cout_achat', 'benefice_estime']), '[]') into r from jsonb_array_elements(r) e;
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- 6. Restauration : l'historique des crédits revient sans nouveau contrôle
-- ---------------------------------------------------------------------
create or replace function public.restaurer_sauvegarde(p_doc jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b jsonb; n int;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut restaurer la base.' using errcode = '42501';
  end if;
  if p_doc ? 'empreinte' and md5((p_doc->'tables')::text) is distinct from p_doc->>'empreinte' then
    raise exception 'Sauvegarde altérée : son empreinte ne correspond pas à son contenu.' using errcode = '22023';
  end if;
  perform set_config('maxi.restauration', 'oui', true);
  b := public.restaurer_sauvegarde_brut(p_doc);
  insert into public.pertes overriding system value
    select * from jsonb_populate_recordset(null::public.pertes, coalesce(p_doc->'tables'->'pertes', '[]')) on conflict do nothing;
  get diagnostics n = row_count;
  perform setval(pg_get_serial_sequence('public.pertes', 'numero'), greatest((select max(numero) from public.pertes), 1));
  perform set_config('maxi.restauration', '', true);
  return b || jsonb_build_object('pertes', n);
end $$;

-- ---------------------------------------------------------------------
-- 7. Droits d'exécution
-- ---------------------------------------------------------------------
revoke execute on function public.parametre_entier(text, int), public.enregistrer_facture_fournisseur(jsonb), public.dettes_fournisseurs(),
  public.releve_fournisseur(uuid), public.credit_inalterable(), public.credits_restants(uuid), public.credit_echu(uuid),
  public.controler_credit(), public.reporter_echeance_credit(bigint, date, text), public.credits_en_cours(uuid),
  public.releve_client(uuid), public.alerter_echeances(int) from public, anon;
revoke execute on function public.credit_inalterable(), public.controler_credit(), public.alerter_echeances(int),
  public.credits_restants(uuid), public.credit_echu(uuid), public.parametre_entier(text, int) from authenticated;
grant execute on function public.enregistrer_facture_fournisseur(jsonb), public.dettes_fournisseurs(), public.releve_fournisseur(uuid),
  public.reporter_echeance_credit(bigint, date, text), public.credits_en_cours(uuid),
  public.releve_client(uuid) to authenticated;
