-- =====================================================================
-- 00036 Pertes, casses, produits retirés ; mouvements détaillés
-- =====================================================================
-- 1. Toute l'équipe d'un lieu déclare une perte : nature (endommagé, cassé,
--    périmé, perdu, volé, test ou démonstration, offert, retiré de la vente),
--    quantité, lot éventuel, motif, observation, photo. Le stock ne baisse
--    qu'à la validation, par la gérante, le gestionnaire de stock ou la
--    direction (droit « pertes_valider »).
-- 2. Les sorties portent leur vraie cause : perte, offert, démonstration ;
--    les retours clients entrent comme « retour client ».
-- 3. historique_produit : tous les mouvements d'un produit dans les lieux
--    visibles, avec le stock après chaque mouvement.
-- 4. Rapport des pertes par produit, catégorie, lieu, nature et période.

-- ---------------------------------------------------------------------
-- 1. Types de mouvement : cohérence des signes
-- ---------------------------------------------------------------------
alter table public.mouvements_stock drop constraint signe_coherent;
alter table public.mouvements_stock add constraint signe_coherent check (
     (type in ('reception', 'annulation_vente', 'transfert_entree', 'retour_client') and quantite > 0)
  or (type in ('vente', 'transfert_sortie', 'perte', 'offert', 'demonstration') and quantite < 0)
  or  type = 'inventaire');

-- ---------------------------------------------------------------------
-- 2. Déclarations de perte
-- ---------------------------------------------------------------------
create table public.pertes (
  id            uuid primary key default gen_random_uuid(),
  numero        bigint generated always as identity unique,
  boutique_id   uuid not null references public.boutiques(id),
  produit_id    uuid not null references public.produits(id),
  lot_id        uuid references public.lots(id),
  nature        text not null check (nature in ('endommage', 'casse', 'perime', 'perdu', 'vole', 'demonstration', 'offert', 'retire')),
  quantite      int not null check (quantite between 1 and 100000),
  motif         text not null check (length(trim(motif)) between 3 and 200),
  observation   text check (length(observation) <= 500),
  photo         text check (length(photo) <= 300),
  statut        text not null default 'en_attente' check (statut in ('en_attente', 'validee', 'refusee')),
  declare_par   uuid not null references public.profils(id),
  declare_le    timestamptz not null default now(),
  decide_par    uuid references public.profils(id),
  decide_le     timestamptz,
  motif_refus   text check (length(motif_refus) <= 200),
  valeur        bigint,              -- quantité × prix d'achat, figée à la validation
  mouvement_id  bigint
);
create index on public.pertes (boutique_id, declare_le desc);
create index on public.pertes (statut) where statut = 'en_attente';
alter table public.pertes enable row level security;
create policy pertes_lecture on public.pertes for select to authenticated using (public.peut_voir_boutique(boutique_id));
grant select on public.pertes to authenticated;
create trigger audit after insert or update on public.pertes for each row execute function public.journaliser();

-- Photos justificatives : compartiment privé, dossier « <lieu>/<fichier> ».
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pertes', 'pertes', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy pertes_photos_lecture on storage.objects for select to authenticated
  using (bucket_id = 'pertes' and public.peut_voir_boutique(((storage.foldername(name))[1])::uuid));
create policy pertes_photos_ajout on storage.objects for insert to authenticated
  with check (bucket_id = 'pertes' and public.travaille_dans(((storage.foldername(name))[1])::uuid));

-- Droit de valider les pertes, retirable compte par compte.
alter table public.droits_retires drop constraint droits_retires_droit_check;
alter table public.droits_retires add constraint droits_retires_droit_check check (droit in (
  'ajout_produits', 'modification_prix', 'entrees_stock', 'remises', 'annulations', 'retours', 'inventaires', 'benefices',
  'depenses', 'cloture_caisse', 'rapports', 'exports', 'consultation_stock',
  'transfert_creer', 'transfert_valider', 'transfert_preparer', 'transfert_expedier', 'transfert_recevoir',
  'transfert_ecarts', 'transfert_annuler', 'transfert_consulter', 'pertes_valider'));

create function public.libelle_nature_perte(p_nature text) returns text
language sql immutable set search_path = '' as $$
  select case p_nature when 'endommage' then 'Endommagé' when 'casse' then 'Cassé' when 'perime' then 'Périmé' when 'perdu' then 'Perdu'
    when 'vole' then 'Volé' when 'demonstration' then 'Test ou démonstration' when 'offert' then 'Offert' when 'retire' then 'Retiré de la vente' else p_nature end
$$;

-- Validation (ou refus) : c'est ici que le stock baisse, avec la vraie cause.
create function public.decider_perte(p_perte uuid, p_valider boolean, p_motif text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare pe public.pertes; v_stock int; v_type public.type_mouvement; v_mvt bigint; lo public.lots;
begin
  select * into pe from public.pertes where id = p_perte for update;
  if pe.id is null or not public.peut_gerer_stock(pe.boutique_id) then
    raise exception 'Seuls la gérante, le gestionnaire de stock et la direction valident une perte' using errcode = '42501';
  end if;
  perform public.exiger_droit('pertes_valider');
  if pe.statut <> 'en_attente' then raise exception 'Cette déclaration est déjà traitée'; end if;
  if not p_valider then
    if coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Motif du refus obligatoire'; end if;
    update public.pertes set statut = 'refusee', decide_par = (select auth.uid()), decide_le = now(), motif_refus = left(trim(p_motif), 200) where id = p_perte;
    return;
  end if;
  select quantite into v_stock from public.stocks where boutique_id = pe.boutique_id and produit_id = pe.produit_id for update;
  if coalesce(v_stock, 0) < pe.quantite then raise exception 'Stock insuffisant pour cette perte (% en stock)', coalesce(v_stock, 0); end if;
  if pe.lot_id is not null then
    select * into lo from public.lots where id = pe.lot_id;
    if lo.id is null or lo.boutique_id <> pe.boutique_id or lo.produit_id <> pe.produit_id then raise exception 'Lot invalide pour ce produit'; end if;
    if lo.quantite_restante < pe.quantite then raise exception 'Il ne reste que % dans ce lot', lo.quantite_restante; end if;
  end if;
  v_type := case pe.nature when 'offert' then 'offert' when 'demonstration' then 'demonstration' else 'perte' end::public.type_mouvement;
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id, numero_lot, peremption)
  values (pe.boutique_id, pe.produit_id, v_type, -pe.quantite, coalesce(pe.lot_id, pe.id),
          left(public.libelle_nature_perte(pe.nature) || ' : ' || pe.motif, 200), (select auth.uid()), lo.numero_lot, lo.peremption)
  returning id into v_mvt;
  update public.pertes set statut = 'validee', decide_par = (select auth.uid()), decide_le = now(), mouvement_id = v_mvt,
         valeur = pe.quantite::bigint * coalesce((select prix_achat from public.produits where id = pe.produit_id), 0)
   where id = p_perte;
end $$;

-- p : { boutique, produit, quantite, nature, motif, observation?, lot?, photo?, valider? }
create function public.declarer_perte_detaillee(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_boutique uuid; v_photo text;
begin
  v_boutique := (p->>'boutique')::uuid;
  if v_boutique is null or not public.travaille_dans(v_boutique) then
    raise exception 'Vous ne pouvez déclarer une perte que dans un de vos lieux' using errcode = '42501';
  end if;
  if not exists (select 1 from public.produits where id = (p->>'produit')::uuid and actif) then raise exception 'Produit inconnu'; end if;
  v_photo := nullif(p->>'photo', '');
  if v_photo is not null and v_photo not like v_boutique::text || '/%' then raise exception 'Chemin de photo invalide'; end if;
  insert into public.pertes (boutique_id, produit_id, lot_id, nature, quantite, motif, observation, photo, declare_par)
  values (v_boutique, (p->>'produit')::uuid, nullif(p->>'lot', '')::uuid, p->>'nature', (p->>'quantite')::int,
          trim(p->>'motif'), nullif(left(trim(p->>'observation'), 500), ''), v_photo, (select auth.uid()))
  returning id into v_id;
  -- Une responsable peut valider dans la foulée ; sinon les responsables sont prévenus.
  if coalesce((p->>'valider')::boolean, false) and public.peut_gerer_stock(v_boutique) and public.a_le_droit('pertes_valider') then
    perform public.decider_perte(v_id, true, null);
  else
    perform public.notifier(public.responsables_boutique(v_boutique), 'stock', 'important', 'Perte à valider',
      (select nom from public.boutiques where id = v_boutique) || ' : ' || (p->>'quantite') || ' × ' ||
      (select nom || coalesce(' ' || variante, '') from public.produits where id = (p->>'produit')::uuid) || ' (' || public.libelle_nature_perte(p->>'nature') || ')',
      '/boutique/' || v_boutique || '/stock', 'perte:' || v_id);
  end if;
  return v_id;
end $$;

-- Les anciennes entrées passent par le registre des pertes (validées aussitôt).
create or replace function public.declarer_perte(p_boutique uuid, p_produit uuid, p_quantite int, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.peut_gerer_stock(p_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock déclarent une perte' using errcode = '42501';
  end if;
  if p_quantite <= 0 or coalesce(trim(p_motif), '') = '' then raise exception 'Quantité et motif obligatoires'; end if;
  perform public.declarer_perte_detaillee(jsonb_build_object('boutique', p_boutique, 'produit', p_produit, 'quantite', p_quantite,
    'nature', 'retire', 'motif', case when length(trim(p_motif)) < 3 then 'Retrait : ' || trim(p_motif) else trim(p_motif) end, 'valider', true));
end $$;

create or replace function public.retirer_lot(p_lot uuid, p_motif text, p_quantite int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare lo public.lots; v_qte int;
begin
  select * into lo from public.lots where id = p_lot;
  if lo.id is null or not public.peut_gerer_stock(lo.boutique_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock retirent un lot' using errcode = '42501';
  end if;
  if coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Motif obligatoire'; end if;
  v_qte := coalesce(p_quantite, lo.quantite_restante);
  if v_qte <= 0 or v_qte > lo.quantite_restante then raise exception 'Quantité à retirer invalide (il reste % dans ce lot)', lo.quantite_restante; end if;
  perform public.declarer_perte_detaillee(jsonb_build_object('boutique', lo.boutique_id, 'produit', lo.produit_id, 'quantite', v_qte, 'lot', lo.id,
    'nature', case when lo.peremption < current_date then 'perime' else 'retire' end, 'motif', 'Retrait du lot : ' || trim(p_motif), 'valider', true));
end $$;

-- ---------------------------------------------------------------------
-- 3. Historique complet d'un produit
-- ---------------------------------------------------------------------
create function public.historique_produit(p_produit uuid, p_lieu uuid default null, p_debut timestamptz default null, p_fin timestamptz default null)
returns table (id bigint, cree_le timestamptz, lieu_id uuid, lieu text, type text, quantite int, stock_apres int, motif text, auteur text, numero_lot text)
language sql stable security definer set search_path = '' as $$
  select x.id, x.cree_le, x.boutique_id, b.nom, x.type::text, x.quantite, x.stock_apres::int, x.motif, pr.nom_complet, x.numero_lot
    from (select m.*, sum(m.quantite) over (partition by m.boutique_id order by m.id) as stock_apres
            from public.mouvements_stock m where m.produit_id = p_produit) x
    join public.boutiques b on b.id = x.boutique_id
    left join public.profils pr on pr.id = x.auteur_id
   where public.peut_voir_boutique(x.boutique_id) and public.a_le_droit('consultation_stock')
     and (p_lieu is null or x.boutique_id = p_lieu)
     and (p_debut is null or x.cree_le >= p_debut) and (p_fin is null or x.cree_le < p_fin)
   order by x.id desc
   limit 1000
$$;

-- ---------------------------------------------------------------------
-- 4. Rapport des pertes (ajouté aux rapports)
-- ---------------------------------------------------------------------
create or replace function public.rapport(p_type text, p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not public.a_le_droit('rapports') then raise exception 'Le droit de consulter les rapports vous a été retiré' using errcode = '42501'; end if;
  if p_type in ('transferts', 'pertes') then
    if p_debut is null or p_fin is null or p_fin <= p_debut or p_fin - p_debut > interval '400 days' then raise exception 'Période invalide (400 jours au plus)'; end if;
    if p_boutique is null then
      if not exists (select 1 from public.profils where id = (select auth.uid()) and actif and role in ('super_admin','responsable_enseigne')) then
        raise exception 'Les rapports du groupe sont réservés à la direction' using errcode = '42501';
      end if;
    elsif not (public.peut_gerer_stock(p_boutique) or public.peut_voir_finances(p_boutique)) then
      raise exception 'Ce rapport est réservé aux responsables du lieu' using errcode = '42501';
    end if;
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

revoke execute on function public.libelle_nature_perte(text), public.decider_perte(uuid, boolean, text), public.declarer_perte_detaillee(jsonb),
  public.historique_produit(uuid, uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.libelle_nature_perte(text), public.decider_perte(uuid, boolean, text), public.declarer_perte_detaillee(jsonb),
  public.historique_produit(uuid, uuid, timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Retours clients : type « retour client », lots d'origine, abîmés au registre
-- ---------------------------------------------------------------------
create or replace function public.suivre_lots() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_reste int; v_pris int; v_lot uuid; src record; l record;
begin
  if new.quantite > 0 then
    if new.type = 'reception' then
      if new.numero_lot is not null or new.peremption is not null then
        insert into public.lots (boutique_id, produit_id, numero_lot, peremption, quantite_initiale, quantite_restante, cout_unitaire, origine, recu_le)
        values (new.boutique_id, new.produit_id, new.numero_lot, new.peremption, new.quantite, new.quantite, new.cout_unitaire, new.reference, new.cree_le)
        returning id into v_lot;
        insert into public.mouvements_lot values (new.id, v_lot, new.quantite);
      end if;
    elsif new.type in ('annulation_vente', 'retour_client') then
      -- Les unités reviennent dans les lots d'où la vente les avait prises.
      v_reste := new.quantite;
      for src in select ml.lot_id, -ml.quantite as q
                   from public.mouvements_lot ml join public.mouvements_stock m on m.id = ml.mouvement_id
                  where m.reference = new.reference and m.produit_id = new.produit_id and m.boutique_id = new.boutique_id
                    and m.type = 'vente' and ml.quantite < 0 loop
        exit when v_reste <= 0;
        v_pris := least(v_reste, src.q);
        update public.lots set quantite_restante = quantite_restante + v_pris where id = src.lot_id;
        insert into public.mouvements_lot values (new.id, src.lot_id, v_pris);
        v_reste := v_reste - v_pris;
      end loop;
    elsif new.type = 'transfert_entree' then
      -- Les lots suivent la marchandise d'une boutique à l'autre.
      v_reste := new.quantite;
      for src in select lo.numero_lot, lo.peremption, lo.cout_unitaire, -ml.quantite as q
                   from public.mouvements_lot ml
                   join public.mouvements_stock m on m.id = ml.mouvement_id
                   join public.lots lo on lo.id = ml.lot_id
                  where m.reference = new.reference and m.produit_id = new.produit_id and m.type = 'transfert_sortie' and ml.quantite < 0
                  order by lo.peremption nulls last loop
        exit when v_reste <= 0;
        v_pris := least(v_reste, src.q);
        insert into public.lots (boutique_id, produit_id, numero_lot, peremption, quantite_initiale, quantite_restante, cout_unitaire, origine, recu_le)
        values (new.boutique_id, new.produit_id, src.numero_lot, src.peremption, v_pris, v_pris, src.cout_unitaire, new.reference, new.cree_le)
        returning id into v_lot;
        insert into public.mouvements_lot values (new.id, v_lot, v_pris);
        v_reste := v_reste - v_pris;
      end loop;
    elsif new.type = 'inventaire' and new.reference is not null then
      -- Correction de réception en hausse : le lot de cette réception s'allonge.
      select id into v_lot from public.lots
       where origine = new.reference and produit_id = new.produit_id and boutique_id = new.boutique_id
       order by recu_le limit 1;
      if v_lot is not null then
        update public.lots set quantite_restante = quantite_restante + new.quantite, quantite_initiale = quantite_initiale + new.quantite where id = v_lot;
        insert into public.mouvements_lot values (new.id, v_lot, new.quantite);
      end if;
    end if;
  else
    -- Sortie : d'abord le lot visé (retrait d'un lot, correction d'une réception),
    -- puis la péremption la plus proche. Une vente ou un transfert ne prend un lot
    -- périmé qu'en dernier recours ; une perte, elle, commence par les périmés.
    v_reste := -new.quantite;
    for l in select id, quantite_restante from public.lots
              where boutique_id = new.boutique_id and produit_id = new.produit_id and quantite_restante > 0
              order by coalesce(id = new.reference or origine = new.reference, false) desc,
                       case when new.type in ('vente', 'transfert_sortie') and peremption < current_date then 1 else 0 end,
                       peremption nulls last, recu_le
              for update loop
      exit when v_reste <= 0;
      v_pris := least(v_reste, l.quantite_restante);
      update public.lots set quantite_restante = quantite_restante - v_pris where id = l.id;
      insert into public.mouvements_lot values (new.id, l.id, -v_pris);
      v_reste := v_reste - v_pris;
    end loop;
  end if;
  return new;
end $$;

create or replace function public.enregistrer_retour(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.ventes; l jsonb; v_id uuid; v_pid uuid; v_qte int; v_vendu int; v_deja int; lv public.lignes_vente;
  v_base numeric; v_facteur numeric; v_mt int; v_total int := 0; v_mode text; v_ref text; v_session uuid; v_dispo int;
  v_deja_rendu int; v_pts int;
begin
  select * into v from public.ventes where id = (p->>'vente')::uuid for update;
  if v.id is null or not public.peut_gerer_boutique(v.boutique_id) then
    raise exception 'Seules la gérante et la direction enregistrent un retour' using errcode = '42501';
  end if;
  if v.statut <> 'validee' then raise exception 'Cette vente est annulée'; end if;
  if coalesce(length(trim(p->>'motif')), 0) < 3 then raise exception 'Motif du retour obligatoire'; end if;
  v_mode := p->>'mode';
  if v_mode not in ('especes', 'tmoney', 'flooz', 'carte', 'credit', 'avoir') then raise exception 'Mode de remboursement invalide'; end if;
  v_ref := nullif(left(trim(p->>'reference'), 40), '');
  if v_mode in ('tmoney', 'flooz', 'carte') and coalesce(length(v_ref), 0) < 4 then raise exception 'Saisissez la référence du remboursement'; end if;
  if jsonb_typeof(p->'lignes') <> 'array' or jsonb_array_length(p->'lignes') = 0 then raise exception 'Aucun article retourné'; end if;

  -- Prix réellement payé : remises d'article, puis remise du panier et points répartis.
  select v.sous_total - coalesce(sum(x.remise), 0) into v_base from public.lignes_vente x where x.vente_id = v.id;
  v_facteur := case when v_base > 0 then v.total / v_base else 0 end;

  insert into public.retours (vente_id, boutique_id, client_id, motif, montant, mode, reference, auteur_id)
  values (v.id, v.boutique_id, v.client_id, left(trim(p->>'motif'), 200), 0, v_mode, v_ref, (select auth.uid()))
  returning id into v_id;

  for l in select * from jsonb_array_elements(p->'lignes') loop
    v_pid := (l->>'produit_id')::uuid; v_qte := (l->>'quantite')::int;
    select * into lv from public.lignes_vente where vente_id = v.id and produit_id = v_pid;
    if lv.vente_id is null then raise exception 'Ce produit ne fait pas partie de la vente'; end if;
    if v_qte is null or v_qte <= 0 then raise exception 'Quantité retournée invalide'; end if;
    select coalesce(sum(lr.quantite), 0) into v_deja from public.lignes_retour lr join public.retours r on r.id = lr.retour_id
     where r.vente_id = v.id and lr.produit_id = v_pid;
    v_vendu := lv.quantite;
    if v_qte > v_vendu - v_deja then raise exception 'Il ne reste que % article(s) retournable(s) pour ce produit', v_vendu - v_deja; end if;
    v_mt := round(((lv.prix_unitaire * lv.quantite - lv.remise)::numeric / lv.quantite) * v_qte * v_facteur);
    insert into public.lignes_retour (retour_id, produit_id, quantite, montant, revendable)
    values (v_id, v_pid, v_qte, v_mt, coalesce((l->>'revendable')::boolean, true));
    -- Revendable : retour en stock (dans ses lots d'origine). Abîmé : exclu du stock vendable.
    if coalesce((l->>'revendable')::boolean, true) then
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (v.boutique_id, v_pid, 'retour_client', v_qte, v.id, left('Retour client : ' || trim(p->>'motif'), 200), (select auth.uid()));
    end if;
    if not coalesce((l->>'revendable')::boolean, true) then
      insert into public.pertes (boutique_id, produit_id, nature, quantite, motif, statut, declare_par, decide_par, decide_le, valeur)
      values (v.boutique_id, v_pid, 'endommage', v_qte, left('Retour client abîmé : ' || trim(p->>'motif'), 200), 'validee',
              (select auth.uid()), (select auth.uid()), now(), v_qte::bigint * coalesce((select prix_achat from public.produits where id = v_pid), 0));
    end if;
    v_total := v_total + v_mt;
  end loop;

  select coalesce(sum(montant), 0) into v_deja_rendu from public.retours where vente_id = v.id and id <> v_id;
  if v_deja_rendu + v_total > v.total then v_total := greatest(v.total - v_deja_rendu, 0); end if;

  if v_mode = 'credit' then
    if v.client_id is null or v.montant_credit = 0 then raise exception 'Cette vente n''a pas été payée à crédit'; end if;
    if v_total > public.solde_credit(v.client_id) then raise exception 'Le client doit moins que le montant du retour : remboursez autrement'; end if;
    if v_total > 0 then
      insert into public.mouvements_credit (client_id, boutique_id, nature, montant, vente_id, mode, auteur_id)
      values (v.client_id, v.boutique_id, 'annulation', v_total, v.id, 'retour', (select auth.uid()));
    end if;
  elsif v_mode = 'especes' and v_total > 0 then
    perform pg_advisory_xact_lock(hashtext('cloture:' || v.boutique_id::text));
    select id into v_session from public.sessions_caisse where boutique_id = v.boutique_id and statut = 'ouverte';
    if v_session is not null then
      v_dispo := (public.etat_caisse(v.boutique_id)->>'especes_attendues')::int;
      if v_total > v_dispo then raise exception 'Il n''y a que % FCFA en espèces dans la caisse', v_dispo; end if;
      insert into public.mouvements_caisse (session_id, boutique_id, type, montant, motif, auteur_id)
      values (v_session, v.boutique_id, 'retrait', v_total, left('Remboursement du retour du ticket ' || v.numero, 200), (select auth.uid()));
    end if;
  end if;

  update public.retours set montant = v_total, avoir_restant = case when v_mode = 'avoir' then v_total else 0 end where id = v_id;

  -- Points gagnés sur la part rendue : retirés (sans passer sous zéro).
  if v.client_id is not null then
    v_pts := least((v_total / 1000) * public.regle_fidelite('fidelite_points_par_1000'), greatest(public.solde_points(v.client_id), 0));
    if v_pts > 0 then
      insert into public.mouvements_points (client_id, points, vente_id, motif, auteur_id) values (v.client_id, -v_pts, v.id, 'Retour d''articles', (select auth.uid()));
    end if;
  end if;
  return jsonb_build_object('id', v_id, 'numero', (select numero from public.retours where id = v_id), 'montant', v_total);
end $$;

-- ---------------------------------------------------------------------
-- 6. Sauvegarde : les déclarations de perte en font partie
-- ---------------------------------------------------------------------
create or replace function public.contenu_sauvegarde() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'enseignes',          coalesce((select jsonb_agg(to_jsonb(t)) from public.enseignes t), '[]'),
    'boutiques',          coalesce((select jsonb_agg(to_jsonb(t)) from public.boutiques t), '[]'),
    'parametres',         coalesce((select jsonb_agg(to_jsonb(t)) from public.parametres t), '[]'),
    'fournisseurs',       coalesce((select jsonb_agg(to_jsonb(t)) from public.fournisseurs t), '[]'),
    'categories',         coalesce((select jsonb_agg(to_jsonb(t) order by t.parent_id nulls first) from public.categories t), '[]'),
    'produits',           coalesce((select jsonb_agg(to_jsonb(t)) from public.produits t), '[]'),
    'produits_boutique',  coalesce((select jsonb_agg(to_jsonb(t)) from public.produits_boutique t), '[]'),
    'affectations',       coalesce((select jsonb_agg(to_jsonb(t)) from public.affectations t), '[]'),
    'clients',            coalesce((select jsonb_agg(to_jsonb(t)) from public.clients t), '[]'),
    'retours',            coalesce((select jsonb_agg(to_jsonb(t)) from public.retours t), '[]'),
    'lignes_retour',      coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_retour t), '[]'),
    'mouvements_credit',  coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_credit t), '[]'),
    'mouvements_points',  coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_points t), '[]'),
    'stocks',             coalesce((select jsonb_agg(to_jsonb(t)) from public.stocks t), '[]'),
    'ventes',             coalesce((select jsonb_agg(to_jsonb(t)) from public.ventes t), '[]'),
    'lignes_vente',       coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_vente t), '[]'),
    'clotures_caisse',    coalesce((select jsonb_agg(to_jsonb(t)) from public.clotures_caisse t), '[]'),
    'sessions_caisse',    coalesce((select jsonb_agg(to_jsonb(t)) from public.sessions_caisse t), '[]'),
    'mouvements_caisse',  coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_caisse t), '[]'),
    'transferts',         coalesce((select jsonb_agg(to_jsonb(t)) from public.transferts t), '[]'),
    'lignes_transfert',   coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_transfert t), '[]'),
    'receptions',         coalesce((select jsonb_agg(to_jsonb(t)) from public.receptions t), '[]'),
    'inventaires',        coalesce((select jsonb_agg(to_jsonb(t)) from public.inventaires t), '[]'),
    'lignes_inventaire',  coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_inventaire t), '[]'),
    'mouvements_stock',   coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_stock t), '[]'),
    'pertes',             coalesce((select jsonb_agg(to_jsonb(t)) from public.pertes t), '[]'))
$$;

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
  b := public.restaurer_sauvegarde_brut(p_doc);
  insert into public.pertes overriding system value
    select * from jsonb_populate_recordset(null::public.pertes, coalesce(p_doc->'tables'->'pertes', '[]')) on conflict do nothing;
  get diagnostics n = row_count;
  perform setval(pg_get_serial_sequence('public.pertes', 'numero'), greatest((select max(numero) from public.pertes), 1));
  return b || jsonb_build_object('pertes', n);
end $$;
