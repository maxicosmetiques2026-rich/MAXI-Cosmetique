-- Deux nouveaux modules, sur le modèle de la plateforme de La Termitière, adaptés à MAXI.
--
-- E-DÉPENSES, le centre de contrôle financier du groupe :
--   * comptes de trésorerie (caisses, banques, Mobile Money) et leur registre de
--     mouvements, inaltérable : dépôts, retraits, virements, recettes, dépenses, salaires ;
--   * dépenses avec circuit d'autorisation (demandée → approuvée → payée, ou refusée) ;
--   * factures fournisseurs, payées en une ou plusieurs fois ;
--   * budgets mensuels, par boutique ou pour le groupe.
--
-- RESSOURCES HUMAINES :
--   * employés (fiche, poste, lieu de travail, contrat, salaire de base) ;
--   * présences du jour, congés, avances sur salaire ;
--   * paie mensuelle : un bulletin par employé, payé depuis un compte de trésorerie.
--
-- Règles de sécurité :
--   * la Directrice voit et décide tout ;
--   * une gérante (ou la comptable) voit les dépenses, factures et budgets de SES boutiques
--     et peut demander une dépense ; elle n'approuve ni ne paie ;
--   * une gérante voit l'équipe de ses boutiques (sans les salaires), pointe les présences
--     et demande congés et avances ; la paie et les salaires restent à la Directrice ;
--   * aucune écriture directe sur les tables : tout passe par des fonctions qui vérifient
--     les droits ; les registres d'argent ne se modifient ni ne s'effacent.

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
create type public.type_compte as enum ('caisse', 'banque', 'mobile');
create type public.nature_mouvement as enum ('depot', 'retrait', 'virement', 'recette', 'depense', 'salaire', 'avance', 'ouverture');
create type public.mode_paiement as enum ('especes', 'mobile', 'virement', 'cheque');
create type public.statut_depense as enum ('en_attente', 'approuvee', 'payee', 'refusee');
create type public.type_contrat as enum ('cdi', 'cdd', 'stage', 'journalier', 'prestataire');
create type public.statut_presence as enum ('present', 'retard', 'absent', 'conge', 'repos');
create type public.type_conge as enum ('annuel', 'maladie', 'maternite', 'sans_solde', 'autre');
create type public.statut_demande as enum ('en_attente', 'approuvee', 'refusee');
create type public.statut_avance as enum ('en_attente', 'approuvee', 'refusee', 'versee', 'remboursee');
create type public.statut_bulletin as enum ('brouillon', 'paye');

-- Les Directrices actives (destinataires des demandes).
create function public.directrices() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(id), '{}') from public.profils where role = 'super_admin' and actif
$$;

-- ---------------------------------------------------------------------
-- E-DÉPENSES : trésorerie
-- ---------------------------------------------------------------------
create table public.comptes_tresorerie (
  id           uuid primary key default gen_random_uuid(),
  nom          text not null check (length(trim(nom)) between 2 and 80),
  type         public.type_compte not null,
  boutique_id  uuid references public.boutiques(id),      -- caisse d'une boutique, sinon compte du groupe
  etablissement text check (length(etablissement) <= 80), -- banque ou opérateur
  reference    text check (length(reference) <= 40),      -- quatre derniers chiffres, numéro marchand…
  actif        boolean not null default true,
  cree_le      timestamptz not null default now()
);

create table public.mouvements_tresorerie (
  id           bigint generated always as identity primary key,
  compte_id    uuid not null references public.comptes_tresorerie(id),
  nature       public.nature_mouvement not null,
  montant      bigint not null check (montant <> 0),        -- positif = entrée, négatif = sortie
  libelle      text not null check (length(trim(libelle)) between 2 and 200),
  reference    text check (length(reference) <= 80),        -- bordereau, numéro de chèque…
  lien_id      uuid,                                         -- dépense, bulletin, avance, virement
  date_operation date not null default current_date,
  auteur_id    uuid not null references public.profils(id),
  cree_le      timestamptz not null default now()
);
create index on public.mouvements_tresorerie (compte_id, date_operation desc);
create index on public.mouvements_tresorerie (lien_id);
create trigger tresorerie_inalterable before update or delete on public.mouvements_tresorerie
  for each row execute function public.interdire_modification();
create trigger tresorerie_pas_de_vidage before truncate on public.mouvements_tresorerie
  for each statement execute function public.interdire_modification();

create function public.solde_compte(p_compte uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(montant), 0)::bigint from public.mouvements_tresorerie where compte_id = p_compte
$$;

-- ---------------------------------------------------------------------
-- E-DÉPENSES : factures, dépenses, budgets
-- ---------------------------------------------------------------------
create table public.factures (
  id            uuid primary key default gen_random_uuid(),
  fournisseur   text not null check (length(trim(fournisseur)) between 2 and 120),
  numero        text check (length(numero) <= 60),
  objet         text check (length(objet) <= 200),
  boutique_id   uuid references public.boutiques(id),
  categorie     text not null default 'fournitures' check (length(categorie) <= 40),
  montant       bigint not null check (montant > 0),
  date_facture  date not null default current_date,
  echeance      date,
  annulee       boolean not null default false,
  cree_par      uuid not null references public.profils(id),
  cree_le       timestamptz not null default now()
);
create index on public.factures (boutique_id, date_facture desc);

create table public.depenses (
  id            uuid primary key default gen_random_uuid(),
  numero        bigint generated always as identity unique,
  boutique_id   uuid references public.boutiques(id),       -- null = dépense du groupe
  facture_id    uuid references public.factures(id),
  categorie     text not null check (length(categorie) between 2 and 40),
  libelle       text not null check (length(trim(libelle)) between 2 and 200),
  beneficiaire  text check (length(beneficiaire) <= 120),
  montant       bigint not null check (montant > 0),
  mode          public.mode_paiement not null default 'especes',
  date_depense  date not null default current_date,
  statut        public.statut_depense not null default 'en_attente',
  compte_id     uuid references public.comptes_tresorerie(id),
  demande_par   uuid not null references public.profils(id),
  decide_par    uuid references public.profils(id),
  decide_le     timestamptz,
  paye_par      uuid references public.profils(id),
  paye_le       timestamptz,
  motif_refus   text check (length(motif_refus) <= 300),
  note          text check (length(note) <= 300),
  cree_le       timestamptz not null default now()
);
create index on public.depenses (boutique_id, date_depense desc);
create index on public.depenses (statut);
create index on public.depenses (facture_id);

create table public.budgets (
  id           uuid primary key default gen_random_uuid(),
  mois         date not null check (extract(day from mois) = 1),
  boutique_id  uuid references public.boutiques(id),        -- null = budget du groupe
  montant      bigint not null check (montant >= 0),
  maj_le       timestamptz not null default now()
);
create unique index budgets_un_par_lieu on public.budgets (mois, coalesce(boutique_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ---------------------------------------------------------------------
-- RESSOURCES HUMAINES
-- ---------------------------------------------------------------------
create table public.employes (
  id             uuid primary key default gen_random_uuid(),
  nom            text not null check (length(trim(nom)) between 2 and 80),
  prenom         text check (length(prenom) <= 80),
  telephone      text check (length(telephone) <= 30),
  poste          text not null check (length(trim(poste)) between 2 and 80),
  boutique_id    uuid references public.boutiques(id),     -- lieu de travail ; null = siège
  profil_id      uuid unique references public.profils(id), -- compte dans l'application, s'il en a un
  type_contrat   public.type_contrat not null default 'cdi',
  date_embauche  date not null default current_date,
  fin_contrat    date,
  salaire_base   bigint not null default 0 check (salaire_base >= 0),
  actif          boolean not null default true,
  sortie_le      date,
  note           text check (length(note) <= 300),
  cree_le        timestamptz not null default now(),
  check (fin_contrat is null or fin_contrat >= date_embauche)
);
create index on public.employes (boutique_id);

create table public.presences (
  employe_id  uuid not null references public.employes(id),
  jour        date not null,
  statut      public.statut_presence not null,
  arrivee     time,
  note        text check (length(note) <= 200),
  saisi_par   uuid not null references public.profils(id),
  maj_le      timestamptz not null default now(),
  primary key (employe_id, jour)
);
create index on public.presences (jour);

create table public.conges (
  id           uuid primary key default gen_random_uuid(),
  employe_id   uuid not null references public.employes(id),
  type         public.type_conge not null default 'annuel',
  debut        date not null,
  fin          date not null,
  motif        text check (length(motif) <= 300),
  statut       public.statut_demande not null default 'en_attente',
  demande_par  uuid not null references public.profils(id),
  decide_par   uuid references public.profils(id),
  decide_le    timestamptz,
  cree_le      timestamptz not null default now(),
  check (fin >= debut and fin - debut <= 180)
);
create index on public.conges (employe_id, debut desc);

create table public.avances (
  id           uuid primary key default gen_random_uuid(),
  employe_id   uuid not null references public.employes(id),
  montant      bigint not null check (montant > 0),
  motif        text check (length(motif) <= 300),
  statut       public.statut_avance not null default 'en_attente',
  demande_par  uuid not null references public.profils(id),
  decide_par   uuid references public.profils(id),
  decide_le    timestamptz,
  compte_id    uuid references public.comptes_tresorerie(id),
  versee_le    timestamptz,
  bulletin_id  uuid,
  cree_le      timestamptz not null default now()
);
create index on public.avances (employe_id, statut);

create table public.bulletins (
  id            uuid primary key default gen_random_uuid(),
  employe_id    uuid not null references public.employes(id),
  mois          date not null check (extract(day from mois) = 1),
  salaire_base  bigint not null check (salaire_base >= 0),
  primes        bigint not null default 0 check (primes >= 0),
  retenues      bigint not null default 0 check (retenues >= 0),
  avances       bigint not null default 0 check (avances >= 0),
  net           bigint generated always as (salaire_base + primes - retenues - avances) stored,
  jours_absence int not null default 0,
  note          text check (length(note) <= 300),
  statut        public.statut_bulletin not null default 'brouillon',
  compte_id     uuid references public.comptes_tresorerie(id),
  paye_le       timestamptz,
  paye_par      uuid references public.profils(id),
  cree_le       timestamptz not null default now(),
  unique (employe_id, mois)
);
alter table public.avances add foreign key (bulletin_id) references public.bulletins(id);

-- ---------------------------------------------------------------------
-- Lecture (RLS) : aucune écriture directe
-- ---------------------------------------------------------------------
alter table public.comptes_tresorerie    enable row level security;
alter table public.mouvements_tresorerie enable row level security;
alter table public.factures              enable row level security;
alter table public.depenses              enable row level security;
alter table public.budgets               enable row level security;
alter table public.employes              enable row level security;
alter table public.presences             enable row level security;
alter table public.conges                enable row level security;
alter table public.avances               enable row level security;
alter table public.bulletins             enable row level security;

create policy comptes_lecture on public.comptes_tresorerie for select to authenticated using (public.est_super_admin());
create policy tresorerie_lecture on public.mouvements_tresorerie for select to authenticated using (public.est_super_admin());
create policy factures_lecture on public.factures for select to authenticated
  using (public.est_super_admin() or (boutique_id is not null and public.peut_voir_finances(boutique_id)));
create policy depenses_lecture on public.depenses for select to authenticated
  using (public.est_super_admin() or demande_par = (select auth.uid())
         or (boutique_id is not null and public.peut_voir_finances(boutique_id)));
create policy budgets_lecture on public.budgets for select to authenticated
  using (public.est_super_admin() or (boutique_id is not null and public.peut_voir_finances(boutique_id)));
-- Les fiches (avec salaires) : Directrice seule. Les gérantes passent par equipe_rh().
create policy employes_lecture on public.employes for select to authenticated using (public.est_super_admin());
-- L'employé travaille-t-il dans une boutique que je gère ? (lit la fiche sans passer par sa RLS)
create function public.employe_de_mes_boutiques(p_employe uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employes e where e.id = p_employe
    and e.boutique_id is not null and public.peut_gerer_boutique(e.boutique_id))
$$;
create policy presences_lecture on public.presences for select to authenticated
  using (public.est_super_admin() or public.employe_de_mes_boutiques(employe_id));
create policy conges_lecture on public.conges for select to authenticated
  using (public.est_super_admin() or public.employe_de_mes_boutiques(employe_id));
create policy avances_lecture on public.avances for select to authenticated
  using (public.est_super_admin() or demande_par = (select auth.uid()));
create policy bulletins_lecture on public.bulletins for select to authenticated using (public.est_super_admin());

grant select on public.comptes_tresorerie, public.mouvements_tresorerie, public.factures, public.depenses,
  public.budgets, public.employes, public.presences, public.conges, public.avances, public.bulletins to authenticated;

-- Journal d'audit sur tout ce qui touche à l'argent et au personnel.
create trigger audit after insert or update or delete on public.comptes_tresorerie for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.factures for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.depenses for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.budgets for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.employes for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.conges for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.avances for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.bulletins for each row execute function public.journaliser();

-- ---------------------------------------------------------------------
-- Fonctions : trésorerie
-- ---------------------------------------------------------------------
create function public.exiger_directrice() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then
    raise exception 'Réservé à la Directrice.' using errcode = '42501';
  end if;
end $$;

-- Sortie d'argent : le compte doit être actif et assez approvisionné.
create function public.debiter(p_compte uuid, p_montant bigint, p_nature public.nature_mouvement,
  p_libelle text, p_reference text, p_lien uuid, p_date date default current_date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_solde bigint;
begin
  if not exists (select 1 from public.comptes_tresorerie where id = p_compte and actif) then
    raise exception 'Compte de trésorerie introuvable ou fermé.' using errcode = '22023';
  end if;
  perform 1 from public.comptes_tresorerie where id = p_compte for update;
  v_solde := public.solde_compte(p_compte);
  if v_solde < p_montant then
    raise exception 'Solde insuffisant sur ce compte (% FCFA disponibles).', v_solde using errcode = '22023';
  end if;
  insert into public.mouvements_tresorerie (compte_id, nature, montant, libelle, reference, lien_id, date_operation, auteur_id)
  values (p_compte, p_nature, -p_montant, p_libelle, nullif(trim(p_reference), ''), p_lien, coalesce(p_date, current_date), auth.uid());
end $$;

create function public.creer_compte_tresorerie(p_nom text, p_type public.type_compte, p_boutique uuid default null,
  p_etablissement text default null, p_reference text default null, p_solde_initial bigint default 0) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.exiger_directrice();
  if coalesce(p_solde_initial, 0) < 0 then raise exception 'Le solde d’ouverture ne peut pas être négatif.' using errcode = '22023'; end if;
  insert into public.comptes_tresorerie (nom, type, boutique_id, etablissement, reference)
  values (trim(p_nom), p_type, p_boutique, nullif(trim(p_etablissement), ''), nullif(trim(p_reference), ''))
  returning id into v_id;
  if coalesce(p_solde_initial, 0) > 0 then
    insert into public.mouvements_tresorerie (compte_id, nature, montant, libelle, auteur_id)
    values (v_id, 'ouverture', p_solde_initial, 'Solde à l’ouverture du compte', auth.uid());
  end if;
  return v_id;
end $$;

create function public.modifier_compte_tresorerie(p_compte uuid, p_nom text, p_etablissement text, p_reference text, p_actif boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exiger_directrice();
  update public.comptes_tresorerie set nom = trim(p_nom), etablissement = nullif(trim(p_etablissement), ''),
    reference = nullif(trim(p_reference), ''), actif = p_actif where id = p_compte;
  if not found then raise exception 'Compte introuvable.' using errcode = '22023'; end if;
end $$;

-- Dépôt (argent qui entre : apport, versement des recettes…) ou retrait (argent qui sort sans dépense précise).
create function public.mouvement_tresorerie(p_compte uuid, p_nature public.nature_mouvement, p_montant bigint,
  p_libelle text, p_reference text default null, p_date date default current_date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exiger_directrice();
  if p_montant is null or p_montant <= 0 or p_montant > 1000000000 then raise exception 'Montant invalide.' using errcode = '22023'; end if;
  if p_nature in ('depot', 'recette') then
    if not exists (select 1 from public.comptes_tresorerie where id = p_compte and actif) then
      raise exception 'Compte de trésorerie introuvable ou fermé.' using errcode = '22023';
    end if;
    insert into public.mouvements_tresorerie (compte_id, nature, montant, libelle, reference, date_operation, auteur_id)
    values (p_compte, p_nature, p_montant, trim(p_libelle), nullif(trim(p_reference), ''), coalesce(p_date, current_date), auth.uid());
  elsif p_nature = 'retrait' then
    perform public.debiter(p_compte, p_montant, 'retrait', trim(p_libelle), p_reference, null, p_date);
  else
    raise exception 'Utilisez un dépôt, une recette ou un retrait.' using errcode = '22023';
  end if;
end $$;

-- Virement d'un compte à l'autre (ex. dépôt des espèces de la caisse à la banque).
create function public.virer(p_source uuid, p_destination uuid, p_montant bigint, p_libelle text,
  p_reference text default null, p_date date default current_date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_lien uuid := gen_random_uuid();
begin
  perform public.exiger_directrice();
  if p_source = p_destination then raise exception 'Choisissez deux comptes différents.' using errcode = '22023'; end if;
  if p_montant is null or p_montant <= 0 or p_montant > 1000000000 then raise exception 'Montant invalide.' using errcode = '22023'; end if;
  if not exists (select 1 from public.comptes_tresorerie where id = p_destination and actif) then
    raise exception 'Compte de destination introuvable ou fermé.' using errcode = '22023';
  end if;
  perform public.debiter(p_source, p_montant, 'virement', trim(p_libelle), p_reference, v_lien, p_date);
  insert into public.mouvements_tresorerie (compte_id, nature, montant, libelle, reference, lien_id, date_operation, auteur_id)
  values (p_destination, 'virement', p_montant, trim(p_libelle), nullif(trim(p_reference), ''), v_lien, coalesce(p_date, current_date), auth.uid());
  return v_lien;
end $$;

-- Comptes avec leur solde (Directrice).
create function public.comptes_soldes() returns table (
  id uuid, nom text, type public.type_compte, boutique_id uuid, etablissement text, reference text, actif boolean, solde bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exiger_directrice();
  return query select c.id, c.nom, c.type, c.boutique_id, c.etablissement, c.reference, c.actif,
                      coalesce((select sum(m.montant) from public.mouvements_tresorerie m where m.compte_id = c.id), 0)::bigint
                 from public.comptes_tresorerie c order by c.actif desc, c.type, c.nom;
end $$;

-- ---------------------------------------------------------------------
-- Fonctions : dépenses, factures, budgets
-- ---------------------------------------------------------------------
-- Demande de dépense : la Directrice pour tout le groupe, une gérante pour ses boutiques.
-- Une dépense saisie par la Directrice avec un compte est approuvée et payée aussitôt.
create function public.demander_depense(p_boutique uuid, p_categorie text, p_libelle text, p_montant bigint,
  p_beneficiaire text default null, p_mode public.mode_paiement default 'especes', p_date date default current_date,
  p_note text default null, p_compte uuid default null, p_facture uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_dir boolean := public.est_super_admin(); v_reste bigint;
begin
  if not public.est_actif() then raise exception 'Compte inactif.' using errcode = '42501'; end if;
  if not v_dir and (p_boutique is null or not public.peut_gerer_boutique(p_boutique)) then
    raise exception 'Vous ne pouvez demander une dépense que pour vos boutiques.' using errcode = '42501';
  end if;
  if p_montant is null or p_montant <= 0 or p_montant > 1000000000 then raise exception 'Montant invalide.' using errcode = '22023'; end if;
  if p_date > current_date + 31 then raise exception 'Date trop éloignée.' using errcode = '22023'; end if;
  if p_facture is not null then
    if not v_dir then raise exception 'Seule la Directrice règle une facture.' using errcode = '42501'; end if;
    select f.montant - coalesce((select sum(d.montant) from public.depenses d where d.facture_id = f.id and d.statut <> 'refusee'), 0)
      into v_reste from public.factures f where f.id = p_facture and not f.annulee;
    if v_reste is null then raise exception 'Facture introuvable.' using errcode = '22023'; end if;
    if p_montant > v_reste then raise exception 'Le paiement dépasse le reste à payer (% FCFA).', v_reste using errcode = '22023'; end if;
  end if;
  insert into public.depenses (boutique_id, facture_id, categorie, libelle, beneficiaire, montant, mode, date_depense, note, demande_par)
  values (p_boutique, p_facture, trim(p_categorie), trim(p_libelle), nullif(trim(p_beneficiaire), ''), p_montant,
          coalesce(p_mode, 'especes'), coalesce(p_date, current_date), nullif(trim(p_note), ''), auth.uid())
  returning id into v_id;
  if v_dir and p_compte is not null then
    perform public.payer_depense(v_id, p_compte);
  elsif not v_dir then
    perform public.notifier(public.directrices(), 'demande', 'important', 'Dépense à approuver',
      trim(p_libelle) || ' : ' || p_montant || ' FCFA', '/depenses/depenses');
  end if;
  return v_id;
end $$;

create function public.decider_depense(p_depense uuid, p_approuver boolean, p_motif text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.depenses;
begin
  perform public.exiger_directrice();
  select * into v from public.depenses where id = p_depense for update;
  if not found then raise exception 'Dépense introuvable.' using errcode = '22023'; end if;
  if v.statut <> 'en_attente' then raise exception 'Cette dépense a déjà été traitée.' using errcode = '22023'; end if;
  if not p_approuver and length(trim(coalesce(p_motif, ''))) < 3 then
    raise exception 'Indiquez le motif du refus.' using errcode = '22023';
  end if;
  update public.depenses set statut = case when p_approuver then 'approuvee' else 'refusee' end::public.statut_depense,
    decide_par = auth.uid(), decide_le = now(), motif_refus = case when p_approuver then null else trim(p_motif) end
   where id = p_depense;
  perform public.notifier(array[v.demande_par], 'demande', 'information',
    case when p_approuver then 'Dépense approuvée' else 'Dépense refusée' end,
    v.libelle || ' : ' || v.montant || ' FCFA', '/depenses/depenses');
end $$;

-- Paiement : l'argent sort réellement du compte choisi.
create function public.payer_depense(p_depense uuid, p_compte uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.depenses;
begin
  perform public.exiger_directrice();
  select * into v from public.depenses where id = p_depense for update;
  if not found then raise exception 'Dépense introuvable.' using errcode = '22023'; end if;
  if v.statut in ('payee', 'refusee') then raise exception 'Cette dépense ne peut plus être payée.' using errcode = '22023'; end if;
  perform public.debiter(p_compte, v.montant, 'depense', 'Dépense n° ' || v.numero || ' : ' || v.libelle, null, v.id, current_date);
  update public.depenses set statut = 'payee', compte_id = p_compte, paye_par = auth.uid(), paye_le = now(),
    decide_par = coalesce(decide_par, auth.uid()), decide_le = coalesce(decide_le, now())
   where id = p_depense;
end $$;

create function public.enregistrer_facture(p_fournisseur text, p_montant bigint, p_numero text default null, p_objet text default null,
  p_boutique uuid default null, p_categorie text default 'fournitures', p_date date default current_date, p_echeance date default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.exiger_directrice();
  if p_montant is null or p_montant <= 0 or p_montant > 1000000000 then raise exception 'Montant invalide.' using errcode = '22023'; end if;
  if p_echeance is not null and p_echeance < p_date then raise exception 'L’échéance précède la date de la facture.' using errcode = '22023'; end if;
  insert into public.factures (fournisseur, numero, objet, boutique_id, categorie, montant, date_facture, echeance, cree_par)
  values (trim(p_fournisseur), nullif(trim(p_numero), ''), nullif(trim(p_objet), ''), p_boutique, coalesce(nullif(trim(p_categorie), ''), 'fournitures'),
          p_montant, coalesce(p_date, current_date), p_echeance, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create function public.annuler_facture(p_facture uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exiger_directrice();
  if exists (select 1 from public.depenses where facture_id = p_facture and statut = 'payee') then
    raise exception 'Une facture déjà réglée en partie ne s’annule pas.' using errcode = '22023';
  end if;
  update public.factures set annulee = true where id = p_facture;
end $$;

-- Factures avec ce qui a été payé et ce qui reste.
create function public.factures_suivi() returns table (
  id uuid, fournisseur text, numero text, objet text, boutique_id uuid, categorie text, montant bigint,
  date_facture date, echeance date, annulee boolean, paye bigint, reste bigint)
language sql stable security invoker set search_path = '' as $$
  select f.id, f.fournisseur, f.numero, f.objet, f.boutique_id, f.categorie, f.montant, f.date_facture, f.echeance, f.annulee,
         coalesce(sum(d.montant) filter (where d.statut = 'payee'), 0)::bigint,
         (f.montant - coalesce(sum(d.montant) filter (where d.statut = 'payee'), 0))::bigint
    from public.factures f left join public.depenses d on d.facture_id = f.id
   group by f.id
   order by f.date_facture desc
$$;

create function public.definir_budget(p_mois date, p_boutique uuid, p_montant bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare v_mois date := date_trunc('month', p_mois)::date;
begin
  perform public.exiger_directrice();
  if p_montant is null or p_montant < 0 then raise exception 'Montant invalide.' using errcode = '22023'; end if;
  update public.budgets set montant = p_montant, maj_le = now()
   where mois = v_mois and boutique_id is not distinct from p_boutique;
  if not found then
    insert into public.budgets (mois, boutique_id, montant) values (v_mois, p_boutique, p_montant);
  end if;
end $$;

-- Tableau de bord financier d'un mois : recettes des ventes, dépenses payées, en attente, trésorerie.
create function public.synthese_finances(p_mois date default current_date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_debut date := date_trunc('month', p_mois)::date; v_fin date := (date_trunc('month', p_mois) + interval '1 month')::date;
begin
  perform public.exiger_directrice();
  return jsonb_build_object(
    'ventes', (select coalesce(sum(total), 0) from public.ventes where statut = 'validee' and realisee_le >= v_debut and realisee_le < v_fin),
    'depenses', (select coalesce(sum(montant), 0) from public.depenses where statut = 'payee' and date_depense >= v_debut and date_depense < v_fin),
    'en_attente', (select count(*) from public.depenses where statut = 'en_attente'),
    'a_payer', (select coalesce(sum(montant), 0) from public.depenses where statut = 'approuvee'),
    'factures_reste', (select coalesce(sum(reste), 0) from public.factures_suivi() where not annulee and reste > 0),
    'budget', (select coalesce(sum(montant), 0) from public.budgets where mois = v_debut),
    'tresorerie', (select coalesce(sum(m.montant), 0) from public.mouvements_tresorerie m join public.comptes_tresorerie c on c.id = m.compte_id where c.actif),
    'salaires', (select coalesce(sum(net), 0) from public.bulletins where mois = v_debut and statut = 'paye'),
    'par_categorie', coalesce((select jsonb_agg(jsonb_build_object('categorie', categorie, 'montant', s) order by s desc)
        from (select categorie, sum(montant) s from public.depenses where statut = 'payee' and date_depense >= v_debut and date_depense < v_fin group by categorie) t), '[]')
  );
end $$;

-- ---------------------------------------------------------------------
-- Fonctions : ressources humaines
-- ---------------------------------------------------------------------
create function public.enregistrer_employe(p_id uuid, p_nom text, p_prenom text, p_telephone text, p_poste text,
  p_boutique uuid, p_type_contrat public.type_contrat, p_date_embauche date, p_fin_contrat date,
  p_salaire_base bigint, p_profil uuid default null, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.exiger_directrice();
  if coalesce(p_salaire_base, 0) < 0 then raise exception 'Salaire invalide.' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.employes (nom, prenom, telephone, poste, boutique_id, type_contrat, date_embauche, fin_contrat, salaire_base, profil_id, note)
    values (trim(p_nom), nullif(trim(p_prenom), ''), nullif(trim(p_telephone), ''), trim(p_poste), p_boutique,
            coalesce(p_type_contrat, 'cdi'), coalesce(p_date_embauche, current_date), p_fin_contrat, coalesce(p_salaire_base, 0), p_profil, nullif(trim(p_note), ''))
    returning id into v_id;
  else
    update public.employes set nom = trim(p_nom), prenom = nullif(trim(p_prenom), ''), telephone = nullif(trim(p_telephone), ''),
      poste = trim(p_poste), boutique_id = p_boutique, type_contrat = coalesce(p_type_contrat, type_contrat),
      date_embauche = coalesce(p_date_embauche, date_embauche), fin_contrat = p_fin_contrat,
      salaire_base = coalesce(p_salaire_base, salaire_base), profil_id = p_profil, note = nullif(trim(p_note), '')
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Employé introuvable.' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;

-- Départ : la fiche reste (historique de paie), l'employé n'apparaît plus dans l'équipe.
create function public.sortie_employe(p_employe uuid, p_date date default current_date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exiger_directrice();
  update public.employes set actif = false, sortie_le = coalesce(p_date, current_date) where id = p_employe and actif;
  if not found then raise exception 'Employé introuvable ou déjà sorti.' using errcode = '22023'; end if;
end $$;

-- L'équipe visible par une gérante (ses boutiques), sans les salaires.
create function public.equipe_rh() returns table (
  id uuid, nom text, prenom text, telephone text, poste text, boutique_id uuid, type_contrat public.type_contrat,
  date_embauche date, fin_contrat date, actif boolean)
language sql stable security definer set search_path = '' as $$
  select e.id, e.nom, e.prenom, e.telephone, e.poste, e.boutique_id, e.type_contrat, e.date_embauche, e.fin_contrat, e.actif
    from public.employes e
   where e.actif and (public.est_super_admin() or (e.boutique_id is not null and public.peut_gerer_boutique(e.boutique_id)))
   order by e.nom, e.prenom
$$;

create function public.peut_gerer_employe(p_employe uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.est_super_admin() or exists (select 1 from public.employes e where e.id = p_employe and e.actif
    and e.boutique_id is not null and public.peut_gerer_boutique(e.boutique_id))
$$;

-- Pointage : la Directrice ou la gérante du lieu, pour aujourd'hui ou les 7 derniers jours.
create function public.pointer(p_employe uuid, p_jour date, p_statut public.statut_presence,
  p_arrivee time default null, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.peut_gerer_employe(p_employe) then raise exception 'Vous ne gérez pas cet employé.' using errcode = '42501'; end if;
  if p_jour > current_date or (p_jour < current_date - 7 and not public.est_super_admin()) then
    raise exception 'Le pointage se fait pour aujourd’hui ou les 7 derniers jours.' using errcode = '22023';
  end if;
  insert into public.presences (employe_id, jour, statut, arrivee, note, saisi_par)
  values (p_employe, p_jour, p_statut, p_arrivee, nullif(trim(p_note), ''), auth.uid())
  on conflict (employe_id, jour) do update set statut = excluded.statut, arrivee = excluded.arrivee,
    note = excluded.note, saisi_par = excluded.saisi_par, maj_le = now();
end $$;

create function public.demander_conge(p_employe uuid, p_type public.type_conge, p_debut date, p_fin date, p_motif text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.peut_gerer_employe(p_employe) then raise exception 'Vous ne gérez pas cet employé.' using errcode = '42501'; end if;
  if p_fin < p_debut then raise exception 'La fin précède le début.' using errcode = '22023'; end if;
  if exists (select 1 from public.conges where employe_id = p_employe and statut <> 'refusee' and daterange(debut, fin, '[]') && daterange(p_debut, p_fin, '[]')) then
    raise exception 'Un congé couvre déjà une partie de ces dates.' using errcode = '22023';
  end if;
  insert into public.conges (employe_id, type, debut, fin, motif, demande_par, statut, decide_par, decide_le)
  values (p_employe, coalesce(p_type, 'annuel'), p_debut, p_fin, nullif(trim(p_motif), ''), auth.uid(),
          case when public.est_super_admin() then 'approuvee' else 'en_attente' end::public.statut_demande,
          case when public.est_super_admin() then auth.uid() end, case when public.est_super_admin() then now() end)
  returning id into v_id;
  if not public.est_super_admin() then
    perform public.notifier(public.directrices(), 'demande', 'important', 'Congé à approuver', p_debut || ' → ' || p_fin, '/rh/conges');
  end if;
  return v_id;
end $$;

create function public.decider_conge(p_conge uuid, p_approuver boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.conges;
begin
  perform public.exiger_directrice();
  update public.conges set statut = case when p_approuver then 'approuvee' else 'refusee' end::public.statut_demande,
    decide_par = auth.uid(), decide_le = now()
   where id = p_conge and statut = 'en_attente' returning * into v;
  if v.id is null then raise exception 'Demande introuvable ou déjà traitée.' using errcode = '22023'; end if;
  perform public.notifier(array[v.demande_par], 'demande', 'information',
    case when p_approuver then 'Congé approuvé' else 'Congé refusé' end, v.debut || ' → ' || v.fin, '/rh/conges');
end $$;

create function public.demander_avance(p_employe uuid, p_montant bigint, p_motif text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.peut_gerer_employe(p_employe) then raise exception 'Vous ne gérez pas cet employé.' using errcode = '42501'; end if;
  if p_montant is null or p_montant <= 0 or p_montant > 100000000 then raise exception 'Montant invalide.' using errcode = '22023'; end if;
  insert into public.avances (employe_id, montant, motif, demande_par) values (p_employe, p_montant, nullif(trim(p_motif), ''), auth.uid())
  returning id into v_id;
  if not public.est_super_admin() then
    perform public.notifier(public.directrices(), 'demande', 'important', 'Avance sur salaire à approuver', p_montant || ' FCFA', '/rh/avances');
  end if;
  return v_id;
end $$;

-- Décision sur une avance ; approuvée avec un compte, elle est versée aussitôt.
create function public.decider_avance(p_avance uuid, p_approuver boolean, p_compte uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.avances; v_nom text;
begin
  perform public.exiger_directrice();
  select * into v from public.avances where id = p_avance for update;
  if not found or v.statut <> 'en_attente' and not (v.statut = 'approuvee' and p_approuver and p_compte is not null) then
    raise exception 'Demande introuvable ou déjà traitée.' using errcode = '22023';
  end if;
  if not p_approuver then
    update public.avances set statut = 'refusee', decide_par = auth.uid(), decide_le = now() where id = p_avance;
  elsif p_compte is null then
    update public.avances set statut = 'approuvee', decide_par = auth.uid(), decide_le = now() where id = p_avance;
  else
    select coalesce(prenom || ' ', '') || nom into v_nom from public.employes where id = v.employe_id;
    perform public.debiter(p_compte, v.montant, 'avance', 'Avance sur salaire : ' || v_nom, null, v.id, current_date);
    update public.avances set statut = 'versee', compte_id = p_compte, versee_le = now(),
      decide_par = coalesce(decide_par, auth.uid()), decide_le = coalesce(decide_le, now()) where id = p_avance;
  end if;
  perform public.notifier(array[v.demande_par], 'demande', 'information',
    case when p_approuver then 'Avance accordée' else 'Avance refusée' end, v.montant || ' FCFA', '/rh/avances');
end $$;

-- Prépare les bulletins du mois pour les employés actifs : salaire de base, avances versées
-- non encore retenues, jours d'absence relevés. Les bulletins déjà payés ne bougent pas.
create function public.preparer_paie(p_mois date) returns int
language plpgsql security definer set search_path = '' as $$
declare v_mois date := date_trunc('month', p_mois)::date; v_n int;
begin
  perform public.exiger_directrice();
  insert into public.bulletins (employe_id, mois, salaire_base, avances, jours_absence)
  select e.id, v_mois, e.salaire_base,
         coalesce((select sum(a.montant) from public.avances a where a.employe_id = e.id and a.statut = 'versee' and a.bulletin_id is null), 0),
         (select count(*) from public.presences p where p.employe_id = e.id and p.statut = 'absent'
            and p.jour >= v_mois and p.jour < (v_mois + interval '1 month'))
    from public.employes e
   where e.actif and e.date_embauche < (v_mois + interval '1 month')
  on conflict (employe_id, mois) do update set
    salaire_base = excluded.salaire_base, avances = excluded.avances, jours_absence = excluded.jours_absence
    where public.bulletins.statut = 'brouillon';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.modifier_bulletin(p_bulletin uuid, p_primes bigint, p_retenues bigint, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exiger_directrice();
  update public.bulletins set primes = coalesce(p_primes, 0), retenues = coalesce(p_retenues, 0), note = nullif(trim(p_note), '')
   where id = p_bulletin and statut = 'brouillon';
  if not found then raise exception 'Bulletin introuvable ou déjà payé.' using errcode = '22023'; end if;
end $$;

-- Paiement du salaire : l'argent sort du compte, les avances retenues sont soldées.
create function public.payer_bulletin(p_bulletin uuid, p_compte uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.bulletins; v_nom text;
begin
  perform public.exiger_directrice();
  select * into v from public.bulletins where id = p_bulletin for update;
  if not found or v.statut <> 'brouillon' then raise exception 'Bulletin introuvable ou déjà payé.' using errcode = '22023'; end if;
  if v.net < 0 then raise exception 'Le net à payer est négatif : revoyez les retenues.' using errcode = '22023'; end if;
  select coalesce(prenom || ' ', '') || nom into v_nom from public.employes where id = v.employe_id;
  if v.net > 0 then
    perform public.debiter(p_compte, v.net, 'salaire', 'Salaire ' || to_char(v.mois, 'MM/YYYY') || ' : ' || v_nom, null, v.id, current_date);
  end if;
  update public.bulletins set statut = 'paye', compte_id = p_compte, paye_le = now(), paye_par = auth.uid() where id = p_bulletin;
  update public.avances set statut = 'remboursee', bulletin_id = p_bulletin
   where employe_id = v.employe_id and statut = 'versee' and bulletin_id is null;
end $$;

-- ---------------------------------------------------------------------
-- Droits d'exécution
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.directrices()', 'public.solde_compte(uuid)', 'public.exiger_directrice()',
    'public.debiter(uuid, bigint, public.nature_mouvement, text, text, uuid, date)'
  ] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array[
    'public.creer_compte_tresorerie(text, public.type_compte, uuid, text, text, bigint)',
    'public.modifier_compte_tresorerie(uuid, text, text, text, boolean)',
    'public.mouvement_tresorerie(uuid, public.nature_mouvement, bigint, text, text, date)',
    'public.virer(uuid, uuid, bigint, text, text, date)',
    'public.demander_depense(uuid, text, text, bigint, text, public.mode_paiement, date, text, uuid, uuid)',
    'public.decider_depense(uuid, boolean, text)', 'public.payer_depense(uuid, uuid)',
    'public.enregistrer_facture(text, bigint, text, text, uuid, text, date, date)', 'public.annuler_facture(uuid)',
    'public.comptes_soldes()', 'public.factures_suivi()', 'public.definir_budget(date, uuid, bigint)', 'public.synthese_finances(date)',
    'public.enregistrer_employe(uuid, text, text, text, text, uuid, public.type_contrat, date, date, bigint, uuid, text)',
    'public.sortie_employe(uuid, date)', 'public.equipe_rh()', 'public.employe_de_mes_boutiques(uuid)', 'public.peut_gerer_employe(uuid)',
    'public.pointer(uuid, date, public.statut_presence, time, text)',
    'public.demander_conge(uuid, public.type_conge, date, date, text)', 'public.decider_conge(uuid, boolean)',
    'public.demander_avance(uuid, bigint, text)', 'public.decider_avance(uuid, boolean, uuid)',
    'public.preparer_paie(date)', 'public.modifier_bulletin(uuid, bigint, bigint, text)', 'public.payer_bulletin(uuid, uuid)'
  ] loop
    execute 'revoke all on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
