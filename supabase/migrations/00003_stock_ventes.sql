-- =====================================================================
-- 00003 Stock (registre de mouvements), ventes, clôture de caisse
-- =====================================================================
-- Le stock n'est JAMAIS modifié directement. On enregistre des mouvements,
-- et la table stocks est tenue à jour par un déclencheur. Les mouvements
-- sont inaltérables : ni modification, ni suppression, même par la direction.
-- Une erreur se corrige par un mouvement inverse, qui laisse une trace.

create type public.type_mouvement as enum (
  'reception',          -- livraison fournisseur  (+)
  'vente',              -- (-)
  'annulation_vente',   -- (+)
  'transfert_sortie',   -- (-)
  'transfert_entree',   -- (+)
  'inventaire',         -- écart d'inventaire (+/-)
  'perte'               -- casse, vol, péremption (-)
);

create table public.stocks (
  boutique_id   uuid not null references public.boutiques(id),
  produit_id    uuid not null references public.produits(id),
  quantite      int  not null default 0,
  seuil_alerte  int  not null default 0 check (seuil_alerte >= 0),
  maj_le        timestamptz not null default now(),
  primary key (boutique_id, produit_id)
);
create index on public.stocks (produit_id);

create table public.mouvements_stock (
  id           bigint generated always as identity primary key,
  boutique_id  uuid not null references public.boutiques(id),
  produit_id   uuid not null references public.produits(id),
  type         public.type_mouvement not null,
  quantite     int  not null check (quantite <> 0),
  reference    uuid,                 -- vente, transfert ou réception d'origine
  motif        text check (length(motif) <= 200),
  auteur_id    uuid not null references public.profils(id),
  cree_le      timestamptz not null default now(),
  constraint signe_coherent check (
       (type in ('reception','annulation_vente','transfert_entree') and quantite > 0)
    or (type in ('vente','transfert_sortie','perte') and quantite < 0)
    or  type = 'inventaire')
);
create index on public.mouvements_stock (boutique_id, cree_le desc);
create index on public.mouvements_stock (produit_id);
create index on public.mouvements_stock (reference);

create function public.appliquer_mouvement() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.stocks (boutique_id, produit_id, quantite)
  values (new.boutique_id, new.produit_id, new.quantite)
  on conflict (boutique_id, produit_id)
  do update set quantite = public.stocks.quantite + excluded.quantite, maj_le = now();
  return new;
end $$;
create trigger mouvement_applique after insert on public.mouvements_stock
  for each row execute function public.appliquer_mouvement();

create function public.interdire_modification() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Cette table est un registre : on ne modifie ni ne supprime une ligne (%).', tg_table_name;
end $$;
create trigger mouvements_inalterables before update or delete on public.mouvements_stock
  for each row execute function public.interdire_modification();
create trigger mouvements_pas_de_vidage before truncate on public.mouvements_stock
  for each statement execute function public.interdire_modification();

-- ---------------------------------------------------------------------
-- Ventes
-- ---------------------------------------------------------------------
create type public.statut_vente as enum ('validee','annulee');

create table public.ventes (
  id                  uuid primary key,            -- généré par le téléphone : rend l'envoi rejouable sans doublon
  numero              bigint generated always as identity unique,
  boutique_id         uuid not null references public.boutiques(id),
  vendeur_id          uuid not null references public.profils(id),
  sous_total          int  not null check (sous_total >= 0),
  remise              int  not null default 0 check (remise >= 0),
  total               int  not null check (total >= 0),
  montant_especes     int  not null default 0 check (montant_especes >= 0),
  montant_mobile      int  not null default 0 check (montant_mobile >= 0),
  reference_mobile    text check (reference_mobile ~ '^[A-Za-z0-9.\-]{4,40}$'),
  statut              public.statut_vente not null default 'validee',
  realisee_le         timestamptz not null,          -- heure sur le téléphone (vente hors connexion)
  recue_le            timestamptz not null default now(),
  annulee_par         uuid references public.profils(id),
  motif_annulation    text check (length(motif_annulation) <= 200),
  cloture_id          uuid,
  constraint paiement_complet check (montant_especes + montant_mobile = total),
  constraint reference_si_mobile check (montant_mobile = 0 or reference_mobile is not null),
  constraint total_coherent check (total = sous_total - remise)
);
create index on public.ventes (boutique_id, realisee_le desc);
create index on public.ventes (vendeur_id, realisee_le desc);
create unique index ventes_reference_mobile_unique on public.ventes (reference_mobile) where reference_mobile is not null;

create table public.lignes_vente (
  vente_id       uuid not null references public.ventes(id),
  produit_id     uuid not null references public.produits(id),
  quantite       int  not null check (quantite between 1 and 10000),
  prix_unitaire  int  not null check (prix_unitaire >= 0),  -- prix figé au moment de la vente
  primary key (vente_id, produit_id)
);

create table public.clotures_caisse (
  id                 uuid primary key default gen_random_uuid(),
  boutique_id        uuid not null references public.boutiques(id),
  cloturee_par       uuid not null references public.profils(id),
  cloturee_le        timestamptz not null default now(),
  nb_ventes          int not null,
  especes_attendues  int not null,
  especes_comptees   int not null check (especes_comptees >= 0),
  mobile_attendu     int not null,
  ecart_especes      int generated always as (especes_comptees - especes_attendues) stored,
  commentaire        text check (length(commentaire) <= 300)
);
alter table public.ventes add foreign key (cloture_id) references public.clotures_caisse(id);

-- ---------------------------------------------------------------------
-- RLS : lecture selon le périmètre, aucune écriture directe
-- ---------------------------------------------------------------------
alter table public.stocks           enable row level security;
alter table public.mouvements_stock enable row level security;
alter table public.ventes           enable row level security;
alter table public.lignes_vente     enable row level security;
alter table public.clotures_caisse  enable row level security;

-- Les quantités en stock sont visibles par toute l'équipe : « la boutique
-- Marché en a 6 » sert à proposer un transfert.
create policy stocks_lecture on public.stocks for select to authenticated using (public.est_actif());

create policy mouvements_lecture on public.mouvements_stock for select to authenticated
  using (public.peut_voir_boutique(boutique_id));

-- Un vendeur voit ses propres ventes ; gérant et au-dessus voient toute la boutique.
create policy ventes_lecture on public.ventes for select to authenticated
  using (vendeur_id = (select auth.uid()) and public.est_actif()
         or public.peut_gerer_boutique(boutique_id));
create policy lignes_lecture on public.lignes_vente for select to authenticated
  using (exists (select 1 from public.ventes v where v.id = vente_id));   -- hérite de la policy ventes

create policy clotures_lecture on public.clotures_caisse for select to authenticated
  using (public.peut_gerer_boutique(boutique_id));

grant select on public.stocks, public.mouvements_stock, public.ventes, public.lignes_vente, public.clotures_caisse to authenticated;

-- ---------------------------------------------------------------------
-- RPC
-- ---------------------------------------------------------------------

-- Lignes attendues : [{"produit_id": "...", "quantite": 3}, ...]
create function public.receptionner(p_boutique uuid, p_lignes jsonb, p_motif text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_ref uuid := gen_random_uuid(); l jsonb;
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seul le gérant peut enregistrer une réception' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then
    raise exception 'Aucune ligne à réceptionner';
  end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    if (l->>'quantite')::int <= 0 then raise exception 'Quantité invalide'; end if;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
    values (p_boutique, (l->>'produit_id')::uuid, 'reception', (l->>'quantite')::int, v_ref, p_motif, (select auth.uid()));
  end loop;
  return v_ref;
end $$;

-- Inventaire : on donne la quantité COMPTÉE, la base calcule l'écart.
create function public.inventorier(p_boutique uuid, p_lignes jsonb, p_motif text default 'Inventaire')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_ref uuid := gen_random_uuid(); l jsonb; v_actuel int; v_compte int;
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seul le gérant peut valider un inventaire' using errcode = '42501';
  end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    v_compte := (l->>'quantite_comptee')::int;
    if v_compte < 0 then raise exception 'Quantité comptée invalide'; end if;
    select quantite into v_actuel from public.stocks
     where boutique_id = p_boutique and produit_id = (l->>'produit_id')::uuid for update;
    if coalesce(v_actuel, 0) <> v_compte then
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (p_boutique, (l->>'produit_id')::uuid, 'inventaire', v_compte - coalesce(v_actuel, 0), v_ref, p_motif, (select auth.uid()));
    end if;
  end loop;
  return v_ref;
end $$;

create function public.declarer_perte(p_boutique uuid, p_produit uuid, p_quantite int, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seul le gérant peut déclarer une perte' using errcode = '42501';
  end if;
  if p_quantite <= 0 or coalesce(trim(p_motif), '') = '' then
    raise exception 'Quantité et motif obligatoires';
  end if;
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, motif, auteur_id)
  values (p_boutique, p_produit, 'perte', -p_quantite, trim(p_motif), (select auth.uid()));
end $$;

create function public.definir_seuil(p_boutique uuid, p_produit uuid, p_seuil int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seul le gérant fixe les seuils' using errcode = '42501';
  end if;
  insert into public.stocks (boutique_id, produit_id, seuil_alerte) values (p_boutique, p_produit, p_seuil)
  on conflict (boutique_id, produit_id) do update set seuil_alerte = excluded.seuil_alerte;
end $$;

-- Enregistrer une vente.
-- * Les PRIX viennent de la base, jamais du téléphone : on ne peut pas vendre moins cher en trafiquant l'app.
-- * La remise est plafonnée selon le rôle (table parametres).
-- * L'id est fourni par le téléphone : renvoyer deux fois la même vente (réseau coupé) ne crée pas de doublon.
-- * Une vente n'est jamais bloquée par un stock à zéro : le produit est physiquement dans la main du client.
--   Un stock négatif signale une erreur de saisie, visible au tableau de bord.
-- Lignes : [{"produit_id": "...", "quantite": 2}, ...]
create function public.enregistrer_vente(
  p_id uuid, p_boutique uuid, p_lignes jsonb, p_remise int,
  p_especes int, p_mobile int, p_reference_mobile text, p_realisee_le timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.profils; v_existante public.ventes; l jsonb;
  v_prix int; v_qte int; v_sous_total int := 0; v_total int; v_max_pct int;
begin
  m := public.moi();
  if m.id is null or not public.travaille_dans(p_boutique) then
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
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 or jsonb_array_length(p_lignes) > 200 then
    raise exception 'Panier vide ou trop long';
  end if;

  for l in select * from jsonb_array_elements(p_lignes) loop
    select prix_vente into v_prix from public.produits where id = (l->>'produit_id')::uuid and actif;
    if v_prix is null then raise exception 'Produit inconnu ou retiré de la vente'; end if;
    v_qte := (l->>'quantite')::int;
    if v_qte is null or v_qte < 1 then raise exception 'Quantité invalide'; end if;
    v_sous_total := v_sous_total + v_prix * v_qte;
  end loop;

  select (valeur #>> '{}')::int into v_max_pct from public.parametres
   where cle = case when m.role = 'vendeur' then 'remise_max_pct_vendeur' else 'remise_max_pct_gerant' end;
  if m.role in ('super_admin','responsable_enseigne') then v_max_pct := 100; end if;
  if coalesce(p_remise, 0) < 0 or coalesce(p_remise, 0) > v_sous_total * coalesce(v_max_pct, 0) / 100 then
    raise exception 'Remise supérieure à votre plafond (% %%)', coalesce(v_max_pct, 0);
  end if;
  v_total := v_sous_total - coalesce(p_remise, 0);

  if coalesce(p_especes, 0) + coalesce(p_mobile, 0) <> v_total then
    raise exception 'Le paiement (% FCFA) ne correspond pas au total (% FCFA)', coalesce(p_especes,0) + coalesce(p_mobile,0), v_total;
  end if;
  -- Contre la fraude « paiement Mobile Money inventé » : la référence de la
  -- transaction est obligatoire et ne peut servir qu'une fois.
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
    select p_id, pr.id, (l->>'quantite')::int, pr.prix_vente from public.produits pr where pr.id = (l->>'produit_id')::uuid
    on conflict (vente_id, produit_id) do update set quantite = public.lignes_vente.quantite + excluded.quantite;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, auteur_id)
    values (p_boutique, (l->>'produit_id')::uuid, 'vente', -(l->>'quantite')::int, p_id, m.id);
  end loop;

  return jsonb_build_object('id', p_id, 'numero', (select numero from public.ventes where id = p_id),
                            'total', v_total, 'deja_recue', false);
end $$;

-- Annuler une vente : gérant et au-dessus uniquement, avec motif, avant la clôture de caisse.
create function public.annuler_vente(p_vente uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.ventes;
begin
  select * into v from public.ventes where id = p_vente for update;
  if v.id is null or not public.peut_gerer_boutique(v.boutique_id) then
    raise exception 'Seul le gérant peut annuler une vente' using errcode = '42501';
  end if;
  if v.statut = 'annulee' then raise exception 'Vente déjà annulée'; end if;
  if v.cloture_id is not null then raise exception 'La caisse est déjà clôturée pour cette vente'; end if;
  if coalesce(trim(p_motif), '') = '' then raise exception 'Motif obligatoire'; end if;

  update public.ventes set statut = 'annulee', annulee_par = (select auth.uid()), motif_annulation = trim(p_motif)
   where id = p_vente;
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
  select v.boutique_id, lv.produit_id, 'annulation_vente', lv.quantite, v.id, trim(p_motif), (select auth.uid())
    from public.lignes_vente lv where lv.vente_id = v.id;
end $$;

-- Clôture : rattache toutes les ventes non clôturées de la boutique, calcule l'attendu, enregistre l'écart.
create function public.cloturer_caisse(p_boutique uuid, p_especes_comptees int, p_commentaire text default null)
returns public.clotures_caisse language plpgsql security definer set search_path = '' as $$
declare c public.clotures_caisse;
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seul le gérant clôture la caisse' using errcode = '42501';
  end if;
  -- Deux clôtures simultanées de la même boutique s'attendent l'une l'autre.
  perform pg_advisory_xact_lock(hashtext('cloture:' || p_boutique::text));
  insert into public.clotures_caisse (boutique_id, cloturee_par, nb_ventes, especes_attendues, especes_comptees, mobile_attendu, commentaire)
  select p_boutique, (select auth.uid()), count(*),
         coalesce(sum(montant_especes), 0), p_especes_comptees, coalesce(sum(montant_mobile), 0), p_commentaire
    from public.ventes
   where boutique_id = p_boutique and cloture_id is null and statut = 'validee'
  returning * into c;
  update public.ventes set cloture_id = c.id where boutique_id = p_boutique and cloture_id is null;
  return c;
end $$;

-- Recherche de stock dans toutes les boutiques pour un produit.
create function public.stock_partout(p_produit uuid)
returns table (boutique_id uuid, boutique text, quantite int)
language sql stable security invoker set search_path = '' as $$
  select b.id, b.nom, coalesce(s.quantite, 0)
    from public.boutiques b
    left join public.stocks s on s.boutique_id = b.id and s.produit_id = p_produit
   where b.actif
   order by coalesce(s.quantite, 0) desc
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
