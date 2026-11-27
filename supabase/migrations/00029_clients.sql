-- =====================================================================
-- 00029 Clients : fichier clients, crédit, fidélité, retours et échanges
-- =====================================================================
-- 1. Un fichier clients commun au groupe ; une vente peut s'y rattacher.
-- 2. Crédit : une vente peut être payée en partie à crédit, dans la limite du
--    plafond accordé au client par la gérante ou la direction. Les dettes et
--    les remboursements forment un registre inaltérable ; un remboursement en
--    espèces entre dans la caisse ouverte.
-- 3. Fidélité : des points gagnés à chaque achat (réglage du groupe), utilisés
--    comme remise à la caisse ; tout passe par un registre de points.
-- 4. Retours : la gérante ou la direction enregistre le retour d'articles
--    d'une vente (quantité, motif, revendable ou non). Le remboursement se fait
--    en espèces (sorti de la caisse), Mobile Money, carte, sur le crédit du
--    client, ou en avoir. Un avoir se dépense à la caisse : c'est l'échange.

-- ---------------------------------------------------------------------
-- 1. Clients
-- ---------------------------------------------------------------------
create table public.clients (
  id              uuid primary key default gen_random_uuid(),
  nom             text not null check (length(trim(nom)) between 2 and 80),
  prenom          text check (length(prenom) <= 80),
  telephone       text check (telephone ~ '^\+?[0-9 ]{8,20}$'),
  note            text check (length(note) <= 500),
  plafond_credit  int not null default 0 check (plafond_credit between 0 and 100000000),
  actif           boolean not null default true,
  cree_par        uuid references public.profils(id),
  cree_le         timestamptz not null default now()
);
-- Un numéro se compare sur ses 8 derniers chiffres (avec ou sans l'indicatif 228).
create function public.tel_court(t text) returns text language sql immutable set search_path = '' as $$
  select right(regexp_replace(coalesce(t, ''), '[^0-9]', '', 'g'), 8)
$$;
create unique index clients_telephone_unique on public.clients (public.tel_court(telephone)) where telephone is not null and actif;
create index on public.clients (lower(nom));

-- Ceux qui servent les clients : direction, gérantes, vendeurs, superviseurs, comptables.
create function public.sert_les_clients() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils p
                  where p.id = (select auth.uid()) and p.actif
                    and (p.role in ('super_admin','responsable_enseigne')
                         or exists (select 1 from public.affectations a
                                     where a.profil_id = p.id and a.role in ('gerant','vendeur','superviseur','comptable'))))
$$;
create function public.gere_les_clients() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils p
                  where p.id = (select auth.uid()) and p.actif
                    and (p.role in ('super_admin','responsable_enseigne')
                         or exists (select 1 from public.affectations a where a.profil_id = p.id and a.role = 'gerant')))
$$;

alter table public.clients enable row level security;
create policy clients_lecture on public.clients for select to authenticated using (public.sert_les_clients());
grant select on public.clients to authenticated;
create trigger audit after insert or update or delete on public.clients for each row execute function public.journaliser();

create function public.enregistrer_client(p_id uuid, p_nom text, p_prenom text default null, p_telephone text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_tel text;
begin
  if not public.sert_les_clients() then raise exception 'Vous ne gérez pas le fichier clients' using errcode = '42501'; end if;
  v_tel := nullif(regexp_replace(trim(coalesce(p_telephone, '')), '\s+', ' ', 'g'), '');
  if v_tel is not null and exists (select 1 from public.clients
       where actif and public.tel_court(telephone) = public.tel_court(v_tel) and id is distinct from p_id) then
    raise exception 'Un client porte déjà ce numéro de téléphone' using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.clients (nom, prenom, telephone, note, cree_par)
    values (trim(p_nom), nullif(trim(p_prenom), ''), v_tel, nullif(trim(p_note), ''), (select auth.uid()))
    returning id into v_id;
  else
    update public.clients set nom = trim(p_nom), prenom = nullif(trim(p_prenom), ''), telephone = v_tel, note = nullif(trim(p_note), '')
     where id = p_id and actif returning id into v_id;
    if v_id is null then raise exception 'Client introuvable' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;

create function public.regler_client(p_client uuid, p_plafond int default null, p_actif boolean default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.gere_les_clients() then
    raise exception 'Seules la gérante et la direction fixent le crédit ou archivent un client' using errcode = '42501';
  end if;
  if p_plafond is not null and (p_plafond < 0 or p_plafond > 100000000) then raise exception 'Plafond de crédit invalide'; end if;
  update public.clients set plafond_credit = coalesce(p_plafond, plafond_credit), actif = coalesce(p_actif, actif) where id = p_client;
  if not found then raise exception 'Client introuvable' using errcode = '22023'; end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Registres : crédit et points
-- ---------------------------------------------------------------------
create table public.mouvements_credit (
  id           bigint generated always as identity primary key,
  client_id    uuid not null references public.clients(id),
  boutique_id  uuid not null references public.boutiques(id),
  nature       text not null check (nature in ('credit', 'remboursement', 'annulation')),
  montant      int not null check (montant > 0),
  vente_id     uuid references public.ventes(id),
  mode         text check (mode in ('especes', 'tmoney', 'flooz', 'carte', 'retour')),
  reference    text check (length(reference) <= 40),
  auteur_id    uuid not null references public.profils(id),
  cree_le      timestamptz not null default now()
);
create index on public.mouvements_credit (client_id);
create trigger inalterable before update or delete on public.mouvements_credit for each row execute function public.interdire_modification();
create trigger pas_de_vidage before truncate on public.mouvements_credit for each statement execute function public.interdire_modification();

create table public.mouvements_points (
  id         bigint generated always as identity primary key,
  client_id  uuid not null references public.clients(id),
  points     int not null check (points <> 0),
  vente_id   uuid references public.ventes(id),
  motif      text not null check (length(motif) between 2 and 200),
  auteur_id  uuid not null references public.profils(id),
  cree_le    timestamptz not null default now()
);
create index on public.mouvements_points (client_id);
create trigger inalterable before update or delete on public.mouvements_points for each row execute function public.interdire_modification();
create trigger pas_de_vidage before truncate on public.mouvements_points for each statement execute function public.interdire_modification();

alter table public.mouvements_credit enable row level security;
alter table public.mouvements_points enable row level security;
create policy credit_lecture on public.mouvements_credit for select to authenticated
  using (public.peut_vendre(boutique_id) or public.peut_voir_finances(boutique_id));
create policy points_lecture on public.mouvements_points for select to authenticated using (public.sert_les_clients());
grant select on public.mouvements_credit, public.mouvements_points to authenticated;

create function public.solde_credit(p_client uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when nature = 'credit' then montant else -montant end), 0)::int
    from public.mouvements_credit where client_id = p_client
$$;
create function public.solde_points(p_client uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(points), 0)::int from public.mouvements_points where client_id = p_client
$$;

-- Règles de fidélité, réglables par la direction.
insert into public.parametres (cle, valeur) values
  ('fidelite_points_par_1000', '1'),   -- points gagnés par tranche de 1 000 FCFA payés
  ('fidelite_valeur_point', '10')      -- remise en FCFA pour 1 point utilisé
on conflict (cle) do nothing;
create function public.regle_fidelite(p_cle text) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select (valeur #>> '{}')::int from public.parametres where cle = p_cle), 0)
$$;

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
  elsif p_cle like 'remise_active_%' then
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
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
end $$;

-- Points accordés ou retirés à la main (récompense, geste commercial) : direction seulement.
create function public.ajuster_points(p_client uuid, p_points int, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profils where id = (select auth.uid()) and actif and role in ('super_admin','responsable_enseigne')) then
    raise exception 'Seule la direction ajuste les points de fidélité' using errcode = '42501';
  end if;
  if coalesce(p_points, 0) = 0 or coalesce(length(trim(p_motif)), 0) < 3 then raise exception 'Points et motif obligatoires'; end if;
  if public.solde_points(p_client) + p_points < 0 then raise exception 'Le client n''a pas assez de points'; end if;
  insert into public.mouvements_points (client_id, points, motif, auteur_id) values (p_client, p_points, left(trim(p_motif), 200), (select auth.uid()));
end $$;

-- ---------------------------------------------------------------------
-- 3. Retours et avoirs
-- ---------------------------------------------------------------------
create table public.retours (
  id             uuid primary key default gen_random_uuid(),
  numero         bigint generated always as identity unique,
  vente_id       uuid not null references public.ventes(id),
  boutique_id    uuid not null references public.boutiques(id),
  client_id      uuid references public.clients(id),
  motif          text not null check (length(trim(motif)) between 3 and 200),
  montant        int not null check (montant >= 0),
  mode           text not null check (mode in ('especes', 'tmoney', 'flooz', 'carte', 'credit', 'avoir')),
  reference      text check (length(reference) <= 40),
  avoir_restant  int not null default 0 check (avoir_restant >= 0),
  auteur_id      uuid not null references public.profils(id),
  cree_le        timestamptz not null default now()
);
create index on public.retours (vente_id);
create index on public.retours (boutique_id, cree_le desc);
create table public.lignes_retour (
  retour_id   uuid not null references public.retours(id),
  produit_id  uuid not null references public.produits(id),
  quantite    int not null check (quantite > 0),
  montant     int not null check (montant >= 0),
  revendable  boolean not null,
  primary key (retour_id, produit_id)
);
alter table public.retours enable row level security;
alter table public.lignes_retour enable row level security;
create policy retours_lecture on public.retours for select to authenticated
  using (public.peut_vendre(boutique_id) or public.peut_voir_finances(boutique_id));
create policy lignes_retour_lecture on public.lignes_retour for select to authenticated
  using (exists (select 1 from public.retours r where r.id = retour_id));
grant select on public.retours, public.lignes_retour to authenticated;
create trigger audit after insert or update on public.retours for each row execute function public.journaliser();

-- Ventes : client, crédit, points utilisés, avoir dépensé.
alter table public.ventes
  add column client_id        uuid references public.clients(id),
  add column montant_credit   int not null default 0 check (montant_credit >= 0),
  add column montant_avoir    int not null default 0 check (montant_avoir >= 0),
  add column avoir_retour_id  uuid,
  add column points_utilises  int not null default 0 check (points_utilises >= 0),
  add column remise_fidelite  int not null default 0 check (remise_fidelite >= 0);
alter table public.ventes drop constraint paiement_complet;
alter table public.ventes add constraint paiement_complet
  check (montant_especes + montant_mobile + montant_carte + montant_credit + montant_avoir = total);
alter table public.ventes add constraint credit_si_client check (montant_credit = 0 or client_id is not null);
create index on public.ventes (client_id, realisee_le desc);

-- ---------------------------------------------------------------------
-- 4. Encaisser : client, crédit, points, avoir
-- ---------------------------------------------------------------------
create or replace function public.encaisser(p_vente jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.profils; v_existante public.ventes; l jsonb; c public.clients; av public.retours;
  v_id uuid; v_boutique uuid; v_quand timestamptz; v_lignes jsonb;
  v_prix int; v_qte int; v_rem int; v_sous_total int := 0; v_remises int := 0; v_remise_panier int;
  v_total int; v_max_pct int; v_suffixe text;
  v_especes int; v_mobile int; v_carte int; v_credit int; v_avoir int; v_recu int;
  v_points int; v_fidelite int; v_gagnes int;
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

  if nullif(p_vente->>'client_id', '') is not null then
    select * into c from public.clients where id = (p_vente->>'client_id')::uuid and actif;
    if c.id is null then raise exception 'Client inconnu ou archivé'; end if;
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

  -- Points de fidélité utilisés : une remise en plus, hors plafond du rôle.
  v_points := coalesce((p_vente->>'points')::int, 0);
  v_fidelite := 0;
  if v_points < 0 then raise exception 'Points invalides'; end if;
  if v_points > 0 then
    if c.id is null then raise exception 'Choisissez le client pour utiliser ses points'; end if;
    if v_points > public.solde_points(c.id) then raise exception 'Le client n''a que % points', public.solde_points(c.id); end if;
    v_fidelite := v_points * public.regle_fidelite('fidelite_valeur_point');
    if v_fidelite > v_sous_total - v_remises - v_remise_panier then raise exception 'Trop de points pour ce panier'; end if;
  end if;
  v_total := v_sous_total - v_remises - v_remise_panier - v_fidelite;

  v_especes := coalesce((p_vente->>'especes')::int, 0);
  v_mobile  := coalesce((p_vente->>'mobile')::int, 0);
  v_carte   := coalesce((p_vente->>'carte')::int, 0);
  v_credit  := coalesce((p_vente->>'credit')::int, 0);
  v_avoir   := coalesce((p_vente->>'avoir')::int, 0);
  if v_especes < 0 or v_mobile < 0 or v_carte < 0 or v_credit < 0 or v_avoir < 0 then raise exception 'Montant de paiement invalide'; end if;
  if v_especes + v_mobile + v_carte + v_credit + v_avoir <> v_total then
    raise exception 'Le paiement (% FCFA) ne correspond pas au total (% FCFA)', v_especes + v_mobile + v_carte + v_credit + v_avoir, v_total;
  end if;

  -- Crédit : client obligatoire, dans la limite de son plafond.
  if v_credit > 0 then
    if c.id is null then raise exception 'Une vente à crédit se fait au nom d''un client'; end if;
    if public.solde_credit(c.id) + v_credit > c.plafond_credit then
      raise exception 'Crédit refusé : % FCFA déjà dus, plafond de % FCFA', public.solde_credit(c.id), c.plafond_credit;
    end if;
  end if;

  -- Avoir : celui d'un retour de cette boutique, pas encore épuisé.
  if v_avoir > 0 then
    select * into av from public.retours where id = nullif(p_vente->>'avoir_retour', '')::uuid for update;
    if av.id is null or av.mode <> 'avoir' or av.boutique_id <> v_boutique then raise exception 'Avoir introuvable dans cette boutique'; end if;
    if v_avoir > av.avoir_restant then raise exception 'Il ne reste que % FCFA sur cet avoir', av.avoir_restant; end if;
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

  select id into v_session from public.sessions_caisse where boutique_id = v_boutique and statut = 'ouverte';

  insert into public.ventes (id, boutique_id, vendeur_id, sous_total, remise, total,
                             montant_especes, montant_mobile, reference_mobile, operateur_mobile,
                             montant_carte, reference_carte, montant_recu, session_id,
                             realisee_le, client_nom, client_telephone,
                             client_id, montant_credit, montant_avoir, avoir_retour_id, points_utilises, remise_fidelite)
  values (v_id, v_boutique, m.id, v_sous_total, v_remises + v_remise_panier + v_fidelite, v_total,
          v_especes, v_mobile, v_ref_mobile, v_operateur, v_carte, v_ref_carte, v_recu, v_session, v_quand,
          coalesce(nullif(left(trim(p_vente->>'client_nom'), 80), ''), case when c.id is not null then left(trim(c.nom || coalesce(' ' || c.prenom, '')), 80) end),
          coalesce(nullif(left(trim(p_vente->>'client_telephone'), 30), ''), c.telephone),
          c.id, v_credit, v_avoir, case when v_avoir > 0 then av.id end, v_points, v_fidelite);

  for l in select * from jsonb_array_elements(v_lignes) loop
    insert into public.lignes_vente (vente_id, produit_id, quantite, prix_unitaire, remise)
    values (v_id, (l->>'produit_id')::uuid, (l->>'quantite')::int,
            public.prix_effectif(v_boutique, (l->>'produit_id')::uuid), coalesce((l->>'remise')::int, 0));
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, auteur_id)
    values (v_boutique, (l->>'produit_id')::uuid, 'vente', -(l->>'quantite')::int, v_id, m.id);
  end loop;

  if v_credit > 0 then
    insert into public.mouvements_credit (client_id, boutique_id, nature, montant, vente_id, auteur_id)
    values (c.id, v_boutique, 'credit', v_credit, v_id, m.id);
  end if;
  if v_avoir > 0 then
    update public.retours set avoir_restant = avoir_restant - v_avoir where id = av.id;
  end if;
  v_gagnes := 0;
  if c.id is not null then
    if v_points > 0 then
      insert into public.mouvements_points (client_id, points, vente_id, motif, auteur_id) values (c.id, -v_points, v_id, 'Points utilisés', m.id);
    end if;
    v_gagnes := (v_total / 1000) * public.regle_fidelite('fidelite_points_par_1000');
    if v_gagnes > 0 then
      insert into public.mouvements_points (client_id, points, vente_id, motif, auteur_id) values (c.id, v_gagnes, v_id, 'Achat', m.id);
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'numero', (select numero from public.ventes where id = v_id),
                            'total', v_total, 'monnaie', coalesce(v_recu, 0) - v_especes, 'points_gagnes', v_gagnes, 'deja_recue', false);
end $$;

-- Annulation : le crédit, les points et l'avoir de la vente reviennent en arrière.
create or replace function public.annuler_vente(p_vente uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.ventes; v_pts int;
begin
  select * into v from public.ventes where id = p_vente for update;
  if v.id is null or not public.peut_gerer_boutique(v.boutique_id) then
    raise exception 'Seul le gérant peut annuler une vente' using errcode = '42501';
  end if;
  if v.statut = 'annulee' then raise exception 'Vente déjà annulée'; end if;
  if v.cloture_id is not null then raise exception 'La caisse est déjà clôturée pour cette vente'; end if;
  if coalesce(trim(p_motif), '') = '' then raise exception 'Motif obligatoire'; end if;
  if exists (select 1 from public.retours where vente_id = p_vente) then
    raise exception 'Des articles de cette vente ont déjà été retournés : enregistrez un retour pour le reste';
  end if;

  update public.ventes set statut = 'annulee', annulee_par = (select auth.uid()), motif_annulation = trim(p_motif)
   where id = p_vente;
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
  select v.boutique_id, lv.produit_id, 'annulation_vente', lv.quantite, v.id, trim(p_motif), (select auth.uid())
    from public.lignes_vente lv where lv.vente_id = v.id;

  if v.montant_credit > 0 then
    insert into public.mouvements_credit (client_id, boutique_id, nature, montant, vente_id, mode, auteur_id)
    values (v.client_id, v.boutique_id, 'annulation', v.montant_credit, v.id, 'retour', (select auth.uid()));
  end if;
  if v.montant_avoir > 0 and v.avoir_retour_id is not null then
    update public.retours set avoir_restant = avoir_restant + v.montant_avoir where id = v.avoir_retour_id;
  end if;
  if v.client_id is not null then
    select coalesce(sum(points), 0) into v_pts from public.mouvements_points where vente_id = v.id;
    if v_pts <> 0 then
      insert into public.mouvements_points (client_id, points, vente_id, motif, auteur_id)
      values (v.client_id, -v_pts, v.id, 'Vente annulée', (select auth.uid()));
    end if;
  end if;
end $$;

-- Remboursement d'une dette : en espèces, il entre dans la caisse ouverte.
create function public.rembourser_credit(p_client uuid, p_boutique uuid, p_montant int, p_mode text, p_reference text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.clients; v_session uuid;
begin
  if not public.peut_vendre(p_boutique) then raise exception 'Vous ne pouvez pas encaisser dans cette boutique' using errcode = '42501'; end if;
  select * into c from public.clients where id = p_client;
  if c.id is null then raise exception 'Client introuvable'; end if;
  if p_montant is null or p_montant <= 0 then raise exception 'Montant invalide'; end if;
  if p_montant > public.solde_credit(p_client) then raise exception 'Le client ne doit que % FCFA', public.solde_credit(p_client); end if;
  if p_mode not in ('especes', 'tmoney', 'flooz', 'carte') then raise exception 'Mode de paiement invalide'; end if;
  if p_mode <> 'especes' and coalesce(length(trim(p_reference)), 0) < 4 then raise exception 'Saisissez la référence du paiement'; end if;
  perform pg_advisory_xact_lock(hashtext('cloture:' || p_boutique::text));
  insert into public.mouvements_credit (client_id, boutique_id, nature, montant, mode, reference, auteur_id)
  values (p_client, p_boutique, 'remboursement', p_montant, p_mode, nullif(left(trim(p_reference), 40), ''), (select auth.uid()));
  if p_mode = 'especes' then
    select id into v_session from public.sessions_caisse where boutique_id = p_boutique and statut = 'ouverte';
    if v_session is not null then
      insert into public.mouvements_caisse (session_id, boutique_id, type, montant, motif, auteur_id)
      values (v_session, p_boutique, 'entree', p_montant, left('Remboursement de crédit : ' || c.nom || coalesce(' ' || c.prenom, ''), 200), (select auth.uid()));
    end if;
  end if;
end $$;

-- Retour d'articles : { vente, lignes: [{produit_id, quantite, revendable}], motif, mode, reference? }
create function public.enregistrer_retour(p jsonb)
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
      values (v.boutique_id, v_pid, 'annulation_vente', v_qte, v.id, left('Retour : ' || trim(p->>'motif'), 200), (select auth.uid()));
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

-- Situation d'un client : achats, dette, points, produits achetés souvent.
create function public.situation_client(p_client uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sert_les_clients() then raise exception 'Accès refusé au fichier clients' using errcode = '42501'; end if;
  return jsonb_build_object(
    'solde_credit', public.solde_credit(p_client),
    'points', public.solde_points(p_client),
    'valeur_point', public.regle_fidelite('fidelite_valeur_point'),
    'nb_achats', (select count(*) from public.ventes where client_id = p_client and statut = 'validee'),
    'total_achats', (select coalesce(sum(total), 0) from public.ventes where client_id = p_client and statut = 'validee')
                    - (select coalesce(sum(r.montant), 0) from public.retours r where r.client_id = p_client),
    'derniere_visite', (select max(realisee_le) from public.ventes where client_id = p_client and statut = 'validee'),
    'frequents', coalesce((select jsonb_agg(f) from (
        select p.nom || coalesce(' ' || p.variante, '') as produit, sum(lv.quantite)::int as quantite, count(distinct v.id)::int as fois
          from public.ventes v join public.lignes_vente lv on lv.vente_id = v.id join public.produits p on p.id = lv.produit_id
         where v.client_id = p_client and v.statut = 'validee'
         group by p.id, p.nom, p.variante order by count(distinct v.id) desc, sum(lv.quantite) desc limit 6) f), '[]'::jsonb));
end $$;

revoke execute on function public.sert_les_clients(), public.gere_les_clients(),
  public.enregistrer_client(uuid, text, text, text, text), public.regler_client(uuid, int, boolean),
  public.solde_credit(uuid), public.solde_points(uuid), public.regle_fidelite(text), public.ajuster_points(uuid, int, text),
  public.rembourser_credit(uuid, uuid, int, text, text), public.enregistrer_retour(jsonb), public.situation_client(uuid) from public, anon;
grant execute on function public.sert_les_clients(), public.gere_les_clients(),
  public.enregistrer_client(uuid, text, text, text, text), public.regler_client(uuid, int, boolean),
  public.ajuster_points(uuid, int, text),
  public.rembourser_credit(uuid, uuid, int, text, text), public.enregistrer_retour(jsonb), public.situation_client(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Sauvegarde : clients, crédits, points et retours en font partie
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
  insert into public.clients select * from jsonb_populate_recordset(null::public.clients, coalesce(t->'clients', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('clients', n);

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


  insert into public.retours overriding system value select * from jsonb_populate_recordset(null::public.retours, coalesce(t->'retours', '[]')) on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('retours', n);
  perform setval(pg_get_serial_sequence('public.retours', 'numero'), greatest((select max(numero) from public.retours), 1));
  insert into public.lignes_retour select * from jsonb_populate_recordset(null::public.lignes_retour, coalesce(t->'lignes_retour', '[]')) on conflict do nothing;
  insert into public.mouvements_credit overriding system value
    select * from jsonb_populate_recordset(null::public.mouvements_credit, coalesce(t->'mouvements_credit', '[]')) s order by s.id on conflict do nothing;
  get diagnostics n = row_count; bilan := bilan || jsonb_build_object('mouvements_credit', n);
  perform setval(pg_get_serial_sequence('public.mouvements_credit', 'id'), greatest((select max(id) from public.mouvements_credit), 1));
  insert into public.mouvements_points overriding system value
    select * from jsonb_populate_recordset(null::public.mouvements_points, coalesce(t->'mouvements_points', '[]')) s order by s.id on conflict do nothing;
  perform setval(pg_get_serial_sequence('public.mouvements_points', 'id'), greatest((select max(id) from public.mouvements_points), 1));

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

