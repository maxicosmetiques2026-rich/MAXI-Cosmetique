-- =====================================================================
-- 00028 Stock : fournisseurs, fiche produit, réceptions, lots (FEFO),
--               inventaires et alertes
-- =====================================================================
-- 1. Les fournisseurs ont leur fiche ; un produit et une réception s'y rattachent.
-- 2. Un produit reçoit une description, une référence interne (SKU) et une photo.
-- 3. Une réception a son en-tête (fournisseur, document, date, commentaire,
--    montant) ; la gérante peut la corriger, chaque correction est un mouvement
--    tracé et l'en-tête garde la date de correction.
-- 4. Chaque arrivage avec un numéro de lot ou une péremption crée un lot. Les
--    sorties puisent dans les lots dont la péremption est la plus proche (FEFO),
--    sans jamais vendre un lot périmé avant les autres. Tout passe par un
--    déclencheur sur les mouvements : aucun chemin ne peut l'oublier.
-- 5. Un inventaire (général, partiel, par catégorie, par rayon) se compte à
--    plusieurs, se compare au stock théorique et n'est validé que par la gérante
--    ou la direction.
-- 6. alertes_stock rassemble ruptures, stocks faibles, surstocks, lots périmés
--    ou bientôt périmés, avec une quantité de réapprovisionnement suggérée.

-- ---------------------------------------------------------------------
-- 1. Fournisseurs
-- ---------------------------------------------------------------------
create table public.fournisseurs (
  id         uuid primary key default gen_random_uuid(),
  nom        text not null check (length(trim(nom)) between 2 and 120),
  societe    text check (length(societe) <= 120),
  telephone  text check (length(telephone) <= 30),
  email      text check (email is null or (length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  adresse    text check (length(adresse) <= 200),
  note       text check (length(note) <= 500),
  actif      boolean not null default true,
  cree_par   uuid references public.profils(id),
  cree_le    timestamptz not null default now()
);
create unique index fournisseurs_nom_unique on public.fournisseurs (lower(trim(nom))) where actif;

-- Qui voit les fournisseurs : la direction et ceux qui achètent ou comptent
-- (gérante, gestionnaire de stock, comptable). Pas les vendeurs.
create function public.peut_voir_fournisseurs() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils p
                  where p.id = (select auth.uid()) and p.actif
                    and (p.role in ('super_admin','responsable_enseigne')
                         or exists (select 1 from public.affectations a
                                     where a.profil_id = p.id and a.role in ('gerant','gestionnaire_stock','comptable'))))
$$;

alter table public.fournisseurs enable row level security;
create policy fournisseurs_lecture on public.fournisseurs for select to authenticated
  using (public.peut_voir_fournisseurs());
grant select on public.fournisseurs to authenticated;
create trigger audit after insert or update or delete on public.fournisseurs for each row execute function public.journaliser();

create function public.enregistrer_fournisseur(p_id uuid, p_nom text, p_societe text default null, p_telephone text default null,
  p_email text default null, p_adresse text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.peut_gerer_catalogue() then
    raise exception 'Seuls la direction, les gérantes et les gestionnaires de stock gèrent les fournisseurs' using errcode = '42501';
  end if;
  if p_id is null then
    insert into public.fournisseurs (nom, societe, telephone, email, adresse, note, cree_par)
    values (trim(p_nom), nullif(trim(p_societe), ''), nullif(trim(p_telephone), ''), nullif(lower(trim(p_email)), ''),
            nullif(trim(p_adresse), ''), nullif(trim(p_note), ''), (select auth.uid()))
    returning id into v_id;
  else
    update public.fournisseurs
       set nom = trim(p_nom), societe = nullif(trim(p_societe), ''), telephone = nullif(trim(p_telephone), ''),
           email = nullif(lower(trim(p_email)), ''), adresse = nullif(trim(p_adresse), ''), note = nullif(trim(p_note), '')
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Fournisseur introuvable' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;

-- Archiver (ou réactiver) : direction et gérantes, comme pour retirer un produit.
create function public.archiver_fournisseur(p_id uuid, p_actif boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.profils;
begin
  m := public.moi();
  if m.id is null or not (m.role in ('super_admin','responsable_enseigne')
       or exists (select 1 from public.affectations a where a.profil_id = m.id and a.role = 'gerant')) then
    raise exception 'Seules la direction et les gérantes archivent un fournisseur' using errcode = '42501';
  end if;
  update public.fournisseurs set actif = p_actif where id = p_id;
  if not found then raise exception 'Fournisseur introuvable' using errcode = '22023'; end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Fiche produit : description, référence interne, fournisseur, photo
-- ---------------------------------------------------------------------
alter table public.produits
  add column description    text check (length(description) <= 1000),
  add column reference      text check (reference ~ '^[A-Za-z0-9._/\-]{2,40}$'),
  add column fournisseur_id uuid references public.fournisseurs(id);
create unique index produits_reference_unique on public.produits (upper(reference)) where reference is not null;

-- p_photo : chemin dans le compartiment « produits » (« <produit>/<fichier> »),
-- '' pour retirer la photo, null pour la garder.
create function public.detailler_produit(p_produit uuid, p_description text, p_reference text, p_fournisseur uuid, p_photo text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ref text;
begin
  if not public.peut_gerer_catalogue() then
    raise exception 'Droits insuffisants pour le catalogue' using errcode = '42501';
  end if;
  if p_fournisseur is not null and not exists (select 1 from public.fournisseurs where id = p_fournisseur and actif) then
    raise exception 'Fournisseur inconnu ou archivé' using errcode = '22023';
  end if;
  if p_photo is not null and p_photo <> '' and p_photo not like p_produit::text || '/%' then
    raise exception 'Chemin de photo invalide' using errcode = '22023';
  end if;
  v_ref := nullif(upper(trim(p_reference)), '');
  if v_ref is not null and exists (select 1 from public.produits where upper(reference) = v_ref and id <> p_produit) then
    raise exception 'Cette référence interne est déjà utilisée par un autre produit' using errcode = '23505';
  end if;
  update public.produits
     set description = nullif(trim(p_description), ''), reference = v_ref, fournisseur_id = p_fournisseur,
         photo_url = case when p_photo is null then photo_url else nullif(p_photo, '') end
   where id = p_produit and actif;
  if not found then raise exception 'Produit introuvable' using errcode = '22023'; end if;
end $$;

-- Le catalogue peut aussi changer une photo déjà envoyée (même chemin).
create policy produits_photos_remplacement on storage.objects for update to authenticated
  using (bucket_id = 'produits' and public.peut_gerer_catalogue())
  with check (bucket_id = 'produits' and public.peut_gerer_catalogue());

-- ---------------------------------------------------------------------
-- 3. Réceptions de marchandises
-- ---------------------------------------------------------------------
create table public.receptions (
  id               uuid primary key,
  boutique_id      uuid not null references public.boutiques(id),
  fournisseur_id   uuid references public.fournisseurs(id),
  provenance       text check (length(provenance) <= 120),
  numero_document  text check (length(numero_document) <= 60),
  recue_le         date not null default current_date,
  commentaire      text check (length(commentaire) <= 500),
  nb_lignes        int not null default 0,
  nb_unites        int not null default 0,
  montant_total    bigint not null default 0,
  auteur_id        uuid not null references public.profils(id),
  cree_le          timestamptz not null default now(),
  corrigee_le      timestamptz,
  corrigee_par     uuid references public.profils(id)
);
create index on public.receptions (boutique_id, recue_le desc);
create index on public.receptions (fournisseur_id);
alter table public.receptions enable row level security;
create policy receptions_lecture on public.receptions for select to authenticated
  using (public.peut_gerer_stock(boutique_id) or public.peut_voir_finances(boutique_id));
grant select on public.receptions to authenticated;
create trigger audit after insert or update on public.receptions for each row execute function public.journaliser();

-- p : { id?, boutique, fournisseur?, provenance?, numero?, date?, commentaire?,
--       lignes: [{produit_id, quantite, cout_unitaire?, lot?, peremption?}] }
create function public.enregistrer_reception(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid; v_boutique uuid; v_fournisseur uuid; v_date date; l jsonb; v_cout int; v_qte int;
  v_provenance text; v_numero text; v_existante public.receptions; v_montant bigint := 0; v_unites int := 0;
begin
  v_boutique := (p->>'boutique')::uuid;
  if v_boutique is null or not public.peut_gerer_stock(v_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock enregistrent une réception' using errcode = '42501';
  end if;
  v_id := coalesce(nullif(p->>'id', '')::uuid, gen_random_uuid());
  select * into v_existante from public.receptions where id = v_id;
  if v_existante.id is not null then
    if v_existante.auteur_id <> (select auth.uid()) then raise exception 'Identifiant de réception déjà utilisé' using errcode = '42501'; end if;
    return v_id;   -- envoi rejoué : rien en double
  end if;
  if jsonb_typeof(p->'lignes') <> 'array' or jsonb_array_length(p->'lignes') = 0 or jsonb_array_length(p->'lignes') > 300 then
    raise exception 'Aucune ligne à réceptionner';
  end if;
  v_fournisseur := nullif(p->>'fournisseur', '')::uuid;
  if v_fournisseur is not null and not exists (select 1 from public.fournisseurs where id = v_fournisseur and actif) then
    raise exception 'Fournisseur inconnu ou archivé' using errcode = '22023';
  end if;
  v_date := coalesce(nullif(p->>'date', '')::date, current_date);
  if v_date > current_date or v_date < current_date - 366 then raise exception 'Date de réception invalide'; end if;
  v_numero := nullif(left(trim(p->>'numero'), 60), '');
  v_provenance := coalesce((select nom from public.fournisseurs where id = v_fournisseur), nullif(left(trim(p->>'provenance'), 120), ''));

  insert into public.receptions (id, boutique_id, fournisseur_id, provenance, numero_document, recue_le, commentaire, auteur_id)
  values (v_id, v_boutique, v_fournisseur, v_provenance, v_numero, v_date, nullif(left(trim(p->>'commentaire'), 500), ''), (select auth.uid()));

  for l in select * from jsonb_array_elements(p->'lignes') loop
    v_qte := (l->>'quantite')::int;
    if v_qte is null or v_qte <= 0 or v_qte > 100000 then raise exception 'Quantité invalide'; end if;
    if not exists (select 1 from public.produits where id = (l->>'produit_id')::uuid and actif) then
      raise exception 'Produit inconnu ou retiré du catalogue';
    end if;
    v_cout := nullif(l->>'cout_unitaire', '')::int;
    if v_cout is not null and (v_cout < 0 or v_cout > 100000000) then raise exception 'Coût d''achat invalide'; end if;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id,
                                         peremption, cout_unitaire, provenance, numero_lot)
    values (v_boutique, (l->>'produit_id')::uuid, 'reception', v_qte, v_id,
            coalesce('Réception ' || v_numero, 'Réception'), (select auth.uid()),
            nullif(l->>'peremption', '')::date, v_cout, v_provenance, nullif(left(trim(l->>'lot'), 60), ''));
    -- Le dernier coût connu devient le prix d'achat ; le fournisseur s'associe au produit s'il n'en a pas.
    update public.produits set prix_achat = coalesce(v_cout, prix_achat),
                               fournisseur_id = coalesce(fournisseur_id, v_fournisseur)
     where id = (l->>'produit_id')::uuid;
    v_montant := v_montant + coalesce(v_cout, 0)::bigint * v_qte;
    v_unites := v_unites + v_qte;
  end loop;
  update public.receptions set nb_lignes = jsonb_array_length(p->'lignes'), nb_unites = v_unites, montant_total = v_montant where id = v_id;
  return v_id;
end $$;

-- L'ancienne entrée (formulaire d'arrivage) passe désormais par enregistrer_reception.
create or replace function public.receptionner(p_boutique uuid, p_lignes jsonb, p_motif text default null, p_provenance text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  return public.enregistrer_reception(jsonb_build_object(
    'boutique', p_boutique, 'lignes', p_lignes, 'provenance', p_provenance,
    'numero', nullif(p_motif, 'Arrivage')));
end $$;

-- Correction : on donne pour chaque produit la bonne quantité reçue ; l'écart devient
-- un mouvement tracé (auteur, date, motif) rattaché à la réception.
create function public.corriger_reception(p_reception uuid, p_lignes jsonb, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.receptions; l jsonb; v_recu int; v_voulu int;
begin
  select * into r from public.receptions where id = p_reception for update;
  if r.id is null or not public.peut_gerer_boutique(r.boutique_id) then
    raise exception 'Seules la gérante et la direction corrigent une réception' using errcode = '42501';
  end if;
  if coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Motif de correction obligatoire'; end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then raise exception 'Aucune ligne à corriger'; end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    v_voulu := (l->>'quantite')::int;
    if v_voulu is null or v_voulu < 0 then raise exception 'Quantité invalide'; end if;
    select coalesce(sum(quantite), 0) into v_recu from public.mouvements_stock
     where reference = p_reception and produit_id = (l->>'produit_id')::uuid and boutique_id = r.boutique_id;
    if not exists (select 1 from public.mouvements_stock where reference = p_reception and type = 'reception' and produit_id = (l->>'produit_id')::uuid) then
      raise exception 'Ce produit ne fait pas partie de cette réception';
    end if;
    if v_voulu <> v_recu then
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (r.boutique_id, (l->>'produit_id')::uuid, 'inventaire', v_voulu - v_recu, p_reception,
              'Correction de réception : ' || left(trim(p_motif), 160), (select auth.uid()));
    end if;
  end loop;
  -- Totaux recalculés : quantités nettes, au coût d'achat des lignes reçues.
  update public.receptions x
     set corrigee_le = now(), corrigee_par = (select auth.uid()),
         nb_unites = coalesce((select sum(m.quantite) from public.mouvements_stock m where m.reference = x.id and m.boutique_id = x.boutique_id), 0),
         montant_total = coalesce((
           select sum(n.net * coalesce(n.cout, 0))
             from (select m.produit_id, sum(m.quantite) as net,
                          max(m.cout_unitaire) filter (where m.type = 'reception') as cout
                     from public.mouvements_stock m where m.reference = x.id and m.boutique_id = x.boutique_id
                    group by m.produit_id) n), 0)
   where x.id = p_reception;
end $$;

-- ---------------------------------------------------------------------
-- 4. Lots et péremptions (FEFO)
-- ---------------------------------------------------------------------
create table public.lots (
  id                 uuid primary key default gen_random_uuid(),
  boutique_id        uuid not null references public.boutiques(id),
  produit_id         uuid not null references public.produits(id),
  numero_lot         text check (length(numero_lot) <= 60),
  peremption         date,
  quantite_initiale  int not null check (quantite_initiale > 0),
  quantite_restante  int not null check (quantite_restante >= 0),
  cout_unitaire      int check (cout_unitaire >= 0),
  origine            uuid,                -- réception ou transfert d'où vient le lot
  recu_le            timestamptz not null default now()
);
create index on public.lots (boutique_id, produit_id, peremption);
create index on public.lots (boutique_id, peremption) where quantite_restante > 0;

-- Chaque mouvement de stock note les lots qu'il a touchés.
create table public.mouvements_lot (
  mouvement_id  bigint not null references public.mouvements_stock(id),
  lot_id        uuid not null references public.lots(id),
  quantite      int not null check (quantite <> 0),
  primary key (mouvement_id, lot_id)
);
create index on public.mouvements_lot (lot_id);
create trigger mouvements_lot_inalterables before update or delete on public.mouvements_lot
  for each row execute function public.interdire_modification();

alter table public.lots enable row level security;
alter table public.mouvements_lot enable row level security;
create policy lots_lecture on public.lots for select to authenticated using (public.peut_voir_boutique(boutique_id));
create policy mouvements_lot_lecture on public.mouvements_lot for select to authenticated
  using (exists (select 1 from public.lots l where l.id = lot_id));   -- hérite de la policy des lots
grant select on public.lots, public.mouvements_lot to authenticated;

create function public.suivre_lots() returns trigger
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
    elsif new.type = 'annulation_vente' then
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
create trigger lots_suivis after insert on public.mouvements_stock for each row execute function public.suivre_lots();

-- Retirer un lot de la vente (périmé, abîmé) : une perte qui vise ce lot.
create function public.retirer_lot(p_lot uuid, p_motif text, p_quantite int default null)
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
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id, numero_lot, peremption)
  values (lo.boutique_id, lo.produit_id, 'perte', -v_qte, lo.id, 'Retrait du lot : ' || left(trim(p_motif), 170), (select auth.uid()),
          lo.numero_lot, lo.peremption);
end $$;

-- ---------------------------------------------------------------------
-- 5. Inventaires
-- ---------------------------------------------------------------------
create type public.portee_inventaire as enum ('general', 'partiel', 'categorie', 'emplacement');

create table public.inventaires (
  id            uuid primary key default gen_random_uuid(),
  boutique_id   uuid not null references public.boutiques(id),
  portee        public.portee_inventaire not null,
  categorie_id  uuid references public.categories(id),
  emplacement   text check (length(emplacement) <= 60),
  note          text check (length(note) <= 300),
  statut        text not null default 'en_cours' check (statut in ('en_cours', 'valide', 'annule')),
  ouvert_par    uuid not null references public.profils(id),
  ouvert_le     timestamptz not null default now(),
  clos_par      uuid references public.profils(id),
  clos_le       timestamptz,
  observations  text check (length(observations) <= 500),
  mise_a_zero   boolean not null default false,
  nb_ecarts     int,
  valeur_ecart  bigint,
  check (portee <> 'categorie' or categorie_id is not null),
  check (portee <> 'emplacement' or emplacement is not null)
);
create unique index un_inventaire_en_cours on public.inventaires (boutique_id) where statut = 'en_cours';
create index on public.inventaires (boutique_id, ouvert_le desc);

create table public.lignes_inventaire (
  inventaire_id       uuid not null references public.inventaires(id),
  produit_id          uuid not null references public.produits(id),
  quantite_comptee    int not null check (quantite_comptee between 0 and 1000000),
  quantite_theorique  int,              -- figée à la validation
  observation         text check (length(observation) <= 200),
  compte_par          uuid references public.profils(id),
  compte_le           timestamptz not null default now(),
  primary key (inventaire_id, produit_id)
);

alter table public.inventaires enable row level security;
alter table public.lignes_inventaire enable row level security;
create policy inventaires_lecture on public.inventaires for select to authenticated using (public.peut_voir_boutique(boutique_id));
create policy lignes_inventaire_lecture on public.lignes_inventaire for select to authenticated
  using (exists (select 1 from public.inventaires i where i.id = inventaire_id));
grant select on public.inventaires, public.lignes_inventaire to authenticated;
create trigger audit after insert or update on public.inventaires for each row execute function public.journaliser();

-- Un produit fait-il partie de l'inventaire ? (catégorie et ses sous-catégories)
create function public.dans_inventaire(i public.inventaires, p_produit uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select i.portee <> 'categorie' or exists (
    select 1 from public.produits p join public.categories c on c.id = p.categorie_id
     where p.id = p_produit and (c.id = i.categorie_id or c.parent_id = i.categorie_id))
$$;

create function public.ouvrir_inventaire(p_boutique uuid, p_portee public.portee_inventaire,
  p_categorie uuid default null, p_emplacement text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.peut_gerer_stock(p_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock lancent un inventaire' using errcode = '42501';
  end if;
  if p_portee = 'categorie' and p_categorie is null then raise exception 'Choisissez la catégorie à inventorier'; end if;
  if p_portee = 'emplacement' and coalesce(trim(p_emplacement), '') = '' then raise exception 'Indiquez le rayon ou l''emplacement'; end if;
  if exists (select 1 from public.inventaires where boutique_id = p_boutique and statut = 'en_cours') then
    raise exception 'Un inventaire est déjà en cours dans ce lieu : terminez-le d''abord';
  end if;
  insert into public.inventaires (boutique_id, portee, categorie_id, emplacement, note, ouvert_par)
  values (p_boutique, p_portee, case when p_portee = 'categorie' then p_categorie end,
          case when p_portee = 'emplacement' then left(trim(p_emplacement), 60) end, nullif(left(trim(p_note), 300), ''), (select auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- Comptage : toute l'équipe du lieu peut compter. { produit_id, quantite, cumuler?, observation? } ;
-- quantite null retire la ligne. Le scan cumule (cumuler = true).
create function public.compter_inventaire(p_inventaire uuid, p_lignes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.inventaires; l jsonb; v_pid uuid; v_qte int;
begin
  select * into i from public.inventaires where id = p_inventaire;
  if i.id is null or not public.travaille_dans(i.boutique_id) then
    raise exception 'Vous ne pouvez pas compter dans ce lieu' using errcode = '42501';
  end if;
  if i.statut <> 'en_cours' then raise exception 'Cet inventaire est terminé'; end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) > 500 then raise exception 'Lignes de comptage invalides'; end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    v_pid := (l->>'produit_id')::uuid;
    if not exists (select 1 from public.produits where id = v_pid and actif) then raise exception 'Produit inconnu'; end if;
    if not public.dans_inventaire(i, v_pid) then raise exception 'Ce produit n''appartient pas à la catégorie inventoriée'; end if;
    if l->'quantite' is null or jsonb_typeof(l->'quantite') = 'null' then
      delete from public.lignes_inventaire where inventaire_id = p_inventaire and produit_id = v_pid;
      continue;
    end if;
    v_qte := (l->>'quantite')::int;
    if v_qte < 0 then raise exception 'Quantité comptée invalide'; end if;
    insert into public.lignes_inventaire (inventaire_id, produit_id, quantite_comptee, observation, compte_par)
    values (p_inventaire, v_pid, v_qte, nullif(left(trim(l->>'observation'), 200), ''), (select auth.uid()))
    on conflict (inventaire_id, produit_id) do update
      set quantite_comptee = case when coalesce((l->>'cumuler')::boolean, false)
                                  then public.lignes_inventaire.quantite_comptee + excluded.quantite_comptee
                                  else excluded.quantite_comptee end,
          observation = coalesce(excluded.observation, public.lignes_inventaire.observation),
          compte_par = excluded.compte_par, compte_le = now();
  end loop;
end $$;

-- État d'un inventaire : comptés et, pour un inventaire général ou par catégorie,
-- les produits en stock pas encore comptés (manquants possibles).
create function public.etat_inventaire(p_inventaire uuid)
returns table (produit_id uuid, produit text, categorie text, prix_achat int, theorique int, comptee int, ecart int, compte boolean, observation text)
language plpgsql stable security definer set search_path = '' as $$
declare i public.inventaires;
begin
  select * into i from public.inventaires x where x.id = p_inventaire;
  if i.id is null or not public.peut_voir_boutique(i.boutique_id) then
    raise exception 'Accès refusé à cet inventaire' using errcode = '42501';
  end if;
  return query
    select p.id, p.nom || coalesce(' ' || p.variante, ''), c.nom, p.prix_achat,
           coalesce(li.quantite_theorique, s.quantite, 0),
           li.quantite_comptee,
           case when li.produit_id is null then null else li.quantite_comptee - coalesce(li.quantite_theorique, s.quantite, 0) end,
           li.produit_id is not null, li.observation
      from public.produits p
      join public.categories c on c.id = p.categorie_id
      left join public.lignes_inventaire li on li.inventaire_id = i.id and li.produit_id = p.id
      left join public.stocks s on s.boutique_id = i.boutique_id and s.produit_id = p.id
     where li.produit_id is not null
        or (i.statut = 'en_cours' and i.portee in ('general', 'categorie') and p.actif
            and coalesce(s.quantite, 0) <> 0 and public.dans_inventaire(i, p.id))
     order by li.produit_id is null, c.nom, p.nom;
end $$;

create function public.valider_inventaire(p_inventaire uuid, p_observations text default null, p_mise_a_zero boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare i public.inventaires; li record; v_theo int; v_ecarts int := 0; v_valeur bigint := 0; v_prix int;
begin
  select * into i from public.inventaires where id = p_inventaire for update;
  if i.id is null or not public.peut_gerer_boutique(i.boutique_id) then
    raise exception 'Seules la gérante et la direction valident un inventaire' using errcode = '42501';
  end if;
  if i.statut <> 'en_cours' then raise exception 'Cet inventaire est déjà terminé'; end if;
  -- Non comptés mis à zéro (inventaire général ou par catégorie seulement, sur demande).
  if p_mise_a_zero and i.portee in ('general', 'categorie') then
    insert into public.lignes_inventaire (inventaire_id, produit_id, quantite_comptee, observation, compte_par)
    select i.id, s.produit_id, 0, 'Non trouvé au comptage', (select auth.uid())
      from public.stocks s join public.produits p on p.id = s.produit_id and p.actif
     where s.boutique_id = i.boutique_id and s.quantite <> 0 and public.dans_inventaire(i, s.produit_id)
       and not exists (select 1 from public.lignes_inventaire x where x.inventaire_id = i.id and x.produit_id = s.produit_id);
  end if;
  for li in select * from public.lignes_inventaire where inventaire_id = i.id loop
    select quantite into v_theo from public.stocks where boutique_id = i.boutique_id and produit_id = li.produit_id for update;
    v_theo := coalesce(v_theo, 0);
    update public.lignes_inventaire set quantite_theorique = v_theo where inventaire_id = i.id and produit_id = li.produit_id;
    if li.quantite_comptee <> v_theo then
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (i.boutique_id, li.produit_id, 'inventaire', li.quantite_comptee - v_theo, i.id, 'Inventaire', (select auth.uid()));
      select coalesce(prix_achat, 0) into v_prix from public.produits where id = li.produit_id;
      v_ecarts := v_ecarts + 1;
      v_valeur := v_valeur + (li.quantite_comptee - v_theo)::bigint * v_prix;
    end if;
  end loop;
  update public.inventaires
     set statut = 'valide', clos_par = (select auth.uid()), clos_le = now(), mise_a_zero = coalesce(p_mise_a_zero, false),
         observations = nullif(left(trim(p_observations), 500), ''), nb_ecarts = v_ecarts, valeur_ecart = v_valeur
   where id = i.id;
  return jsonb_build_object('ecarts', v_ecarts, 'valeur', v_valeur);
end $$;

create function public.annuler_inventaire(p_inventaire uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.inventaires;
begin
  select * into i from public.inventaires where id = p_inventaire for update;
  if i.id is null or not public.peut_gerer_stock(i.boutique_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock annulent un inventaire' using errcode = '42501';
  end if;
  if i.statut <> 'en_cours' then raise exception 'Cet inventaire est déjà terminé'; end if;
  if coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Motif obligatoire'; end if;
  update public.inventaires set statut = 'annule', clos_par = (select auth.uid()), clos_le = now(), observations = left(trim(p_motif), 500)
   where id = i.id;
end $$;

-- ---------------------------------------------------------------------
-- 6. Alertes de stock
-- ---------------------------------------------------------------------
-- genre : rupture, faible, surstock (plus de 10 fois le seuil), perime, peremption_proche.
create function public.alertes_stock(p_boutique uuid, p_jours int default 60)
returns table (genre text, produit_id uuid, produit text, categorie_id uuid, categorie text, quantite int, seuil int,
               lot_id uuid, numero_lot text, peremption date, suggestion int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.peut_voir_boutique(p_boutique) then
    raise exception 'Accès refusé aux alertes de ce lieu' using errcode = '42501';
  end if;
  return query
    with base as (
      select s.produit_id, p.nom || coalesce(' ' || p.variante, '') as nom, p.categorie_id, c.nom as cat,
             s.quantite, public.seuil_effectif(s.seuil_alerte) as seuil
        from public.stocks s
        join public.produits p on p.id = s.produit_id and p.actif
        join public.categories c on c.id = p.categorie_id
       where s.boutique_id = p_boutique
    )
    select case when b.quantite <= 0 then 'rupture' else 'faible' end, b.produit_id, b.nom, b.categorie_id, b.cat, b.quantite, b.seuil,
           null::uuid, null::text, null::date, greatest(b.seuil * 2 - greatest(b.quantite, 0), 1)
      from base b where b.quantite <= 0 or (b.seuil > 0 and b.quantite <= b.seuil)
    union all
    select 'surstock', b.produit_id, b.nom, b.categorie_id, b.cat, b.quantite, b.seuil, null, null, null, null
      from base b where b.seuil > 0 and b.quantite > b.seuil * 10
    union all
    select case when lo.peremption < current_date then 'perime' else 'peremption_proche' end,
           lo.produit_id, p.nom || coalesce(' ' || p.variante, ''), p.categorie_id, c.nom, lo.quantite_restante, null,
           lo.id, lo.numero_lot, lo.peremption, null
      from public.lots lo
      join public.produits p on p.id = lo.produit_id and p.actif
      join public.categories c on c.id = p.categorie_id
     where lo.boutique_id = p_boutique and lo.quantite_restante > 0 and lo.peremption is not null
       and lo.peremption <= current_date + greatest(coalesce(p_jours, 60), 0);
end $$;

-- ---------------------------------------------------------------------
-- 7. Droits sur les fonctions
-- ---------------------------------------------------------------------
revoke execute on function
  public.peut_voir_fournisseurs(), public.enregistrer_fournisseur(uuid, text, text, text, text, text, text),
  public.archiver_fournisseur(uuid, boolean), public.detailler_produit(uuid, text, text, uuid, text),
  public.enregistrer_reception(jsonb), public.corriger_reception(uuid, jsonb, text), public.retirer_lot(uuid, text, int),
  public.ouvrir_inventaire(uuid, public.portee_inventaire, uuid, text, text), public.compter_inventaire(uuid, jsonb),
  public.etat_inventaire(uuid), public.valider_inventaire(uuid, text, boolean), public.annuler_inventaire(uuid, text),
  public.alertes_stock(uuid, int), public.dans_inventaire(public.inventaires, uuid), public.suivre_lots()
  from public, anon;
grant execute on function
  public.peut_voir_fournisseurs(), public.enregistrer_fournisseur(uuid, text, text, text, text, text, text),
  public.archiver_fournisseur(uuid, boolean), public.detailler_produit(uuid, text, text, uuid, text),
  public.enregistrer_reception(jsonb), public.corriger_reception(uuid, jsonb, text), public.retirer_lot(uuid, text, int),
  public.ouvrir_inventaire(uuid, public.portee_inventaire, uuid, text, text), public.compter_inventaire(uuid, jsonb),
  public.etat_inventaire(uuid), public.valider_inventaire(uuid, text, boolean), public.annuler_inventaire(uuid, text),
  public.alertes_stock(uuid, int)
  to authenticated;

-- ---------------------------------------------------------------------
-- 8. Sauvegarde : fournisseurs, réceptions et inventaires en font partie
-- ---------------------------------------------------------------------
create or replace function public.exporter_sauvegarde() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  doc jsonb;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut exporter la base.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'format', 'maxi-sauvegarde',
    'version', 1,
    'cree_le', now(),
    'tables', jsonb_build_object(
      'enseignes',          coalesce((select jsonb_agg(to_jsonb(t)) from public.enseignes t), '[]'),
      'boutiques',          coalesce((select jsonb_agg(to_jsonb(t)) from public.boutiques t), '[]'),
      'parametres',         coalesce((select jsonb_agg(to_jsonb(t)) from public.parametres t), '[]'),
      'fournisseurs',       coalesce((select jsonb_agg(to_jsonb(t)) from public.fournisseurs t), '[]'),
      'categories',         coalesce((select jsonb_agg(to_jsonb(t) order by t.parent_id nulls first) from public.categories t), '[]'),
      'produits',           coalesce((select jsonb_agg(to_jsonb(t)) from public.produits t), '[]'),
      'produits_boutique',  coalesce((select jsonb_agg(to_jsonb(t)) from public.produits_boutique t), '[]'),
      'affectations',       coalesce((select jsonb_agg(to_jsonb(t)) from public.affectations t), '[]'),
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
      'mouvements_stock',   coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_stock t), '[]')
    )
  ) into doc;
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values (auth.uid(), 'EXPORT', 'sauvegarde', null, null, null);
  return doc;
end $$;

create or replace function public.restaurer_sauvegarde(p_doc jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t jsonb;
  n int;
  bilan jsonb := '{}';
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut restaurer la base.' using errcode = '42501';
  end if;
  if p_doc is null or p_doc->>'format' is distinct from 'maxi-sauvegarde' or jsonb_typeof(p_doc->'tables') <> 'object' then
    raise exception 'Ce fichier n’est pas une sauvegarde MAXI.' using errcode = '22023';
  end if;
  if pg_column_size(p_doc) > 50 * 1024 * 1024 then
    raise exception 'Sauvegarde trop volumineuse.' using errcode = '22023';
  end if;
  t := p_doc->'tables';

  insert into public.enseignes select * from jsonb_populate_recordset(null::public.enseignes, coalesce(t->'enseignes', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('enseignes', n);
  update public.enseignes e set supprimee_le = null
    from jsonb_populate_recordset(null::public.enseignes, coalesce(t->'enseignes', '[]')) s
    where e.id = s.id and e.supprimee_le is not null and s.supprimee_le is null;

  insert into public.boutiques select * from jsonb_populate_recordset(null::public.boutiques, coalesce(t->'boutiques', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('boutiques', n);
  update public.boutiques b set supprimee_le = null
    from jsonb_populate_recordset(null::public.boutiques, coalesce(t->'boutiques', '[]')) s
    where b.id = s.id and b.supprimee_le is not null and s.supprimee_le is null;

  insert into public.parametres select * from jsonb_populate_recordset(null::public.parametres, coalesce(t->'parametres', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('parametres', n);

  insert into public.fournisseurs select * from jsonb_populate_recordset(null::public.fournisseurs, coalesce(t->'fournisseurs', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('fournisseurs', n);

  -- Les catégories sont triées par niveau pour que les catégories mères passent avant leurs sous-catégories.
  insert into public.categories select * from jsonb_populate_recordset(null::public.categories, coalesce(t->'categories', '[]')) s order by s.parent_id nulls first on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('categories', n);

  insert into public.produits select * from jsonb_populate_recordset(null::public.produits, coalesce(t->'produits', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('produits', n);

  insert into public.produits_boutique select * from jsonb_populate_recordset(null::public.produits_boutique, coalesce(t->'produits_boutique', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('produits_boutique', n);

  -- Les affectations visent des comptes : on ne remet que celles dont le compte existe encore.
  insert into public.affectations select s.* from jsonb_populate_recordset(null::public.affectations, coalesce(t->'affectations', '[]')) s
    where exists (select 1 from public.profils p where p.id = s.profil_id) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('affectations', n);

  -- Seuils d'alerte : la ligne de stock est créée à zéro, les mouvements la rempliront.
  insert into public.stocks (boutique_id, produit_id, quantite, seuil_alerte)
    select s.boutique_id, s.produit_id, 0, s.seuil_alerte
    from jsonb_populate_recordset(null::public.stocks, coalesce(t->'stocks', '[]')) s
    where not exists (select 1 from public.stocks x where x.boutique_id = s.boutique_id and x.produit_id = s.produit_id)
      and not exists (select 1 from public.mouvements_stock m where m.boutique_id = s.boutique_id and m.produit_id = s.produit_id)
    on conflict do nothing;

  -- Sessions de caisse d'abord (sans leur clôture), puis les clôtures, puis le lien.
  insert into public.sessions_caisse (id, boutique_id, ouverte_par, ouverte_le, fond_initial, note_ouverture, statut)
    select s.id, s.boutique_id, s.ouverte_par, s.ouverte_le, s.fond_initial, s.note_ouverture, s.statut
    from jsonb_populate_recordset(null::public.sessions_caisse, coalesce(t->'sessions_caisse', '[]')) s on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('sessions_caisse', n);

  -- Les clôtures passent avant les ventes qui s'y rattachent ; l'écart se recalcule seul.
  insert into public.clotures_caisse (id, boutique_id, cloturee_par, cloturee_le, nb_ventes, especes_attendues, especes_comptees, mobile_attendu, commentaire,
                                      session_id, fond_initial, ventes_especes, entrees, sorties, tmoney_attendu, flooz_attendu, carte_attendue,
                                      total_ventes, annulee_le, annulee_par, motif_annulation)
    select s.id, s.boutique_id, s.cloturee_par, s.cloturee_le, s.nb_ventes, s.especes_attendues, s.especes_comptees, s.mobile_attendu, s.commentaire,
           s.session_id, coalesce(s.fond_initial, 0), coalesce(s.ventes_especes, 0), coalesce(s.entrees, 0), coalesce(s.sorties, 0),
           coalesce(s.tmoney_attendu, 0), coalesce(s.flooz_attendu, 0), coalesce(s.carte_attendue, 0), coalesce(s.total_ventes, 0),
           s.annulee_le, s.annulee_par, s.motif_annulation
    from jsonb_populate_recordset(null::public.clotures_caisse, coalesce(t->'clotures_caisse', '[]')) s on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('clotures_caisse', n);
  update public.sessions_caisse x set cloture_id = s.cloture_id
    from jsonb_populate_recordset(null::public.sessions_caisse, coalesce(t->'sessions_caisse', '[]')) s
    where x.id = s.id and x.cloture_id is null and s.cloture_id is not null
      and exists (select 1 from public.clotures_caisse c where c.id = s.cloture_id);

  insert into public.ventes overriding system value select * from jsonb_populate_recordset(null::public.ventes, coalesce(t->'ventes', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('ventes', n);

  insert into public.lignes_vente select * from jsonb_populate_recordset(null::public.lignes_vente, coalesce(t->'lignes_vente', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('lignes_vente', n);


  insert into public.mouvements_caisse overriding system value
    select * from jsonb_populate_recordset(null::public.mouvements_caisse, coalesce(t->'mouvements_caisse', '[]')) s order by s.id
    on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('mouvements_caisse', n);
  perform setval(pg_get_serial_sequence('public.mouvements_caisse', 'id'), greatest((select max(id) from public.mouvements_caisse), 1));

  insert into public.transferts overriding system value select * from jsonb_populate_recordset(null::public.transferts, coalesce(t->'transferts', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('transferts', n);

  insert into public.lignes_transfert select * from jsonb_populate_recordset(null::public.lignes_transfert, coalesce(t->'lignes_transfert', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('lignes_transfert', n);

  insert into public.receptions select * from jsonb_populate_recordset(null::public.receptions, coalesce(t->'receptions', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('receptions', n);

  -- Les mouvements absents sont rejoués dans l'ordre : le stock se reconstruit seul.
  insert into public.mouvements_stock overriding system value
    select * from jsonb_populate_recordset(null::public.mouvements_stock, coalesce(t->'mouvements_stock', '[]')) s order by s.id
    on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('mouvements_stock', n);
  perform setval(pg_get_serial_sequence('public.mouvements_stock', 'id'), greatest((select max(id) from public.mouvements_stock), 1));
  -- Les lots se reconstruisent seuls : chaque mouvement rejoué repasse par suivre_lots.

  insert into public.inventaires select * from jsonb_populate_recordset(null::public.inventaires, coalesce(t->'inventaires', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('inventaires', n);
  insert into public.lignes_inventaire select * from jsonb_populate_recordset(null::public.lignes_inventaire, coalesce(t->'lignes_inventaire', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('lignes_inventaire', n);

  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values (auth.uid(), 'RESTAURATION', 'sauvegarde', null, null, bilan);
  return bilan;
end $$;

