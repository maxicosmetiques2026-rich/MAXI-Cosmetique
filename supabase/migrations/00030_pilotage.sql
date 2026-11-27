-- =====================================================================
-- 00030 Pilotage : tableau de bord, rapports, journal des connexions
-- =====================================================================
-- 1. tableau_bord : tous les indicateurs d'un lieu (ou du groupe) sur une
--    période, avec la période précédente pour comparer. Les montants, marges
--    et dépenses ne sont rendus qu'à ceux qui voient les finances (gérante,
--    comptable, direction) ; les autres ne reçoivent que le stock.
-- 2. rapport : un rapport tabulaire par type (ventes, stock, dépenses, caisse,
--    bénéfices, inventaires, retours, vendeurs, catégories, produits,
--    fournisseurs), prêt à afficher ou à exporter.
-- 3. journaliser_connexion : connexions et déconnexions entrent au journal.

-- Lieux visibles en finances : un lieu donné, ou tous ceux du périmètre.
create function public.lieux_finances(p_boutique uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select b.id from public.boutiques b
   where (p_boutique is null or b.id = p_boutique) and b.supprimee_le is null and public.peut_voir_finances(b.id)
$$;

-- Chaque ligne vendue, à son prix réellement payé (remises d'article, de panier
-- et de fidélité réparties) et à son coût d'achat actuel.
create function public.lignes_nettes(p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns table (vente_id uuid, boutique_id uuid, realisee_le timestamptz, vendeur_id uuid, produit_id uuid,
               categorie_id uuid, quantite int, montant numeric, cout numeric)
language sql stable security definer set search_path = '' as $$
  select v.id, v.boutique_id, v.realisee_le, v.vendeur_id, lv.produit_id, p.categorie_id, lv.quantite,
         (lv.prix_unitaire * lv.quantite - lv.remise) * case when b.base > 0 then v.total::numeric / b.base else 0 end,
         lv.quantite * coalesce(p.prix_achat, 0)::numeric
    from public.ventes v
    join public.lignes_vente lv on lv.vente_id = v.id
    join public.produits p on p.id = lv.produit_id
    join lateral (select v.sous_total - coalesce(sum(x.remise), 0) as base from public.lignes_vente x where x.vente_id = v.id) b on true
   where v.statut = 'validee' and v.realisee_le >= p_debut and v.realisee_le < p_fin
     and v.boutique_id in (select public.lieux_finances(p_boutique))
$$;

-- Chiffre d'affaires net (ventes moins retours) sur une fenêtre.
create function public.ca_net(p_boutique uuid, p_debut timestamptz, p_fin timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(total) from public.ventes where statut = 'validee' and realisee_le >= p_debut and realisee_le < p_fin
                     and boutique_id in (select public.lieux_finances(p_boutique))), 0)
       - coalesce((select sum(montant) from public.retours where cree_le >= p_debut and cree_le < p_fin
                     and boutique_id in (select public.lieux_finances(p_boutique))), 0)
$$;

create function public.racine_categorie(p_categorie uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(c.parent_id, c.id) from public.categories c where c.id = p_categorie
$$;

create function public.tableau_bord(p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_finances boolean; v_duree interval; v_avant timestamptz; r jsonb; v_jour timestamptz; v_stock jsonb;
  v_lieux uuid[];
begin
  if p_debut is null or p_fin is null or p_fin <= p_debut or p_fin - p_debut > interval '400 days' then
    raise exception 'Période invalide (400 jours au plus)';
  end if;
  if p_boutique is null then
    if not exists (select 1 from public.profils where id = (select auth.uid()) and actif and role in ('super_admin','responsable_enseigne')) then
      raise exception 'Le tableau du groupe est réservé à la direction' using errcode = '42501';
    end if;
  elsif not public.peut_voir_boutique(p_boutique) then
    raise exception 'Accès refusé à ce lieu' using errcode = '42501';
  end if;
  v_finances := exists (select 1 from public.lieux_finances(p_boutique));
  v_lieux := case when p_boutique is null then array(select public.lieux_finances(null)) else array[p_boutique] end;
  v_duree := p_fin - p_debut;
  v_avant := p_debut - v_duree;
  v_jour := date_trunc('day', now());

  -- Stock (visible par toute l'équipe du lieu).
  select jsonb_build_object(
           'disponibles', count(*) filter (where s.quantite > 0),
           'ruptures', count(*) filter (where s.quantite <= 0),
           'faibles', count(*) filter (where s.quantite > 0 and public.seuil_effectif(s.seuil_alerte) > 0 and s.quantite <= public.seuil_effectif(s.seuil_alerte)),
           'unites', coalesce(sum(greatest(s.quantite, 0)), 0),
           'valeur_vente', coalesce(sum(greatest(s.quantite, 0)::bigint * p.prix_vente), 0),
           'valeur_achat', case when v_finances then coalesce(sum(greatest(s.quantite, 0)::bigint * coalesce(p.prix_achat, 0)), 0) end,
           'peremptions', (select count(*) from public.lots lo where lo.boutique_id = any (v_lieux) and lo.quantite_restante > 0
                             and lo.peremption is not null and lo.peremption <= current_date + 60))
    into v_stock
    from public.stocks s join public.produits p on p.id = s.produit_id and p.actif
   where s.boutique_id = any (v_lieux);

  if not v_finances then
    return jsonb_build_object('finances', false, 'stock', v_stock);
  end if;

  with l as (select * from public.lignes_nettes(p_boutique, p_debut, p_fin)),
       la as (select * from public.lignes_nettes(p_boutique, v_avant, p_debut)),
       v as (select * from public.ventes where statut = 'validee' and realisee_le >= p_debut and realisee_le < p_fin
              and boutique_id in (select public.lieux_finances(p_boutique)))
  select jsonb_build_object(
    'finances', true,
    'stock', v_stock,
    'periode', jsonb_build_object(
      'ca', public.ca_net(p_boutique, p_debut, p_fin),
      'nb_ventes', (select count(*) from v),
      'remises', (select coalesce(sum(remise), 0) from v),
      'retours', (select coalesce(sum(montant), 0) from public.retours where cree_le >= p_debut and cree_le < p_fin and boutique_id in (select public.lieux_finances(p_boutique))),
      'benefice', (select coalesce(round(sum(montant - cout)), 0) from l),
      'unites', (select coalesce(sum(quantite), 0) from l)),
    'precedente', jsonb_build_object(
      'ca', public.ca_net(p_boutique, v_avant, p_debut),
      'nb_ventes', (select count(*) from public.ventes where statut = 'validee' and realisee_le >= v_avant and realisee_le < p_debut and boutique_id in (select public.lieux_finances(p_boutique))),
      'benefice', (select coalesce(round(sum(montant - cout)), 0) from la)),
    'fenetres', jsonb_build_object(
      'jour', public.ca_net(p_boutique, v_jour, v_jour + interval '1 day'),
      'semaine', public.ca_net(p_boutique, date_trunc('week', now()), date_trunc('week', now()) + interval '7 days'),
      'mois', public.ca_net(p_boutique, date_trunc('month', now()), date_trunc('month', now()) + interval '1 month'),
      'annee', public.ca_net(p_boutique, date_trunc('year', now()), date_trunc('year', now()) + interval '1 year')),
    'depenses', jsonb_build_object(
      'jour', (select coalesce(sum(montant), 0) from public.depenses where statut in ('approuvee','payee') and date_depense = current_date
                 and (boutique_id = any (v_lieux) or (p_boutique is null and boutique_id is null and public.est_super_admin()))),
      'mois', (select coalesce(sum(montant), 0) from public.depenses where statut in ('approuvee','payee') and date_depense >= date_trunc('month', now())::date
                 and (boutique_id = any (v_lieux) or (p_boutique is null and boutique_id is null and public.est_super_admin()))),
      'periode', (select coalesce(sum(montant), 0) from public.depenses where statut in ('approuvee','payee')
                 and date_depense >= p_debut::date and date_depense < p_fin::date
                 and (boutique_id = any (v_lieux) or (p_boutique is null and boutique_id is null and public.est_super_admin())))),
    'paiements', (select jsonb_build_object(
        'especes', coalesce(sum(montant_especes), 0),
        'tmoney', coalesce(sum(montant_mobile) filter (where operateur_mobile = 'tmoney'), 0),
        'flooz', coalesce(sum(montant_mobile) filter (where operateur_mobile = 'flooz'), 0),
        'mobile', coalesce(sum(montant_mobile) filter (where operateur_mobile is null), 0),
        'carte', coalesce(sum(montant_carte), 0), 'credit', coalesce(sum(montant_credit), 0), 'avoir', coalesce(sum(montant_avoir), 0)) from v),
    'courbe', coalesce((select jsonb_agg(jsonb_build_object('jour', j, 'ca', ca, 'nb', nb) order by j) from (
        select case when p_fin - p_debut > interval '93 days' then date_trunc('month', realisee_le) else date_trunc('day', realisee_le) end as j,
               sum(total) as ca, count(*) as nb from v group by 1) c), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('categorie', c.nom, 'ca', round(x.ca), 'unites', x.u) order by x.ca desc) from (
        select public.racine_categorie(categorie_id) as cat, sum(montant) as ca, sum(quantite) as u from l group by 1) x
        join public.categories c on c.id = x.cat), '[]'::jsonb),
    'top', coalesce((select jsonb_agg(t) from (
        select p.nom || coalesce(' ' || p.variante, '') as produit, sum(l.quantite)::int as unites, round(sum(l.montant)) as ca, round(sum(l.montant - l.cout)) as marge
          from l join public.produits p on p.id = l.produit_id group by p.id, p.nom, p.variante order by sum(l.quantite) desc, sum(l.montant) desc limit 10) t), '[]'::jsonb),
    'flop', coalesce((select jsonb_agg(t) from (
        select p.nom || coalesce(' ' || p.variante, '') as produit, coalesce(sum(l.quantite), 0)::int as unites, sum(s.quantite)::int as en_stock
          from public.stocks s join public.produits p on p.id = s.produit_id and p.actif
          left join l on l.produit_id = s.produit_id and l.boutique_id = s.boutique_id
         where s.boutique_id = any (v_lieux) and s.quantite > 0
         group by p.id, p.nom, p.variante order by coalesce(sum(l.quantite), 0), sum(s.quantite) desc limit 10) t), '[]'::jsonb),
    'dernieres', coalesce((select jsonb_agg(t) from (
        select x.id, x.numero, x.realisee_le, x.total, x.client_nom, x.statut, pr.nom_complet as vendeur, b.nom as boutique
          from public.ventes x join public.profils pr on pr.id = x.vendeur_id join public.boutiques b on b.id = x.boutique_id
         where x.boutique_id in (select public.lieux_finances(p_boutique))
         order by x.realisee_le desc limit 10) t), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- 2. Rapports
-- ---------------------------------------------------------------------
create function public.rapport(p_type text, p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; v_stock_seul boolean;
begin
  if p_debut is null or p_fin is null or p_fin <= p_debut or p_fin - p_debut > interval '400 days' then
    raise exception 'Période invalide (400 jours au plus)';
  end if;
  v_stock_seul := p_type in ('stock', 'inventaires');
  if p_boutique is null then
    if not exists (select 1 from public.profils where id = (select auth.uid()) and actif and role in ('super_admin','responsable_enseigne')) then
      raise exception 'Les rapports du groupe sont réservés à la direction' using errcode = '42501';
    end if;
  elsif not (public.peut_voir_finances(p_boutique) or (v_stock_seul and public.peut_gerer_stock(p_boutique))) then
    raise exception 'Ce rapport est réservé à la gérante, à la comptable et à la direction' using errcode = '42501';
  end if;

  if p_type = 'ventes_jour' then
    with v as (select date_trunc('day', realisee_le) as j, count(*) as nb, sum(total) as ca, sum(remise) as rem, round(avg(total)) as panier
                 from public.ventes where statut = 'validee' and realisee_le >= p_debut and realisee_le < p_fin
                  and boutique_id in (select public.lieux_finances(p_boutique)) group by 1),
         m as (select date_trunc('day', realisee_le) as j, round(sum(montant - cout)) as marge from public.lignes_nettes(p_boutique, p_debut, p_fin) group by 1)
    select coalesce(jsonb_agg(jsonb_build_object('jour', to_char(v.j, 'YYYY-MM-DD'), 'ventes', v.nb, 'chiffre_affaires', v.ca, 'remises', v.rem,
                                                  'panier_moyen', v.panier, 'benefice_estime', coalesce(m.marge, 0)) order by v.j), '[]')
      into r from v left join m on m.j = v.j;
  elsif p_type = 'ventes' then
    select coalesce(jsonb_agg(x order by x.date desc), '[]') into r from (
      select v.numero, to_char(v.realisee_le, 'YYYY-MM-DD HH24:MI') as date, b.nom as boutique, pr.nom_complet as vendeur, v.client_nom as client,
             v.sous_total, v.remise, v.total, v.montant_especes as especes,
             case when v.operateur_mobile = 'flooz' then 0 else v.montant_mobile end as tmoney,
             case when v.operateur_mobile = 'flooz' then v.montant_mobile else 0 end as flooz,
             v.montant_carte as carte, v.montant_credit as credit, v.montant_avoir as avoir,
             case when v.statut = 'validee' then 'Payée' else 'Annulée' end as statut
        from public.ventes v join public.boutiques b on b.id = v.boutique_id join public.profils pr on pr.id = v.vendeur_id
       where v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))) x;
  elsif p_type in ('ventes_produit', 'benefices') then
    select coalesce(jsonb_agg(x order by x.chiffre_affaires desc), '[]') into r from (
      select p.nom || coalesce(' ' || p.variante, '') as produit, c.nom as categorie, sum(l.quantite) as unites,
             round(sum(l.montant)) as chiffre_affaires, round(sum(l.cout)) as cout_achat, round(sum(l.montant - l.cout)) as marge,
             case when sum(l.montant) > 0 then round(100 * sum(l.montant - l.cout) / sum(l.montant), 1) end as marge_pct
        from public.lignes_nettes(p_boutique, p_debut, p_fin) l join public.produits p on p.id = l.produit_id
        join public.categories c on c.id = public.racine_categorie(p.categorie_id)
       group by p.id, p.nom, p.variante, c.nom) x;
  elsif p_type = 'ventes_categorie' then
    select coalesce(jsonb_agg(x order by x.chiffre_affaires desc), '[]') into r from (
      select c.nom as categorie, sum(l.quantite) as unites, round(sum(l.montant)) as chiffre_affaires, round(sum(l.montant - l.cout)) as marge
        from public.lignes_nettes(p_boutique, p_debut, p_fin) l join public.categories c on c.id = public.racine_categorie(l.categorie_id)
       group by c.nom) x;
  elsif p_type = 'ventes_vendeur' then
    select coalesce(jsonb_agg(x order by x.chiffre_affaires desc), '[]') into r from (
      select pr.nom_complet as vendeur, count(*) filter (where v.statut = 'validee') as ventes,
             coalesce(sum(v.total) filter (where v.statut = 'validee'), 0) as chiffre_affaires,
             coalesce(sum(v.remise) filter (where v.statut = 'validee'), 0) as remises,
             count(*) filter (where v.statut <> 'validee') as annulees
        from public.ventes v join public.profils pr on pr.id = v.vendeur_id
       where v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))
       group by pr.nom_complet) x;
  elsif p_type = 'paiements' then
    select jsonb_agg(x) into r from (
      select 'Espèces' as mode, coalesce(sum(montant_especes), 0) as montant from public.ventes v where v.statut = 'validee' and v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))
      union all select 'TMoney', coalesce(sum(montant_mobile) filter (where operateur_mobile = 'tmoney'), 0) from public.ventes v where v.statut = 'validee' and v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))
      union all select 'Flooz', coalesce(sum(montant_mobile) filter (where operateur_mobile = 'flooz'), 0) from public.ventes v where v.statut = 'validee' and v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))
      union all select 'Mobile Money (non précisé)', coalesce(sum(montant_mobile) filter (where operateur_mobile is null), 0) from public.ventes v where v.statut = 'validee' and v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))
      union all select 'Carte', coalesce(sum(montant_carte), 0) from public.ventes v where v.statut = 'validee' and v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))
      union all select 'Crédit', coalesce(sum(montant_credit), 0) from public.ventes v where v.statut = 'validee' and v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))
      union all select 'Avoir', coalesce(sum(montant_avoir), 0) from public.ventes v where v.statut = 'validee' and v.realisee_le >= p_debut and v.realisee_le < p_fin and v.boutique_id in (select public.lieux_finances(p_boutique))) x;
  elsif p_type = 'stock' then
    select coalesce(jsonb_agg(x order by x.categorie, x.produit), '[]') into r from (
      select p.nom || coalesce(' ' || p.variante, '') as produit, c.nom as categorie, b.nom as lieu, s.quantite, public.seuil_effectif(s.seuil_alerte) as seuil,
             p.prix_achat, p.prix_vente, greatest(s.quantite, 0)::bigint * coalesce(p.prix_achat, 0) as valeur_achat,
             greatest(s.quantite, 0)::bigint * p.prix_vente as valeur_vente
        from public.stocks s join public.produits p on p.id = s.produit_id and p.actif
        join public.categories c on c.id = public.racine_categorie(p.categorie_id) join public.boutiques b on b.id = s.boutique_id
       where s.boutique_id in (select b2.id from public.boutiques b2 where (p_boutique is null or b2.id = p_boutique)
                                 and (public.peut_voir_finances(b2.id) or public.peut_gerer_stock(b2.id)))) x;
  elsif p_type = 'depenses' then
    select coalesce(jsonb_agg(x order by x.date desc), '[]') into r from (
      select d.numero, d.date_depense as date, coalesce(b.nom, 'Groupe') as lieu, d.categorie, d.libelle, d.beneficiaire, d.montant, d.mode::text as mode, d.statut::text as statut
        from public.depenses d left join public.boutiques b on b.id = d.boutique_id
       where d.date_depense >= p_debut::date and d.date_depense < p_fin::date
         and (d.boutique_id in (select public.lieux_finances(p_boutique)) or (p_boutique is null and d.boutique_id is null and public.est_super_admin()))) x;
  elsif p_type = 'caisse' then
    select coalesce(jsonb_agg(x order by x.date desc), '[]') into r from (
      select to_char(c.cloturee_le, 'YYYY-MM-DD HH24:MI') as date, b.nom as boutique, pr.nom_complet as par, c.nb_ventes, c.total_ventes, c.fond_initial,
             c.ventes_especes, c.entrees, c.sorties, c.especes_attendues, c.especes_comptees, c.ecart_especes as ecart,
             c.tmoney_attendu as tmoney, c.flooz_attendu as flooz, c.carte_attendue as carte,
             case when c.annulee_le is null then 'Clôturée' else 'Rouverte' end as statut
        from public.clotures_caisse c join public.boutiques b on b.id = c.boutique_id join public.profils pr on pr.id = c.cloturee_par
       where c.cloturee_le >= p_debut and c.cloturee_le < p_fin and c.boutique_id in (select public.lieux_finances(p_boutique))) x;
  elsif p_type = 'inventaires' then
    select coalesce(jsonb_agg(x order by x.date desc), '[]') into r from (
      select to_char(i.ouvert_le, 'YYYY-MM-DD') as date, b.nom as lieu, i.portee::text as portee, i.statut,
             (select count(*) from public.lignes_inventaire li where li.inventaire_id = i.id) as produits_comptes,
             i.nb_ecarts as ecarts, i.valeur_ecart, i.observations
        from public.inventaires i join public.boutiques b on b.id = i.boutique_id
       where i.ouvert_le >= p_debut and i.ouvert_le < p_fin
         and i.boutique_id in (select b2.id from public.boutiques b2 where (p_boutique is null or b2.id = p_boutique)
                                 and (public.peut_voir_finances(b2.id) or public.peut_gerer_stock(b2.id)))) x;
  elsif p_type = 'retours' then
    select coalesce(jsonb_agg(x order by x.date desc), '[]') into r from (
      select rt.numero, to_char(rt.cree_le, 'YYYY-MM-DD HH24:MI') as date, b.nom as boutique, v.numero as ticket, rt.motif, rt.mode,
             rt.montant, (select string_agg(lr.quantite || ' ' || p.nom || case when lr.revendable then '' else ' (abîmé)' end, ', ')
                            from public.lignes_retour lr join public.produits p on p.id = lr.produit_id where lr.retour_id = rt.id) as articles,
             pr.nom_complet as par
        from public.retours rt join public.ventes v on v.id = rt.vente_id join public.boutiques b on b.id = rt.boutique_id join public.profils pr on pr.id = rt.auteur_id
       where rt.cree_le >= p_debut and rt.cree_le < p_fin and rt.boutique_id in (select public.lieux_finances(p_boutique))) x;
  elsif p_type = 'fournisseurs' then
    select coalesce(jsonb_agg(x order by x.montant desc), '[]') into r from (
      select coalesce(f.nom, re.provenance, 'Sans fournisseur') as fournisseur, count(*) as receptions, sum(re.nb_unites) as unites, sum(re.montant_total) as montant
        from public.receptions re left join public.fournisseurs f on f.id = re.fournisseur_id
       where re.recue_le >= p_debut::date and re.recue_le < p_fin::date and re.boutique_id in (select public.lieux_finances(p_boutique))
       group by 1) x;
  else
    raise exception 'Rapport inconnu : %', p_type;
  end if;
  return coalesce(r, '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 3. Connexions et déconnexions au journal
-- ---------------------------------------------------------------------
create function public.journaliser_connexion(p_action text, p_appareil text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or p_action not in ('CONNEXION', 'DECONNEXION') then return; end if;
  -- Pas plus d'une trace identique par minute (rechargements répétés).
  if exists (select 1 from public.journal where acteur_id = (select auth.uid()) and action = p_action and cree_le > now() - interval '1 minute') then return; end if;
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values ((select auth.uid()), p_action, 'session', (select auth.uid())::text, null,
          case when p_appareil is null then null else jsonb_build_object('appareil', left(p_appareil, 160)) end);
end $$;
create index if not exists journal_acteur_date on public.journal (acteur_id, cree_le desc);

revoke execute on function public.lieux_finances(uuid), public.lignes_nettes(uuid, timestamptz, timestamptz),
  public.ca_net(uuid, timestamptz, timestamptz), public.racine_categorie(uuid),
  public.tableau_bord(uuid, timestamptz, timestamptz), public.rapport(text, uuid, timestamptz, timestamptz),
  public.journaliser_connexion(text, text) from public, anon;
grant execute on function public.tableau_bord(uuid, timestamptz, timestamptz), public.rapport(text, uuid, timestamptz, timestamptz),
  public.journaliser_connexion(text, text) to authenticated;
