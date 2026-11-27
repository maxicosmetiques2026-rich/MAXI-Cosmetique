-- =====================================================================
-- 00027 Caisse : moyens de paiement, remises par article, sessions de caisse
-- =====================================================================
-- 1. Une vente se règle en espèces, TMoney, Flooz ou carte, seuls ou mêlés.
--    Le montant remis par le client est noté : la monnaie rendue s'en déduit.
-- 2. Une remise peut porter sur un article ou sur tout le panier ; le plafond
--    du rôle s'applique à la somme des deux.
-- 3. La caisse s'ouvre avec un fond, reçoit des entrées et des retraits,
--    puis se clôture : espèces attendues = fond + ventes en espèces + entrées
--    - retraits - dépenses. Une clôture peut être rouverte par la gérante ou
--    la direction, avec un motif, et tout est inscrit au journal.

-- ---------------------------------------------------------------------
-- 1. Ventes : nouveaux moyens de paiement
-- ---------------------------------------------------------------------
create type public.operateur_mobile as enum ('tmoney', 'flooz');

alter table public.ventes
  add column operateur_mobile public.operateur_mobile,
  add column montant_carte    int not null default 0 check (montant_carte >= 0),
  add column reference_carte  text check (reference_carte ~ '^[A-Za-z0-9.\-]{4,40}$'),
  add column montant_recu     int check (montant_recu >= 0),
  add column session_id       uuid;

alter table public.ventes drop constraint paiement_complet;
alter table public.ventes add constraint paiement_complet
  check (montant_especes + montant_mobile + montant_carte = total);
alter table public.ventes add constraint recu_couvre_especes
  check (montant_recu is null or montant_recu >= montant_especes);
alter table public.ventes add constraint reference_si_carte
  check (montant_carte = 0 or reference_carte is not null);
create unique index ventes_reference_carte_unique on public.ventes (reference_carte) where reference_carte is not null;

-- Remise d'un article (montant total retiré sur la ligne).
alter table public.lignes_vente add column remise int not null default 0 check (remise >= 0);
alter table public.lignes_vente add constraint remise_ligne_bornee check (remise <= quantite * prix_unitaire);

-- ---------------------------------------------------------------------
-- 2. Sessions de caisse et mouvements d'espèces
-- ---------------------------------------------------------------------
create table public.sessions_caisse (
  id              uuid primary key default gen_random_uuid(),
  boutique_id     uuid not null references public.boutiques(id),
  ouverte_par     uuid not null references public.profils(id),
  ouverte_le      timestamptz not null default now(),
  fond_initial    int  not null check (fond_initial between 0 and 100000000),
  note_ouverture  text check (length(note_ouverture) <= 200),
  statut          text not null default 'ouverte' check (statut in ('ouverte', 'cloturee')),
  cloture_id      uuid references public.clotures_caisse(id)
);
-- Une seule caisse ouverte à la fois par boutique.
create unique index une_caisse_ouverte on public.sessions_caisse (boutique_id) where statut = 'ouverte';
create index on public.sessions_caisse (boutique_id, ouverte_le desc);

alter table public.ventes add foreign key (session_id) references public.sessions_caisse(id);
create index on public.ventes (session_id);

alter table public.clotures_caisse
  add column session_id       uuid references public.sessions_caisse(id),
  add column fond_initial     int not null default 0,
  add column ventes_especes   int not null default 0,
  add column entrees          int not null default 0,
  add column sorties          int not null default 0,
  add column tmoney_attendu   int not null default 0,
  add column flooz_attendu    int not null default 0,
  add column carte_attendue   int not null default 0,
  add column total_ventes     int not null default 0,
  add column annulee_le       timestamptz,
  add column annulee_par      uuid references public.profils(id),
  add column motif_annulation text check (length(motif_annulation) <= 200);

create type public.type_mouvement_caisse as enum ('entree', 'retrait', 'depense');

create table public.mouvements_caisse (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references public.sessions_caisse(id),
  boutique_id uuid not null references public.boutiques(id),
  type        public.type_mouvement_caisse not null,
  montant     int  not null check (montant between 1 and 100000000),
  motif       text not null check (length(trim(motif)) between 3 and 200),
  auteur_id   uuid not null references public.profils(id),
  cree_le     timestamptz not null default now()
);
create index on public.mouvements_caisse (session_id);
create trigger mouvements_caisse_inalterables before update or delete on public.mouvements_caisse
  for each row execute function public.interdire_modification();
create trigger mouvements_caisse_pas_de_vidage before truncate on public.mouvements_caisse
  for each statement execute function public.interdire_modification();

alter table public.sessions_caisse   enable row level security;
alter table public.mouvements_caisse enable row level security;

-- La caissière voit l'état de la caisse de sa boutique ; la gérante, la comptable
-- et la direction aussi. Aucune écriture directe : tout passe par les fonctions.
create policy sessions_caisse_lecture on public.sessions_caisse for select to authenticated
  using (public.peut_vendre(boutique_id) or public.peut_voir_finances(boutique_id));
create policy mouvements_caisse_lecture on public.mouvements_caisse for select to authenticated
  using (public.peut_vendre(boutique_id) or public.peut_voir_finances(boutique_id));
grant select on public.sessions_caisse, public.mouvements_caisse to authenticated;

-- Journal : ouverture, réouverture, mouvements, clôtures et leurs annulations.
drop trigger audit on public.clotures_caisse;
create trigger audit after insert or update on public.clotures_caisse   for each row execute function public.journaliser();
create trigger audit after insert or update on public.sessions_caisse   for each row execute function public.journaliser();
create trigger audit after insert           on public.mouvements_caisse for each row execute function public.journaliser();

-- ---------------------------------------------------------------------
-- 3. Encaisser une vente
-- ---------------------------------------------------------------------
-- p_vente : { id, boutique, lignes: [{produit_id, quantite, remise}], remise_panier,
--             especes, mobile, operateur, reference_mobile, carte, reference_carte,
--             recu, realisee_le, client_nom, client_telephone }
create function public.encaisser(p_vente jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.profils; v_existante public.ventes; l jsonb;
  v_id uuid; v_boutique uuid; v_quand timestamptz; v_lignes jsonb;
  v_prix int; v_qte int; v_rem int; v_sous_total int := 0; v_remises int := 0; v_remise_panier int;
  v_total int; v_max_pct int; v_suffixe text;
  v_especes int; v_mobile int; v_carte int; v_recu int;
  v_operateur public.operateur_mobile; v_ref_mobile text; v_ref_carte text; v_session uuid;
begin
  m := public.moi();
  v_id := (p_vente->>'id')::uuid;
  v_boutique := (p_vente->>'boutique')::uuid;
  v_lignes := p_vente->'lignes';
  v_quand := coalesce((p_vente->>'realisee_le')::timestamptz, now());
  if v_id is null or v_boutique is null then raise exception 'Vente incomplète'; end if;
  if m.id is null or not public.peut_vendre(v_boutique) then
    raise exception 'Vous ne pouvez pas vendre dans cette boutique' using errcode = '42501';
  end if;

  -- Une vente renvoyée (réseau coupé, double appui) n'est jamais enregistrée deux fois.
  select * into v_existante from public.ventes where id = v_id;
  if v_existante.id is not null then
    if v_existante.vendeur_id <> m.id then raise exception 'Identifiant de vente déjà utilisé' using errcode = '42501'; end if;
    return jsonb_build_object('id', v_existante.id, 'numero', v_existante.numero, 'total', v_existante.total, 'deja_recue', true);
  end if;

  if v_quand > now() + interval '5 minutes' or v_quand < now() - interval '7 days' then
    raise exception 'Heure de vente incohérente : vérifiez l''heure du téléphone';
  end if;
  if m.role not in ('super_admin','responsable_enseigne') and not public.boutique_ouverte(v_boutique, v_quand) then
    raise exception 'La boutique est fermée à cette heure : vente impossible' using errcode = '42501';
  end if;
  if jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 or jsonb_array_length(v_lignes) > 200 then
    raise exception 'Panier vide ou trop long';
  end if;
  if (select count(distinct x->>'produit_id') from jsonb_array_elements(v_lignes) x) <> jsonb_array_length(v_lignes) then
    raise exception 'Un même produit apparaît sur deux lignes : regroupez-les';
  end if;

  for l in select * from jsonb_array_elements(v_lignes) loop
    v_prix := public.prix_effectif(v_boutique, (l->>'produit_id')::uuid);
    if v_prix is null then raise exception 'Produit inconnu ou non vendu dans cette boutique'; end if;
    v_qte := (l->>'quantite')::int;
    if v_qte is null or v_qte < 1 or v_qte > 10000 then raise exception 'Quantité invalide'; end if;
    v_rem := coalesce((l->>'remise')::int, 0);
    if v_rem < 0 or v_rem > v_prix * v_qte then raise exception 'Remise d''article invalide'; end if;
    v_sous_total := v_sous_total + v_prix * v_qte;
    v_remises := v_remises + v_rem;
  end loop;
  v_remise_panier := coalesce((p_vente->>'remise_panier')::int, 0);
  if v_remise_panier < 0 or v_remises + v_remise_panier > v_sous_total then raise exception 'Remise invalide'; end if;

  -- Plafond de remise du rôle, sur l'ensemble des remises (articles et panier).
  if m.role in ('super_admin','responsable_enseigne') then
    v_max_pct := 100;
  else
    v_suffixe := case when public.role_dans(v_boutique) = 'gerant' then 'gerant' else 'vendeur' end;
    if coalesce((select (valeur #>> '{}')::boolean from public.parametres where cle = 'remise_active_' || v_suffixe), true) then
      select (valeur #>> '{}')::int into v_max_pct from public.parametres where cle = 'remise_max_pct_' || v_suffixe;
    else
      v_max_pct := 0;
    end if;
  end if;
  if v_remises + v_remise_panier > v_sous_total * coalesce(v_max_pct, 0) / 100 then
    raise exception 'Remise supérieure à votre plafond (% %%)', coalesce(v_max_pct, 0);
  end if;
  v_total := v_sous_total - v_remises - v_remise_panier;

  v_especes := coalesce((p_vente->>'especes')::int, 0);
  v_mobile  := coalesce((p_vente->>'mobile')::int, 0);
  v_carte   := coalesce((p_vente->>'carte')::int, 0);
  if v_especes < 0 or v_mobile < 0 or v_carte < 0 then raise exception 'Montant de paiement invalide'; end if;
  if v_especes + v_mobile + v_carte <> v_total then
    raise exception 'Le paiement (% FCFA) ne correspond pas au total (% FCFA)', v_especes + v_mobile + v_carte, v_total;
  end if;

  v_ref_mobile := nullif(trim(p_vente->>'reference_mobile'), '');
  v_operateur := nullif(p_vente->>'operateur', '')::public.operateur_mobile;
  if v_mobile > 0 then
    if v_ref_mobile is null then raise exception 'Saisissez la référence de la transaction Mobile Money'; end if;
    if exists (select 1 from public.ventes where reference_mobile = v_ref_mobile) then
      raise exception 'Cette référence Mobile Money a déjà été utilisée pour une autre vente';
    end if;
  else
    v_ref_mobile := null; v_operateur := null;
  end if;

  v_ref_carte := nullif(trim(p_vente->>'reference_carte'), '');
  if v_carte > 0 then
    if v_ref_carte is null then raise exception 'Saisissez le numéro d''autorisation de la carte'; end if;
    if exists (select 1 from public.ventes where reference_carte = v_ref_carte) then
      raise exception 'Ce numéro d''autorisation de carte a déjà été utilisé';
    end if;
  else
    v_ref_carte := null;
  end if;

  v_recu := (p_vente->>'recu')::int;
  if v_recu is not null and v_recu < v_especes then
    raise exception 'Le montant remis (% FCFA) ne couvre pas la part en espèces (% FCFA)', v_recu, v_especes;
  end if;
  if v_recu is null and v_especes > 0 then v_recu := v_especes; end if;

  -- La vente se rattache à la caisse ouverte de la boutique, s'il y en a une.
  select id into v_session from public.sessions_caisse where boutique_id = v_boutique and statut = 'ouverte';

  insert into public.ventes (id, boutique_id, vendeur_id, sous_total, remise, total,
                             montant_especes, montant_mobile, reference_mobile, operateur_mobile,
                             montant_carte, reference_carte, montant_recu, session_id,
                             realisee_le, client_nom, client_telephone)
  values (v_id, v_boutique, m.id, v_sous_total, v_remises + v_remise_panier, v_total,
          v_especes, v_mobile, v_ref_mobile, v_operateur, v_carte, v_ref_carte, v_recu, v_session,
          v_quand, nullif(left(trim(p_vente->>'client_nom'), 80), ''), nullif(left(trim(p_vente->>'client_telephone'), 30), ''));

  for l in select * from jsonb_array_elements(v_lignes) loop
    insert into public.lignes_vente (vente_id, produit_id, quantite, prix_unitaire, remise)
    values (v_id, (l->>'produit_id')::uuid, (l->>'quantite')::int,
            public.prix_effectif(v_boutique, (l->>'produit_id')::uuid), coalesce((l->>'remise')::int, 0));
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, auteur_id)
    values (v_boutique, (l->>'produit_id')::uuid, 'vente', -(l->>'quantite')::int, v_id, m.id);
  end loop;

  return jsonb_build_object('id', v_id, 'numero', (select numero from public.ventes where id = v_id),
                            'total', v_total, 'monnaie', coalesce(v_recu, 0) - v_especes, 'deja_recue', false);
end $$;

-- L'ancienne entrée reste valable (formulaire de vente du stock, ventes directes
-- des magasins) : elle passe désormais par encaisser, un seul chemin de vente.
create or replace function public.enregistrer_vente(
  p_id uuid, p_boutique uuid, p_lignes jsonb, p_remise int,
  p_especes int, p_mobile int, p_reference_mobile text, p_realisee_le timestamptz,
  p_client_nom text default null, p_client_telephone text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(p_lignes) <> 'array' then raise exception 'Panier vide ou trop long'; end if;
  return public.encaisser(jsonb_build_object(
    'id', p_id, 'boutique', p_boutique,
    'lignes', (select coalesce(jsonb_agg(jsonb_build_object('produit_id', pid, 'quantite', q)), '[]'::jsonb)
                 from (select x->>'produit_id' as pid, sum((x->>'quantite')::int) as q
                         from jsonb_array_elements(p_lignes) x group by 1) g),
    'remise_panier', coalesce(p_remise, 0), 'especes', coalesce(p_especes, 0), 'mobile', coalesce(p_mobile, 0),
    'reference_mobile', p_reference_mobile, 'realisee_le', p_realisee_le,
    'client_nom', p_client_nom, 'client_telephone', p_client_telephone));
end $$;

-- ---------------------------------------------------------------------
-- 4. Ouvrir, alimenter, clôturer, rouvrir la caisse
-- ---------------------------------------------------------------------
create function public.ouvrir_caisse(p_boutique uuid, p_fond int, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.peut_vendre(p_boutique) then
    raise exception 'Vous ne pouvez pas ouvrir la caisse de cette boutique' using errcode = '42501';
  end if;
  if p_fond is null or p_fond < 0 or p_fond > 100000000 then raise exception 'Fond de caisse invalide'; end if;
  perform pg_advisory_xact_lock(hashtext('cloture:' || p_boutique::text));
  if exists (select 1 from public.sessions_caisse where boutique_id = p_boutique and statut = 'ouverte') then
    raise exception 'La caisse de cette boutique est déjà ouverte';
  end if;
  insert into public.sessions_caisse (boutique_id, ouverte_par, fond_initial, note_ouverture)
  values (p_boutique, (select auth.uid()), p_fond, nullif(left(trim(p_note), 200), ''))
  returning id into v_id;
  return v_id;
end $$;

-- Totaux de la caisse ouverte (ou de la session donnée).
create function public.etat_caisse(p_boutique uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.sessions_caisse; r jsonb; v_esp int; v_ent int; v_ret int; v_dep int;
begin
  if not (public.peut_vendre(p_boutique) or public.peut_voir_finances(p_boutique)) then
    raise exception 'Accès refusé à la caisse de cette boutique' using errcode = '42501';
  end if;
  select * into s from public.sessions_caisse where boutique_id = p_boutique and statut = 'ouverte';
  if s.id is null then
    return jsonb_build_object('ouverte', false);
  end if;
  select coalesce(sum(montant) filter (where type = 'entree'), 0),
         coalesce(sum(montant) filter (where type = 'retrait'), 0),
         coalesce(sum(montant) filter (where type = 'depense'), 0)
    into v_ent, v_ret, v_dep
    from public.mouvements_caisse where session_id = s.id;
  select jsonb_build_object(
           'nb_ventes', count(*),
           'total', coalesce(sum(total), 0),
           'especes', coalesce(sum(montant_especes), 0),
           'tmoney', coalesce(sum(montant_mobile) filter (where operateur_mobile = 'tmoney'), 0),
           'flooz', coalesce(sum(montant_mobile) filter (where operateur_mobile = 'flooz'), 0),
           'mobile_autre', coalesce(sum(montant_mobile) filter (where operateur_mobile is null), 0),
           'carte', coalesce(sum(montant_carte), 0),
           'remises', coalesce(sum(remise), 0)),
         coalesce(sum(montant_especes), 0)
    into r, v_esp
    from public.ventes where session_id = s.id and statut = 'validee';
  return r || jsonb_build_object(
    'ouverte', true, 'session', s.id, 'ouverte_le', s.ouverte_le, 'ouverte_par', s.ouverte_par,
    'ouverte_par_nom', (select nom_complet from public.profils where id = s.ouverte_par),
    'fond', s.fond_initial, 'entrees', v_ent, 'retraits', v_ret, 'depenses', v_dep,
    'especes_attendues', s.fond_initial + v_esp + v_ent - v_ret - v_dep);
end $$;

create function public.mouvement_caisse(p_boutique uuid, p_type public.type_mouvement_caisse, p_montant int, p_motif text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare s public.sessions_caisse; v_id bigint; v_dispo int;
begin
  -- Une caissière peut ajouter des espèces ; seules la gérante et la direction en sortent.
  if p_type = 'entree' then
    if not public.peut_vendre(p_boutique) then raise exception 'Accès refusé à la caisse' using errcode = '42501'; end if;
  elsif not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seule la gérante sort de l''argent de la caisse' using errcode = '42501';
  end if;
  if p_montant is null or p_montant < 1 then raise exception 'Montant invalide'; end if;
  if coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Motif obligatoire'; end if;
  perform pg_advisory_xact_lock(hashtext('cloture:' || p_boutique::text));
  select * into s from public.sessions_caisse where boutique_id = p_boutique and statut = 'ouverte';
  if s.id is null then raise exception 'La caisse est fermée : ouvrez-la d''abord'; end if;
  if p_type <> 'entree' then
    v_dispo := (public.etat_caisse(p_boutique)->>'especes_attendues')::int;
    if p_montant > v_dispo then
      raise exception 'Il n''y a que % FCFA en espèces dans la caisse', v_dispo;
    end if;
  end if;
  insert into public.mouvements_caisse (session_id, boutique_id, type, montant, motif, auteur_id)
  values (s.id, p_boutique, p_type, p_montant, trim(p_motif), (select auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- Clôture : rattache les ventes non clôturées, calcule l'attendu, enregistre l'écart.
create or replace function public.cloturer_caisse(p_boutique uuid, p_especes_comptees int, p_commentaire text default null)
returns public.clotures_caisse language plpgsql security definer set search_path = '' as $$
declare c public.clotures_caisse; s public.sessions_caisse; v_ent int := 0; v_sor int := 0;
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seule la gérante clôture la caisse' using errcode = '42501';
  end if;
  if p_especes_comptees is null or p_especes_comptees < 0 then raise exception 'Montant compté invalide'; end if;
  perform pg_advisory_xact_lock(hashtext('cloture:' || p_boutique::text));
  select * into s from public.sessions_caisse where boutique_id = p_boutique and statut = 'ouverte' for update;
  if s.id is not null then
    select coalesce(sum(montant) filter (where type = 'entree'), 0),
           coalesce(sum(montant) filter (where type <> 'entree'), 0)
      into v_ent, v_sor from public.mouvements_caisse where session_id = s.id;
  end if;
  insert into public.clotures_caisse (boutique_id, cloturee_par, nb_ventes, especes_attendues, especes_comptees, mobile_attendu,
                                      commentaire, session_id, fond_initial, ventes_especes, entrees, sorties,
                                      tmoney_attendu, flooz_attendu, carte_attendue, total_ventes)
  select p_boutique, (select auth.uid()), count(*),
         coalesce(s.fond_initial, 0) + coalesce(sum(montant_especes), 0) + v_ent - v_sor,
         p_especes_comptees, coalesce(sum(montant_mobile), 0), nullif(left(trim(p_commentaire), 300), ''),
         s.id, coalesce(s.fond_initial, 0), coalesce(sum(montant_especes), 0), v_ent, v_sor,
         coalesce(sum(montant_mobile) filter (where operateur_mobile = 'tmoney'), 0),
         coalesce(sum(montant_mobile) filter (where operateur_mobile = 'flooz'), 0),
         coalesce(sum(montant_carte), 0), coalesce(sum(total), 0)
    from public.ventes
   where boutique_id = p_boutique and cloture_id is null and statut = 'validee'
  returning * into c;
  update public.ventes set cloture_id = c.id where boutique_id = p_boutique and cloture_id is null;
  if s.id is not null then
    update public.sessions_caisse set statut = 'cloturee', cloture_id = c.id where id = s.id;
  end if;
  return c;
end $$;

-- Réouverture : la dernière clôture d'une boutique est annulée (motif obligatoire),
-- ses ventes redeviennent modifiables et la session repart.
create function public.rouvrir_caisse(p_cloture uuid, p_motif text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.clotures_caisse;
begin
  select * into c from public.clotures_caisse where id = p_cloture;
  if c.id is null or not public.peut_gerer_boutique(c.boutique_id) then
    raise exception 'Seules la gérante et la direction rouvrent une caisse' using errcode = '42501';
  end if;
  if coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Motif obligatoire'; end if;
  perform pg_advisory_xact_lock(hashtext('cloture:' || c.boutique_id::text));
  if c.annulee_le is not null then raise exception 'Cette clôture a déjà été rouverte'; end if;
  if c.session_id is null then raise exception 'Cette clôture ne vient pas d''une caisse ouverte : elle ne se rouvre pas'; end if;
  if exists (select 1 from public.clotures_caisse x where x.boutique_id = c.boutique_id and x.annulee_le is null and x.cloturee_le > c.cloturee_le) then
    raise exception 'Seule la dernière clôture peut être rouverte';
  end if;
  if exists (select 1 from public.sessions_caisse where boutique_id = c.boutique_id and statut = 'ouverte') then
    raise exception 'Une caisse est déjà ouverte dans cette boutique';
  end if;
  update public.clotures_caisse set annulee_le = now(), annulee_par = (select auth.uid()), motif_annulation = left(trim(p_motif), 200)
   where id = c.id;
  update public.ventes set cloture_id = null where cloture_id = c.id;
  update public.sessions_caisse set statut = 'ouverte', cloture_id = null where id = c.session_id;
  return c.session_id;
end $$;

revoke execute on function public.encaisser(jsonb), public.ouvrir_caisse(uuid, int, text), public.etat_caisse(uuid),
  public.mouvement_caisse(uuid, public.type_mouvement_caisse, int, text), public.rouvrir_caisse(uuid, text) from public, anon;
grant execute on function public.encaisser(jsonb), public.ouvrir_caisse(uuid, int, text), public.etat_caisse(uuid),
  public.mouvement_caisse(uuid, public.type_mouvement_caisse, int, text), public.rouvrir_caisse(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Sauvegarde : les sessions et mouvements de caisse en font partie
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

  -- Les mouvements absents sont rejoués dans l'ordre : le stock se reconstruit seul.
  insert into public.mouvements_stock overriding system value
    select * from jsonb_populate_recordset(null::public.mouvements_stock, coalesce(t->'mouvements_stock', '[]')) s order by s.id
    on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('mouvements_stock', n);
  perform setval(pg_get_serial_sequence('public.mouvements_stock', 'id'), greatest((select max(id) from public.mouvements_stock), 1));

  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values (auth.uid(), 'RESTAURATION', 'sauvegarde', null, null, bilan);
  return bilan;
end $$;

