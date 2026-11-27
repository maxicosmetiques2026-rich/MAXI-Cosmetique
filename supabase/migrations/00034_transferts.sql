-- =====================================================================
-- 00034 Transferts complets
-- =====================================================================
-- Circuit : brouillon → demande → validation → préparation → expédition
-- (stock en transit) → réception, éventuellement partielle → écarts
-- réglés par un responsable → reçu. Les étapes de validation et de
-- préparation sont facultatives : une demande peut partir directement.
-- Chaque étape est datée, signée et gardée dans etapes_transfert ; chaque
-- mouvement de stock reste rattaché au transfert ; rien ne se supprime.
-- Droits par étape (retirables compte par compte) et routes autorisées
-- entre lieux (fixées par la direction).

-- ---------------------------------------------------------------------
-- 1. Données
-- ---------------------------------------------------------------------
alter table public.transferts
  add column motif                  text check (length(motif) <= 120),
  add column valide_par             uuid references public.profils(id),
  add column valide_le              timestamptz,
  add column commentaire_validation text check (length(commentaire_validation) <= 300),
  add column prepare_par            uuid references public.profils(id),
  add column prepare_le             timestamptz,
  add column observation_preparation text check (length(observation_preparation) <= 300),
  add column expedie_par            uuid references public.profils(id),
  add column expedie_le             timestamptz,
  add column transporteur           text check (length(transporteur) <= 120),
  add column observation_expedition text check (length(observation_expedition) <= 300),
  add column observation_reception  text check (length(observation_reception) <= 300),
  add column clos_par               uuid references public.profils(id),
  add column clos_le                timestamptz;

alter table public.lignes_transfert
  add column quantite_validee     int check (quantite_validee >= 0),
  add column quantite_preparee    int check (quantite_preparee >= 0),
  add column quantite_endommagee  int not null default 0 check (quantite_endommagee >= 0),
  add column quantite_regularisee int not null default 0 check (quantite_regularisee >= 0),
  add column decision             text check (decision in ('perte', 'retour_source', 'accepter_surplus', 'annuler_surplus')),
  add column motif_ecart          text check (length(motif_ecart) <= 200);

create index if not exists transferts_statut on public.transferts (statut, expedie_le);

-- Journal des étapes : qui, quand, quoi, avec quelles quantités.
create table public.etapes_transfert (
  id            bigint generated always as identity primary key,
  transfert_id  uuid not null references public.transferts(id),
  etape         text not null,
  par           uuid references public.profils(id),
  le            timestamptz not null default now(),
  observation   text check (length(observation) <= 300),
  details       jsonb
);
create index on public.etapes_transfert (transfert_id, id);
create trigger inalterable before update or delete on public.etapes_transfert for each row execute function public.interdire_modification();
alter table public.etapes_transfert enable row level security;
create policy etapes_lecture on public.etapes_transfert for select to authenticated
  using (exists (select 1 from public.transferts t where t.id = transfert_id));
grant select on public.etapes_transfert to authenticated;

create function public.noter_etape(p_transfert uuid, p_etape text, p_observation text default null, p_details jsonb default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.etapes_transfert (transfert_id, etape, par, observation, details)
  values (p_transfert, p_etape, (select auth.uid()), nullif(left(trim(p_observation), 300), ''), p_details)
$$;

-- Routes autorisées : si la direction en a fixé pour un lieu de départ,
-- seuls ces lieux d'arrivée sont possibles ; sinon tout est permis.
create table public.routes_transfert (
  source_id       uuid not null references public.boutiques(id),
  destination_id  uuid not null references public.boutiques(id),
  primary key (source_id, destination_id),
  check (source_id <> destination_id)
);
alter table public.routes_transfert enable row level security;
create policy routes_lecture on public.routes_transfert for select to authenticated using (public.est_actif());
grant select on public.routes_transfert to authenticated;
create trigger audit after insert or delete on public.routes_transfert for each row execute function public.journaliser();

create function public.route_autorisee(p_source uuid, p_destination uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.routes_transfert where source_id = p_source)
      or exists (select 1 from public.routes_transfert where source_id = p_source and destination_id = p_destination)
$$;

create function public.definir_routes(p_source uuid, p_destinations uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then raise exception 'Seule la Directrice fixe les transferts autorisés' using errcode = '42501'; end if;
  delete from public.routes_transfert where source_id = p_source and destination_id <> all (coalesce(p_destinations, '{}'));
  insert into public.routes_transfert (source_id, destination_id)
  select p_source, d from unnest(coalesce(p_destinations, '{}')) d where d <> p_source on conflict do nothing;
end $$;

-- Droits des transferts, retirables compte par compte.
alter table public.droits_retires drop constraint droits_retires_droit_check;
alter table public.droits_retires add constraint droits_retires_droit_check check (droit in (
  'ajout_produits', 'modification_prix', 'entrees_stock', 'remises', 'annulations', 'retours', 'inventaires', 'benefices',
  'depenses', 'cloture_caisse', 'rapports', 'exports', 'consultation_stock',
  'transfert_creer', 'transfert_valider', 'transfert_preparer', 'transfert_expedier', 'transfert_recevoir',
  'transfert_ecarts', 'transfert_annuler', 'transfert_consulter'));
create policy transferts_droit on public.transferts as restrictive for select to authenticated using (public.a_le_droit('transfert_consulter'));

create function public.exiger_droit(p_droit text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.a_le_droit(p_droit) then
    raise exception 'Ce droit vous a été retiré (%) : voyez la Directrice', replace(p_droit, '_', ' ') using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Création, brouillon, soumission
-- ---------------------------------------------------------------------
-- p : { id?, source, destination, lignes: [{produit_id, quantite}], motif?, commentaire?, brouillon? }
create function public.creer_transfert(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_src uuid; v_dst uuid; l jsonb; t public.transferts; v_brouillon boolean;
begin
  perform public.exiger_droit('transfert_creer');
  v_src := (p->>'source')::uuid; v_dst := (p->>'destination')::uuid;
  v_brouillon := coalesce((p->>'brouillon')::boolean, false);
  if v_src is null or v_dst is null or v_src = v_dst then raise exception 'Choisissez deux lieux différents'; end if;
  if not (public.peut_agir(v_src) or public.peut_agir(v_dst)) then
    raise exception 'Vous ne pouvez créer un transfert que depuis ou vers un de vos lieux' using errcode = '42501';
  end if;
  if not exists (select 1 from public.boutiques where id = v_dst and actif and supprimee_le is null)
     or not exists (select 1 from public.boutiques where id = v_src and supprimee_le is null) then
    raise exception 'Lieu de départ ou d''arrivée indisponible';
  end if;
  if not public.route_autorisee(v_src, v_dst) then
    raise exception 'Ce transfert n''est pas autorisé entre ces deux lieux' using errcode = '42501';
  end if;
  if jsonb_typeof(p->'lignes') <> 'array' or jsonb_array_length(p->'lignes') = 0 or jsonb_array_length(p->'lignes') > 300 then
    raise exception 'Ajoutez au moins un produit';
  end if;
  if (select count(distinct x->>'produit_id') from jsonb_array_elements(p->'lignes') x) <> jsonb_array_length(p->'lignes') then
    raise exception 'Un même produit apparaît deux fois : regroupez les quantités';
  end if;

  v_id := nullif(p->>'id', '')::uuid;
  if v_id is not null then
    select * into t from public.transferts where id = v_id for update;
    if t.id is null or t.statut <> 'brouillon' or t.demande_par <> (select auth.uid()) then
      raise exception 'Seul l''auteur modifie son brouillon' using errcode = '42501';
    end if;
    delete from public.lignes_transfert where transfert_id = v_id;
    update public.transferts set source_id = v_src, destination_id = v_dst, motif = nullif(left(trim(p->>'motif'), 120), ''),
           note = nullif(left(trim(p->>'commentaire'), 300), ''), statut = case when v_brouillon then 'brouillon' else 'demande' end,
           demande_le = now()
     where id = v_id;
  else
    insert into public.transferts (source_id, destination_id, statut, motif, note, demande_par)
    values (v_src, v_dst, case when v_brouillon then 'brouillon' else 'demande' end::public.statut_transfert,
            nullif(left(trim(p->>'motif'), 120), ''), nullif(left(trim(p->>'commentaire'), 300), ''), (select auth.uid()))
    returning id into v_id;
  end if;
  for l in select * from jsonb_array_elements(p->'lignes') loop
    if not exists (select 1 from public.produits where id = (l->>'produit_id')::uuid and actif) then raise exception 'Produit inconnu'; end if;
    if coalesce((l->>'quantite')::int, 0) <= 0 then raise exception 'Quantité invalide'; end if;
    insert into public.lignes_transfert (transfert_id, produit_id, quantite_demandee)
    values (v_id, (l->>'produit_id')::uuid, (l->>'quantite')::int);
  end loop;
  perform public.noter_etape(v_id, case when v_brouillon then 'brouillon' else 'demande' end, p->>'commentaire');
  return v_id;
end $$;

-- Ancienne entrée : la boutique qui demande (inchangé pour les écrans existants).
create or replace function public.demander_transfert(p_source uuid, p_destination uuid, p_lignes jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not public.peut_agir(p_destination) then
    raise exception 'Vous ne pouvez demander que pour votre boutique' using errcode = '42501';
  end if;
  return public.creer_transfert(jsonb_build_object('source', p_source, 'destination', p_destination, 'lignes', p_lignes, 'commentaire', p_note));
end $$;

create function public.soumettre_transfert(p_transfert uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or t.demande_par <> (select auth.uid()) then raise exception 'Seul l''auteur soumet son brouillon' using errcode = '42501'; end if;
  if t.statut <> 'brouillon' then raise exception 'Ce transfert n''est plus un brouillon'; end if;
  update public.transferts set statut = 'demande', demande_le = now() where id = p_transfert;
  perform public.noter_etape(p_transfert, 'demande');
end $$;

-- ---------------------------------------------------------------------
-- 3. Validation et refus (responsable du lieu de départ ou direction)
-- ---------------------------------------------------------------------
create function public.valider_transfert(p_transfert uuid, p_lignes jsonb default null, p_commentaire text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int; v_stock int; v_modif boolean := false; v_total int := 0;
begin
  perform public.exiger_droit('transfert_valider');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_boutique(t.source_id) then
    raise exception 'Seuls la gérante du lieu de départ et la direction valident une demande' using errcode = '42501';
  end if;
  if t.statut <> 'demande' then raise exception 'Seule une demande en attente se valide'; end if;
  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    v_qte := null;
    if p_lignes is not null then
      select (e->>'quantite')::int into v_qte from jsonb_array_elements(p_lignes) e where (e->>'produit_id')::uuid = lt.produit_id;
    end if;
    v_qte := coalesce(v_qte, lt.quantite_demandee);
    if v_qte < 0 then raise exception 'Quantité validée invalide'; end if;
    select quantite into v_stock from public.stocks where boutique_id = t.source_id and produit_id = lt.produit_id;
    if v_qte > coalesce(v_stock, 0) then
      raise exception 'Stock insuffisant au départ pour valider (% en stock)', coalesce(v_stock, 0);
    end if;
    if v_qte <> lt.quantite_demandee then v_modif := true; end if;
    update public.lignes_transfert set quantite_validee = v_qte where transfert_id = p_transfert and produit_id = lt.produit_id;
    v_total := v_total + v_qte;
  end loop;
  if v_total = 0 then raise exception 'Rien à valider : refusez plutôt la demande'; end if;
  if v_modif and coalesce(length(trim(p_commentaire)), 0) < 3 then raise exception 'Les quantités ont changé : expliquez-le dans le commentaire'; end if;
  update public.transferts set statut = 'valide', valide_par = (select auth.uid()), valide_le = now(),
         commentaire_validation = nullif(left(trim(p_commentaire), 300), '') where id = p_transfert;
  perform public.noter_etape(p_transfert, 'validation', p_commentaire, p_lignes);
end $$;

create or replace function public.refuser_transfert(p_transfert uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts;
begin
  perform public.exiger_droit('transfert_valider');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_stock(t.source_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock de la boutique sollicitée peuvent refuser' using errcode = '42501';
  end if;
  if t.statut not in ('demande', 'valide', 'prepare') then raise exception 'Demande déjà traitée'; end if;
  update public.transferts
     set statut = 'refuse', motif_refus = nullif(trim(p_motif), ''), traite_par = (select auth.uid()), traite_le = now()
   where id = p_transfert;
  perform public.noter_etape(p_transfert, 'refus', p_motif);
end $$;

create or replace function public.annuler_transfert(p_transfert uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts;
begin
  perform public.exiger_droit('transfert_annuler');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not (t.demande_par = (select auth.uid()) or public.peut_agir(t.destination_id) and t.statut in ('brouillon', 'demande')
                          or public.peut_gerer_boutique(t.source_id) or public.peut_gerer_boutique(t.destination_id)) then
    raise exception 'Annulation refusée' using errcode = '42501';
  end if;
  if t.statut not in ('brouillon', 'demande', 'valide', 'prepare') then
    raise exception 'Un transfert déjà parti ne s''annule plus : réglez-le à la réception';
  end if;
  update public.transferts set statut = 'annule', traite_par = (select auth.uid()), traite_le = now() where id = p_transfert;
  perform public.noter_etape(p_transfert, 'annulation');
end $$;

-- ---------------------------------------------------------------------
-- 4. Préparation et expédition (lieu de départ)
-- ---------------------------------------------------------------------
create function public.preparer_transfert(p_transfert uuid, p_lignes jsonb, p_observation text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int; v_cible int; v_stock int; v_manques jsonb := '[]';
begin
  perform public.exiger_droit('transfert_preparer');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_stock(t.source_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock du lieu de départ préparent' using errcode = '42501';
  end if;
  if t.statut not in ('demande', 'valide', 'prepare') then raise exception 'Ce transfert ne se prépare plus'; end if;
  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    select (e->>'quantite')::int into v_qte from jsonb_array_elements(p_lignes) e where (e->>'produit_id')::uuid = lt.produit_id;
    v_qte := coalesce(v_qte, 0);
    v_cible := coalesce(lt.quantite_validee, lt.quantite_demandee);
    if v_qte < 0 or v_qte > v_cible then raise exception 'On ne prépare pas plus que la quantité % (% prévue)', case when lt.quantite_validee is null then 'demandée' else 'validée' end, v_cible; end if;
    select quantite into v_stock from public.stocks where boutique_id = t.source_id and produit_id = lt.produit_id;
    if v_qte > coalesce(v_stock, 0) then raise exception 'Stock insuffisant au départ (% en stock)', coalesce(v_stock, 0); end if;
    if v_qte < v_cible then v_manques := v_manques || jsonb_build_object('produit_id', lt.produit_id, 'prevu', v_cible, 'prepare', v_qte); end if;
    update public.lignes_transfert set quantite_preparee = v_qte where transfert_id = p_transfert and produit_id = lt.produit_id;
  end loop;
  update public.transferts set statut = 'prepare', prepare_par = (select auth.uid()), prepare_le = now(),
         observation_preparation = nullif(left(trim(p_observation), 300), '') where id = p_transfert;
  perform public.noter_etape(p_transfert, 'preparation', p_observation, jsonb_build_object('lignes', p_lignes, 'manques', v_manques));
  return jsonb_build_object('manques', v_manques);
end $$;

create function public.expedier_transfert_complet(p_transfert uuid, p_lignes jsonb, p_transporteur text default null, p_observation text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int; v_max int; v_stock int; v_total int := 0;
begin
  perform public.exiger_droit('transfert_expedier');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_stock(t.source_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock de la boutique sollicitée peuvent expédier' using errcode = '42501';
  end if;
  if t.statut not in ('demande', 'valide', 'prepare') then raise exception 'Demande déjà traitée'; end if;
  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    v_qte := null;
    if p_lignes is not null then
      select (e->>'quantite')::int into v_qte from jsonb_array_elements(p_lignes) e where (e->>'produit_id')::uuid = lt.produit_id;
    end if;
    v_max := coalesce(lt.quantite_preparee, lt.quantite_validee, lt.quantite_demandee);
    v_qte := coalesce(v_qte, case when p_lignes is null then v_max else 0 end);
    if v_qte < 0 or v_qte > v_max then raise exception 'Quantité expédiée invalide (% au plus)', v_max; end if;
    if v_qte > 0 then
      select quantite into v_stock from public.stocks where boutique_id = t.source_id and produit_id = lt.produit_id for update;
      if coalesce(v_stock, 0) < v_qte then raise exception 'Stock insuffisant pour expédier (% en stock)', coalesce(v_stock, 0); end if;
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (t.source_id, lt.produit_id, 'transfert_sortie', -v_qte, t.id, 'Transfert n° ' || t.numero, (select auth.uid()));
    end if;
    update public.lignes_transfert set quantite_expediee = v_qte where transfert_id = p_transfert and produit_id = lt.produit_id;
    v_total := v_total + v_qte;
  end loop;
  if v_total = 0 then raise exception 'Rien à expédier : refusez plutôt la demande'; end if;
  update public.transferts set statut = 'expedie', traite_par = (select auth.uid()), traite_le = now(),
         expedie_par = (select auth.uid()), expedie_le = now(),
         transporteur = nullif(left(trim(p_transporteur), 120), ''), observation_expedition = nullif(left(trim(p_observation), 300), '')
   where id = p_transfert;
  perform public.noter_etape(p_transfert, 'expedition', p_observation, jsonb_build_object('transporteur', p_transporteur, 'lignes', p_lignes));
end $$;

create or replace function public.expedier_transfert(p_transfert uuid, p_lignes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.expedier_transfert_complet(p_transfert, p_lignes, null, null);
end $$;

-- Sortie directe d'un magasin : elle aussi entre dans le journal des étapes.
create or replace function public.sortir_magasin(p_magasin uuid, p_destination uuid, p_lignes jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; l jsonb; v_qte int; v_stock int; v_produit uuid;
begin
  perform public.exiger_droit('transfert_expedier');
  if not exists (select 1 from public.boutiques where id = p_magasin and magasin_general) then
    raise exception 'La sortie se fait depuis un magasin' using errcode = '22023';
  end if;
  if not public.peut_gerer_stock(p_magasin) then
    raise exception 'Seuls la direction et les responsables du magasin font une sortie' using errcode = '42501';
  end if;
  if p_destination = p_magasin or not exists (select 1 from public.boutiques where id = p_destination and actif) then
    raise exception 'Boutique de destination invalide' using errcode = '22023';
  end if;
  if not public.route_autorisee(p_magasin, p_destination) then
    raise exception 'Ce transfert n''est pas autorisé entre ces deux lieux' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 or jsonb_array_length(p_lignes) > 200 then
    raise exception 'Aucun produit à sortir';
  end if;
  insert into public.transferts (source_id, destination_id, statut, note, demande_par, traite_par, traite_le, expedie_par, expedie_le, motif)
  values (p_magasin, p_destination, 'expedie', nullif(trim(p_note), ''), (select auth.uid()), (select auth.uid()), now(), (select auth.uid()), now(), 'Sortie de magasin')
  returning id into v_id;
  for l in select * from jsonb_array_elements(p_lignes) loop
    v_produit := (l->>'produit_id')::uuid; v_qte := (l->>'quantite')::int;
    if v_qte is null or v_qte <= 0 then raise exception 'Quantité invalide'; end if;
    select quantite into v_stock from public.stocks where boutique_id = p_magasin and produit_id = v_produit for update;
    if coalesce(v_stock, 0) < v_qte then
      raise exception 'Stock insuffisant au magasin (% en stock)', coalesce(v_stock, 0);
    end if;
    insert into public.lignes_transfert (transfert_id, produit_id, quantite_demandee, quantite_expediee)
    values (v_id, v_produit, v_qte, v_qte);
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
    values (p_magasin, v_produit, 'transfert_sortie', -v_qte, v_id, 'Sortie de magasin', (select auth.uid()));
  end loop;
  perform public.noter_etape(v_id, 'expedition', p_note, jsonb_build_object('sortie_magasin', true));
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 5. Réception (lieu d'arrivée), partielle ou finale
-- ---------------------------------------------------------------------
-- p_lignes : [{produit_id, recue, endommagee}] (quantités de CETTE réception).
create function public.receptionner_transfert(p_transfert uuid, p_lignes jsonb, p_partielle boolean default false, p_observation text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_rec int; v_dom int; v_ecart boolean := false; v_reste int := 0; v_statut text;
begin
  perform public.exiger_droit('transfert_recevoir');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_agir(t.destination_id) then
    raise exception 'Seule la boutique destinataire confirme la réception' using errcode = '42501';
  end if;
  if t.statut not in ('expedie', 'partiel') then raise exception 'Ce transfert n''est pas en route'; end if;
  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    v_rec := 0; v_dom := 0;
    if p_lignes is not null then
      select coalesce((e->>'recue')::int, (e->>'quantite')::int, 0), coalesce((e->>'endommagee')::int, 0) into v_rec, v_dom
        from jsonb_array_elements(p_lignes) e where (e->>'produit_id')::uuid = lt.produit_id;
      v_rec := coalesce(v_rec, 0); v_dom := coalesce(v_dom, 0);
    end if;
    if v_rec < 0 or v_dom < 0 then raise exception 'Quantité reçue invalide'; end if;
    if v_rec > 0 then
      -- Seuls les articles en bon état entrent dans le stock vendable.
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (t.destination_id, lt.produit_id, 'transfert_entree', v_rec, t.id, 'Transfert n° ' || t.numero, (select auth.uid()));
    end if;
    update public.lignes_transfert
       set quantite_recue = coalesce(quantite_recue, 0) + v_rec, quantite_endommagee = quantite_endommagee + v_dom
     where transfert_id = p_transfert and produit_id = lt.produit_id
     returning * into lt;
    v_reste := v_reste + greatest(coalesce(lt.quantite_expediee, 0) - coalesce(lt.quantite_recue, 0) - lt.quantite_endommagee - lt.quantite_regularisee, 0);
    if coalesce(lt.quantite_recue, 0) + lt.quantite_endommagee + lt.quantite_regularisee <> coalesce(lt.quantite_expediee, 0) or lt.quantite_endommagee > 0 then
      v_ecart := true;
    end if;
  end loop;
  v_statut := case when p_partielle and v_reste > 0 then 'partiel' when v_ecart then 'ecart' else 'recu' end;
  update public.transferts
     set statut = v_statut::public.statut_transfert, recu_par = (select auth.uid()), recu_le = now(),
         observation_reception = coalesce(nullif(left(trim(p_observation), 300), ''), observation_reception),
         clos_par = case when v_statut = 'recu' then (select auth.uid()) end, clos_le = case when v_statut = 'recu' then now() end
   where id = p_transfert;
  perform public.noter_etape(p_transfert, case when v_statut = 'partiel' then 'reception_partielle' else 'reception' end, p_observation, p_lignes);
  return jsonb_build_object('statut', v_statut, 'en_transit', v_reste);
end $$;

create or replace function public.recevoir_transfert(p_transfert uuid, p_lignes jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_lignes jsonb;
begin
  -- Sans détail : tout ce qui a été expédié est reçu.
  v_lignes := coalesce(p_lignes, (select jsonb_agg(jsonb_build_object('produit_id', produit_id,
                 'recue', greatest(coalesce(quantite_expediee, 0) - coalesce(quantite_recue, 0) - quantite_endommagee - quantite_regularisee, 0)))
                 from public.lignes_transfert where transfert_id = p_transfert));
  perform public.receptionner_transfert(p_transfert, v_lignes, false, null);
end $$;

-- ---------------------------------------------------------------------
-- 6. Écarts : décision d'un responsable, ligne par ligne
-- ---------------------------------------------------------------------
-- p_decisions : [{produit_id, decision, motif}]
--   perte           : le manque et les articles abîmés sont perdus (rien ne revient)
--   retour_source   : le manque revient au stock du lieu de départ
--   accepter_surplus: le surplus reçu est retenu ; il est retiré du stock de départ
--   annuler_surplus : le surplus n'est pas retenu ; il est retiré du stock d'arrivée
create function public.regulariser_transfert(p_transfert uuid, p_decisions jsonb, p_observation text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; d jsonb; v_manque int; v_surplus int; v_dec text; v_motif text;
begin
  perform public.exiger_droit('transfert_ecarts');
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not (public.peut_gerer_boutique(t.source_id) or public.peut_gerer_boutique(t.destination_id)) then
    raise exception 'Seules les gérantes des deux lieux et la direction règlent un écart' using errcode = '42501';
  end if;
  if t.statut not in ('ecart', 'partiel') then raise exception 'Ce transfert n''a pas d''écart à régler'; end if;
  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    v_manque := coalesce(lt.quantite_expediee, 0) - coalesce(lt.quantite_recue, 0) - lt.quantite_endommagee - lt.quantite_regularisee;
    v_surplus := greatest(coalesce(lt.quantite_recue, 0) - coalesce(lt.quantite_expediee, 0), 0);
    if v_manque <= 0 and v_surplus = 0 and lt.quantite_endommagee = 0 then continue; end if;
    select x into d from jsonb_array_elements(p_decisions) x where (x->>'produit_id')::uuid = lt.produit_id;
    v_dec := d->>'decision'; v_motif := nullif(left(trim(d->>'motif'), 200), '');
    if v_dec is null then raise exception 'Une décision est attendue pour chaque produit en écart'; end if;
    if coalesce(length(v_motif), 0) < 3 then raise exception 'Le motif de chaque écart est obligatoire'; end if;
    if v_surplus > 0 then
      if v_dec = 'accepter_surplus' then
        insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
        values (t.source_id, lt.produit_id, 'transfert_sortie', -v_surplus, t.id, 'Surplus du transfert n° ' || t.numero || ' : ' || v_motif, (select auth.uid()));
      elsif v_dec = 'annuler_surplus' then
        insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
        values (t.destination_id, lt.produit_id, 'inventaire', -v_surplus, t.id, 'Surplus non retenu, transfert n° ' || t.numero || ' : ' || v_motif, (select auth.uid()));
      else raise exception 'Surplus : choisissez de le retenir ou non'; end if;
    else
      if v_dec = 'retour_source' then
        if v_manque > 0 then
          insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
          values (t.source_id, lt.produit_id, 'transfert_entree', v_manque, t.id, 'Retour de l''écart du transfert n° ' || t.numero || ' : ' || v_motif, (select auth.uid()));
        end if;
      elsif v_dec <> 'perte' then raise exception 'Décision inconnue : %', v_dec; end if;
    end if;
    update public.lignes_transfert
       set quantite_regularisee = quantite_regularisee + greatest(v_manque, 0), decision = v_dec, motif_ecart = v_motif
     where transfert_id = p_transfert and produit_id = lt.produit_id;
  end loop;
  update public.transferts set statut = 'recu', clos_par = (select auth.uid()), clos_le = now() where id = p_transfert;
  perform public.noter_etape(p_transfert, 'regularisation', p_observation, p_decisions);
end $$;

-- ---------------------------------------------------------------------
-- 7. Stock en transit, retards, notifications, rapport
-- ---------------------------------------------------------------------
create function public.stock_en_transit(p_lieu uuid default null)
returns table (transfert_id uuid, numero bigint, source text, destination text, produit_id uuid, produit text, quantite int, expedie_le timestamptz)
language sql stable security invoker set search_path = '' as $$
  select t.id, t.numero, s.nom, d.nom, lt.produit_id, p.nom || coalesce(' ' || p.variante, ''),
         coalesce(lt.quantite_expediee, 0) - coalesce(lt.quantite_recue, 0) - lt.quantite_endommagee - lt.quantite_regularisee,
         coalesce(t.expedie_le, t.traite_le)
    from public.transferts t
    join public.lignes_transfert lt on lt.transfert_id = t.id
    join public.produits p on p.id = lt.produit_id
    join public.boutiques s on s.id = t.source_id join public.boutiques d on d.id = t.destination_id
   where t.statut in ('expedie', 'partiel', 'ecart')
     and coalesce(lt.quantite_expediee, 0) - coalesce(lt.quantite_recue, 0) - lt.quantite_endommagee - lt.quantite_regularisee > 0
     and (p_lieu is null or t.source_id = p_lieu or t.destination_id = p_lieu)
   order by t.expedie_le
$$;

create or replace function public.notifier_transfert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_src text; v_dst text; v_n text := 'n° ' || new.numero; v_lien text := '/transferts/' || new.id;
begin
  if tg_op = 'UPDATE' and old.statut = new.statut then return new; end if;
  select nom into v_src from public.boutiques where id = new.source_id;
  select nom into v_dst from public.boutiques where id = new.destination_id;
  case new.statut
    when 'demande' then perform public.notifier(public.responsables_boutique(new.source_id) || public.responsables_boutique(new.destination_id), 'transfert', 'important',
      'Nouvelle demande de transfert', v_dst || ' attend des produits de ' || v_src || ' (' || v_n || ')', v_lien, v_lien);
    when 'valide' then perform public.notifier(public.responsables_boutique(new.source_id) || public.responsables_boutique(new.destination_id) || new.demande_par, 'transfert', 'information',
      'Transfert validé, à préparer', 'Le transfert ' || v_n || ' de ' || v_src || ' vers ' || v_dst || ' est validé', v_lien, v_lien);
    when 'prepare' then perform public.notifier(public.responsables_boutique(new.destination_id), 'transfert', 'information',
      'Transfert prêt à partir', 'Le transfert ' || v_n || ' est préparé à ' || v_src, v_lien, v_lien);
    when 'expedie' then perform public.notifier(public.equipe_boutique(new.destination_id), 'transfert', 'information',
      'Transfert en route', v_src || ' a expédié le transfert ' || v_n || coalesce(' (transport : ' || new.transporteur || ')', ''), v_lien, v_lien);
    when 'partiel' then perform public.notifier(public.responsables_boutique(new.source_id), 'transfert', 'important',
      'Transfert reçu en partie', v_dst || ' a reçu une partie du transfert ' || v_n || ' ; le reste est en transit', v_lien, v_lien);
    when 'ecart' then perform public.notifier(public.responsables_boutique(new.source_id) || public.responsables_boutique(new.destination_id), 'transfert', 'urgent',
      'Écart de réception', 'Le transfert ' || v_n || ' de ' || v_src || ' vers ' || v_dst || ' présente un écart à régler', v_lien, v_lien);
    when 'refuse' then perform public.notifier(public.responsables_boutique(new.destination_id) || new.demande_par, 'transfert', 'important',
      'Demande refusée', v_src || ' a refusé la demande ' || v_n || coalesce(' : ' || new.motif_refus, ''), v_lien, v_lien);
    when 'annule' then perform public.notifier(public.responsables_boutique(new.source_id) || public.responsables_boutique(new.destination_id), 'transfert', 'information',
      'Transfert annulé', 'Le transfert ' || v_n || ' est annulé', v_lien, v_lien);
    when 'recu' then perform public.notifier(public.responsables_boutique(new.source_id), 'transfert', 'information',
      'Transfert reçu', v_dst || ' a bien reçu le transfert ' || v_n, v_lien, v_lien);
    else null;
  end case;
  return new;
end $$;

-- Chaque matin : transferts partis depuis plus de N jours et pas encore reçus.
create function public.alerter_transferts_retard(p_jours int default 3) returns int
language plpgsql security definer set search_path = '' as $$
declare t record; v_total int := 0;
begin
  for t in select x.id, x.numero, x.source_id, x.destination_id, s.nom as src, d.nom as dst
             from public.transferts x join public.boutiques s on s.id = x.source_id join public.boutiques d on d.id = x.destination_id
            where x.statut in ('expedie', 'partiel') and coalesce(x.expedie_le, x.traite_le) < now() - make_interval(days => p_jours)
  loop
    v_total := v_total + public.notifier(public.responsables_boutique(t.source_id) || public.responsables_boutique(t.destination_id), 'transfert', 'important',
      'Transfert en retard', 'Le transfert n° ' || t.numero || ' de ' || t.src || ' vers ' || t.dst || ' n''est pas encore reçu',
      '/transferts/' || t.id, 'retard:' || t.id || ':' || current_date);
  end loop;
  return v_total;
end $$;

-- Rapport des transferts, ajouté aux autres rapports.
create or replace function public.rapport(p_type text, p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not public.a_le_droit('rapports') then raise exception 'Le droit de consulter les rapports vous a été retiré' using errcode = '42501'; end if;
  if p_type = 'transferts' then
    if p_debut is null or p_fin is null or p_fin <= p_debut or p_fin - p_debut > interval '400 days' then raise exception 'Période invalide (400 jours au plus)'; end if;
    if p_boutique is null then
      if not exists (select 1 from public.profils where id = (select auth.uid()) and actif and role in ('super_admin','responsable_enseigne')) then
        raise exception 'Les rapports du groupe sont réservés à la direction' using errcode = '42501';
      end if;
    elsif not (public.peut_gerer_stock(p_boutique) or public.peut_voir_finances(p_boutique)) then
      raise exception 'Ce rapport est réservé aux responsables du lieu' using errcode = '42501';
    end if;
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

-- Planification du rappel des retards (sur Supabase seulement).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $c$select cron.schedule('maxi-transferts-retard', '0 8 * * *', 'select public.alerter_transferts_retard(3)')$c$;
  end if;
end $$;

revoke execute on function public.noter_etape(uuid, text, text, jsonb), public.route_autorisee(uuid, uuid), public.definir_routes(uuid, uuid[]),
  public.exiger_droit(text), public.creer_transfert(jsonb), public.soumettre_transfert(uuid), public.valider_transfert(uuid, jsonb, text),
  public.preparer_transfert(uuid, jsonb, text), public.expedier_transfert_complet(uuid, jsonb, text, text),
  public.receptionner_transfert(uuid, jsonb, boolean, text), public.regulariser_transfert(uuid, jsonb, text),
  public.stock_en_transit(uuid), public.alerter_transferts_retard(int) from public, anon;
grant execute on function public.route_autorisee(uuid, uuid), public.definir_routes(uuid, uuid[]),
  public.creer_transfert(jsonb), public.soumettre_transfert(uuid), public.valider_transfert(uuid, jsonb, text),
  public.preparer_transfert(uuid, jsonb, text), public.expedier_transfert_complet(uuid, jsonb, text, text),
  public.receptionner_transfert(uuid, jsonb, boolean, text), public.regulariser_transfert(uuid, jsonb, text),
  public.stock_en_transit(uuid) to authenticated;
revoke execute on function public.alerter_transferts_retard(int), public.noter_etape(uuid, text, text, jsonb) from authenticated;
