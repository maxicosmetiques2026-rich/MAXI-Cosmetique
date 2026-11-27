-- =====================================================================
-- 00012 Multi-boutiques : affectations, nouveaux rôles, prix par boutique,
--       fiche boutique complète (cahier des charges 4.1, 4.3, 5.1, 5.5, 7.3)
-- =====================================================================
-- Avant : un employé = une boutique (profils.boutique_id) et un rôle.
-- Après : un compte unique, et autant d'AFFECTATIONS que de boutiques, chacune
-- avec son rôle (gérant ici, vendeur là). Le rôle global du compte dit
-- seulement s'il est direction, responsable d'enseigne ou employé.
--
-- Qui fait quoi dans une boutique :
--   gérant              tout dans sa boutique (ventes, caisse, stock, transferts, équipe)
--   gestionnaire_stock  réceptions, inventaires, pertes, seuils, expédition des transferts
--   comptable           lit les ventes, paiements et clôtures ; ne vend pas
--   vendeur             vend ; voit ses propres ventes
-- La direction et le responsable de l'enseigne ont les droits du gérant partout
-- dans leur périmètre.

-- ---------------------------------------------------------------------
-- 1. Fiche boutique (cahier 5.1)
-- ---------------------------------------------------------------------
alter table public.boutiques
  add column ville       text check (length(ville) <= 80),
  add column horaires    text check (length(horaires) <= 200),
  add column description text check (length(description) <= 500),
  add column logo_url    text check (length(logo_url) <= 300),
  add column couleur     text check (couleur ~ '^#[0-9a-fA-F]{6}$');

-- ---------------------------------------------------------------------
-- 2. Affectations
-- ---------------------------------------------------------------------
create table public.affectations (
  profil_id    uuid not null references public.profils(id) on delete cascade,
  boutique_id  uuid not null references public.boutiques(id),
  role         public.role_boutique not null,
  cree_le      timestamptz not null default now(),
  cree_par     uuid references public.profils(id),
  primary key (profil_id, boutique_id)
);
create index on public.affectations (boutique_id, role);

alter table public.affectations enable row level security;
-- L'annuaire « qui travaille où » est visible de l'équipe active (chat, transferts).
create policy affectations_lecture on public.affectations for select to authenticated
  using (public.est_actif());
revoke all on public.affectations from anon;
grant select on public.affectations to authenticated;

-- Reprise des comptes existants : gérant et vendeur deviennent des employés affectés.
drop trigger profil_enseigne on public.profils;
drop function public.profil_enseigne_depuis_boutique();
drop trigger profil_membres on public.profils;
alter table public.profils drop constraint perimetre_coherent;

insert into public.affectations (profil_id, boutique_id, role)
select id, boutique_id, role::text::public.role_boutique
  from public.profils where role in ('gerant', 'vendeur') and boutique_id is not null;
update public.profils set role = 'employe', enseigne_id = null where role in ('gerant', 'vendeur');

alter table public.profils drop column boutique_id;
alter table public.profils add constraint perimetre_coherent check (
     (role = 'super_admin'          and enseigne_id is null)
  or (role = 'responsable_enseigne' and enseigne_id is not null)
  or (role = 'employe'              and enseigne_id is null));

-- Le journal sait désormais nommer la ligne d'une affectation (clé = profil).
create or replace function public.journaliser() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_avant jsonb; v_apres jsonb; k text;
begin
  if tg_op in ('UPDATE','DELETE') then v_avant := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_apres := to_jsonb(new); end if;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(v_apres) loop
      if v_avant->k = v_apres->k then v_avant := v_avant - k; v_apres := v_apres - k; end if;
    end loop;
    if v_apres = '{}'::jsonb then return new; end if;
  end if;
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values ((select auth.uid()), tg_op, tg_table_name,
          coalesce(v_apres->>'id', v_avant->>'id', v_apres->>'cle', v_avant->>'cle',
                   v_apres->>'profil_id', v_avant->>'profil_id'), v_avant, v_apres);
  return coalesce(new, old);
end $$;
create trigger audit after insert or update or delete on public.affectations
  for each row execute function public.journaliser();

-- ---------------------------------------------------------------------
-- 3. Fonctions d'accès (mêmes noms : toutes les règles existantes en profitent)
-- ---------------------------------------------------------------------
-- Rôle de l'utilisateur connecté dans une boutique (null s'il n'y travaille pas).
create function public.role_dans(b uuid) returns public.role_boutique
language sql stable security definer set search_path = '' as $$
  select a.role from public.affectations a
    join public.profils p on p.id = a.profil_id and p.actif
   where a.profil_id = (select auth.uid()) and a.boutique_id = b
$$;

create or replace function public.peut_gerer_boutique(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profils p
      join public.boutiques bo on bo.id = b
     where p.id = (select auth.uid()) and p.actif
       and (p.role = 'super_admin'
            or (p.role = 'responsable_enseigne' and p.enseigne_id = bo.enseigne_id)))
    or coalesce(public.role_dans(b) = 'gerant', false)
$$;

create or replace function public.travaille_dans(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.peut_gerer_boutique(b) or public.role_dans(b) is not null
$$;

create function public.peut_gerer_stock(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.peut_gerer_boutique(b) or coalesce(public.role_dans(b) = 'gestionnaire_stock', false)
$$;

create function public.peut_vendre(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.peut_gerer_boutique(b) or coalesce(public.role_dans(b) = 'vendeur', false)
$$;

create function public.peut_voir_finances(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.peut_gerer_boutique(b) or coalesce(public.role_dans(b) = 'comptable', false)
$$;

create or replace function public.peut_gerer_catalogue() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils p
                  where p.id = (select auth.uid()) and p.actif
                    and (p.role in ('super_admin','responsable_enseigne')
                         or exists (select 1 from public.affectations a
                                     where a.profil_id = p.id and a.role in ('gerant','gestionnaire_stock'))))
$$;

-- Qui peut donner quel rôle global : la direction seule nomme direction et
-- responsables ; direction, responsables et gérants créent des employés.
create function public.peut_nommer(p_role public.role_utilisateur, p_enseigne uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare m public.profils;
begin
  m := public.moi();
  if m.id is null then return false; end if;
  if p_role in ('super_admin', 'responsable_enseigne') then return m.role = 'super_admin'; end if;
  if p_role = 'employe' then
    return m.role in ('super_admin', 'responsable_enseigne')
        or exists (select 1 from public.affectations a where a.profil_id = m.id and a.role = 'gerant');
  end if;
  return false;
end $$;

-- Qui peut affecter quel rôle dans quelle boutique : direction partout ;
-- responsable dans son enseigne ; gérant, dans sa boutique, seulement des
-- vendeurs et des gestionnaires de stock.
create function public.peut_affecter(p_role public.role_boutique, p_boutique uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare m public.profils;
begin
  m := public.moi();
  if m.id is null then return false; end if;
  if m.role = 'super_admin' then return exists (select 1 from public.boutiques where id = p_boutique); end if;
  if m.role = 'responsable_enseigne' then
    return exists (select 1 from public.boutiques b where b.id = p_boutique and b.enseigne_id = m.enseigne_id);
  end if;
  return coalesce(p_role in ('vendeur', 'gestionnaire_stock') and public.role_dans(p_boutique) = 'gerant', false);
end $$;

-- Peut-on agir sur ce compte (le désactiver, le déconnecter) : seulement si l'on
-- a le droit sur TOUTES ses affectations, et jamais sur la direction sauf direction.
create function public.peut_gerer_profil(p_profil uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare cible public.profils; m public.profils;
begin
  m := public.moi();
  select * into cible from public.profils where id = p_profil;
  if m.id is null or cible.id is null then return false; end if;
  if m.role = 'super_admin' then return true; end if;
  if cible.role <> 'employe' then return false; end if;
  return not exists (select 1 from public.affectations a
                      where a.profil_id = p_profil and not public.peut_affecter(a.role, a.boutique_id));
end $$;

-- ---------------------------------------------------------------------
-- 4. Gestion des comptes et des affectations (remplace modifier_affectation)
-- ---------------------------------------------------------------------
drop function public.modifier_affectation(uuid, public.role_utilisateur, uuid, uuid, boolean);
drop function public.peut_attribuer(public.role_utilisateur, uuid, uuid);

-- Changer le rôle global ou activer / désactiver un compte. Jamais sur soi-même.
create function public.modifier_compte(p_profil uuid, p_role public.role_utilisateur, p_enseigne uuid, p_actif boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare cible public.profils;
begin
  if p_profil = (select auth.uid()) then
    raise exception 'Vous ne pouvez pas modifier votre propre compte' using errcode = '42501';
  end if;
  select * into cible from public.profils where id = p_profil;
  if cible.id is null or not public.peut_gerer_profil(p_profil) then
    raise exception 'Modification refusée' using errcode = '42501';
  end if;
  if (p_role, p_enseigne) is distinct from (cible.role, cible.enseigne_id)
     and not public.peut_nommer(p_role, p_enseigne) then
    raise exception 'Vous ne pouvez pas attribuer ce rôle' using errcode = '42501';
  end if;
  update public.profils
     set role = p_role, enseigne_id = case when p_role = 'responsable_enseigne' then p_enseigne end, actif = p_actif
   where id = p_profil;
end $$;

-- Affecter un employé à une boutique, ou changer son rôle dans cette boutique.
create function public.affecter(p_profil uuid, p_boutique uuid, p_role public.role_boutique)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actuel public.role_boutique;
begin
  if p_profil = (select auth.uid()) then
    raise exception 'Vous ne pouvez pas modifier vos propres affectations' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profils where id = p_profil and role = 'employe') then
    raise exception 'Seul un compte employé reçoit des affectations';
  end if;
  select role into v_actuel from public.affectations where profil_id = p_profil and boutique_id = p_boutique;
  if not public.peut_affecter(p_role, p_boutique)
     or (v_actuel is not null and not public.peut_affecter(v_actuel, p_boutique)) then
    raise exception 'Vous ne pouvez pas attribuer ce rôle dans cette boutique' using errcode = '42501';
  end if;
  insert into public.affectations (profil_id, boutique_id, role, cree_par)
  values (p_profil, p_boutique, p_role, (select auth.uid()))
  on conflict (profil_id, boutique_id) do update set role = excluded.role;
end $$;

create function public.retirer_affectation(p_profil uuid, p_boutique uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actuel public.role_boutique;
begin
  if p_profil = (select auth.uid()) then
    raise exception 'Vous ne pouvez pas modifier vos propres affectations' using errcode = '42501';
  end if;
  select role into v_actuel from public.affectations where profil_id = p_profil and boutique_id = p_boutique;
  if v_actuel is null then raise exception 'Affectation introuvable'; end if;
  if not public.peut_affecter(v_actuel, p_boutique) then
    raise exception 'Vous ne pouvez pas retirer cette affectation' using errcode = '42501';
  end if;
  delete from public.affectations where profil_id = p_profil and boutique_id = p_boutique;
end $$;

-- Contrôle fait par la fonction serveur creer-utilisateur, au nom de l'appelant.
-- p_affectations : [{"boutique_id": "...", "role": "vendeur"}, ...]
create function public.peut_creer_compte(p_role public.role_utilisateur, p_enseigne uuid, p_affectations jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare a jsonb;
begin
  if not public.peut_nommer(p_role, p_enseigne) then return false; end if;
  if p_role = 'responsable_enseigne' and not exists (select 1 from public.enseignes where id = p_enseigne) then return false; end if;
  if p_role <> 'employe' then return coalesce(jsonb_array_length(p_affectations), 0) = 0; end if;
  if jsonb_typeof(p_affectations) <> 'array' or jsonb_array_length(p_affectations) = 0 then return false; end if;
  for a in select * from jsonb_array_elements(p_affectations) loop
    if not public.peut_affecter((a->>'role')::public.role_boutique, (a->>'boutique_id')::uuid) then return false; end if;
  end loop;
  return true;
end $$;

create or replace function public.deconnecter_appareils(p_profil uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_profil <> (select auth.uid()) then
    if not public.peut_gerer_profil(p_profil) then
      raise exception 'Action non autorisée' using errcode = '42501';
    end if;
  elsif not public.est_actif() then
    raise exception 'Compte inactif' using errcode = '42501';
  end if;
  perform public.revoquer_sessions(p_profil);
end $$;

-- ---------------------------------------------------------------------
-- 5. Boutiques : fiche complète
-- ---------------------------------------------------------------------
drop function public.creer_boutique(uuid, text, text, text, text);
create function public.creer_boutique(
  p_enseigne uuid, p_nom text, p_code text,
  p_adresse text default null, p_telephone text default null, p_ville text default null,
  p_horaires text default null, p_description text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.peut_gerer_enseigne(p_enseigne) then
    raise exception 'Vous ne pouvez pas créer de boutique dans cette enseigne' using errcode = '42501';
  end if;
  insert into public.boutiques (enseigne_id, nom, code, adresse, telephone, ville, horaires, description)
  values (p_enseigne, trim(p_nom), upper(trim(p_code)), nullif(trim(p_adresse), ''), nullif(trim(p_telephone), ''),
          nullif(trim(p_ville), ''), nullif(trim(p_horaires), ''), nullif(trim(p_description), ''))
  returning id into v_id;
  return v_id;
end $$;

drop function public.modifier_boutique(uuid, text, text, text, boolean);
create function public.modifier_boutique(
  p_boutique uuid, p_nom text, p_adresse text, p_telephone text, p_actif boolean,
  p_ville text default null, p_horaires text default null, p_description text default null,
  p_couleur text default null, p_logo_url text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_enseigne uuid;
begin
  select enseigne_id into v_enseigne from public.boutiques where id = p_boutique;
  if v_enseigne is null or not public.peut_gerer_enseigne(v_enseigne) then
    raise exception 'Modification refusée' using errcode = '42501';
  end if;
  update public.boutiques
     set nom = trim(p_nom), adresse = nullif(trim(p_adresse), ''), telephone = nullif(trim(p_telephone), ''),
         actif = p_actif, ville = nullif(trim(p_ville), ''), horaires = nullif(trim(p_horaires), ''),
         description = nullif(trim(p_description), ''), couleur = p_couleur, logo_url = nullif(trim(p_logo_url), '')
   where id = p_boutique;
end $$;

-- ---------------------------------------------------------------------
-- 6. Produits par boutique : activation, prix, promotion, vente en ligne (7.3)
-- ---------------------------------------------------------------------
create table public.produits_boutique (
  boutique_id  uuid not null references public.boutiques(id),
  produit_id   uuid not null references public.produits(id),
  actif        boolean not null default true,         -- vendu dans cette boutique
  prix_vente   int check (prix_vente between 0 and 100000000),   -- null = prix du catalogue
  prix_promo   int check (prix_promo between 0 and 100000000),
  promo_debut  timestamptz,
  promo_fin    timestamptz,
  en_ligne     boolean not null default false,        -- proposé sur la boutique en ligne
  maj_le       timestamptz not null default now(),
  maj_par      uuid references public.profils(id),
  primary key (boutique_id, produit_id),
  check (promo_fin is null or promo_debut is null or promo_fin > promo_debut)
);
create index on public.produits_boutique (produit_id);
alter table public.produits_boutique enable row level security;
create policy produits_boutique_lecture on public.produits_boutique for select to authenticated using (public.est_actif());
revoke all on public.produits_boutique from anon;
grant select on public.produits_boutique to authenticated;
create trigger audit after insert or update or delete on public.produits_boutique
  for each row execute function public.journaliser();

-- Prix réellement appliqué en caisse : promotion en cours, sinon prix de la
-- boutique, sinon prix du catalogue. Null si le produit n'est pas vendu ici.
create function public.prix_effectif(p_boutique uuid, p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select case
           when pb.actif is false then null
           when pb.prix_promo is not null
                and (pb.promo_debut is null or pb.promo_debut <= now())
                and (pb.promo_fin is null or pb.promo_fin > now()) then pb.prix_promo
           else coalesce(pb.prix_vente, p.prix_vente)
         end
    from public.produits p
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
   where p.id = p_produit and p.actif
$$;

create function public.definir_produit_boutique(
  p_boutique uuid, p_produit uuid, p_actif boolean, p_prix int,
  p_prix_promo int default null, p_promo_debut timestamptz default null, p_promo_fin timestamptz default null,
  p_en_ligne boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_base int;
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seul le gérant fixe les prix de sa boutique' using errcode = '42501';
  end if;
  select coalesce(p_prix, prix_vente) into v_base from public.produits where id = p_produit;
  if v_base is null then raise exception 'Produit inconnu'; end if;
  if p_prix_promo is not null and p_prix_promo >= v_base then
    raise exception 'Le prix promotionnel doit être inférieur au prix normal (% FCFA)', v_base;
  end if;
  insert into public.produits_boutique (boutique_id, produit_id, actif, prix_vente, prix_promo, promo_debut, promo_fin, en_ligne, maj_par)
  values (p_boutique, p_produit, coalesce(p_actif, true), p_prix, p_prix_promo, p_promo_debut, p_promo_fin, coalesce(p_en_ligne, false), (select auth.uid()))
  on conflict (boutique_id, produit_id) do update
    set actif = excluded.actif, prix_vente = excluded.prix_vente, prix_promo = excluded.prix_promo,
        promo_debut = excluded.promo_debut, promo_fin = excluded.promo_fin, en_ligne = excluded.en_ligne,
        maj_le = now(), maj_par = excluded.maj_par;
end $$;

-- Catalogue vu depuis une boutique : prix appliqué, promotion, stock, seuil.
create function public.catalogue_boutique(p_boutique uuid)
returns table (produit_id uuid, nom text, marque text, variante text, code_barres text, categorie_id uuid,
               prix int, prix_normal int, en_promo boolean, quantite int, seuil_alerte int, en_ligne boolean)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.nom, p.marque, p.variante, p.code_barres, p.categorie_id,
         public.prix_effectif(p_boutique, p.id),
         coalesce(pb.prix_vente, p.prix_vente),
         public.prix_effectif(p_boutique, p.id) < coalesce(pb.prix_vente, p.prix_vente),
         coalesce(s.quantite, 0), coalesce(s.seuil_alerte, 0), coalesce(pb.en_ligne, false)
    from public.produits p
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
    left join public.stocks s on s.produit_id = p.id and s.boutique_id = p_boutique
   where p.actif and coalesce(pb.actif, true)
   order by p.nom
$$;

-- ---------------------------------------------------------------------
-- 7. Règles de lecture : le comptable voit les ventes et les clôtures
-- ---------------------------------------------------------------------
drop policy ventes_lecture on public.ventes;
create policy ventes_lecture on public.ventes for select to authenticated
  using (vendeur_id = (select auth.uid()) and public.est_actif()
         or public.peut_voir_finances(boutique_id));
drop policy clotures_lecture on public.clotures_caisse;
create policy clotures_lecture on public.clotures_caisse for select to authenticated
  using (public.peut_voir_finances(boutique_id));

-- ---------------------------------------------------------------------
-- 8. Fonctions métier : nouveau partage des droits, prix par boutique
-- ---------------------------------------------------------------------
create or replace function public.receptionner(p_boutique uuid, p_lignes jsonb, p_motif text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_ref uuid := gen_random_uuid(); l jsonb;
begin
  if not public.peut_gerer_stock(p_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock enregistrent une réception' using errcode = '42501';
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

create or replace function public.inventorier(p_boutique uuid, p_lignes jsonb, p_motif text default 'Inventaire')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_ref uuid := gen_random_uuid(); l jsonb; v_actuel int; v_compte int;
begin
  if not public.peut_gerer_stock(p_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock valident un inventaire' using errcode = '42501';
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

create or replace function public.declarer_perte(p_boutique uuid, p_produit uuid, p_quantite int, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.peut_gerer_stock(p_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock déclarent une perte' using errcode = '42501';
  end if;
  if p_quantite <= 0 or coalesce(trim(p_motif), '') = '' then
    raise exception 'Quantité et motif obligatoires';
  end if;
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, motif, auteur_id)
  values (p_boutique, p_produit, 'perte', -p_quantite, trim(p_motif), (select auth.uid()));
end $$;

create or replace function public.definir_seuil(p_boutique uuid, p_produit uuid, p_seuil int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.peut_gerer_stock(p_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock fixent les seuils' using errcode = '42501';
  end if;
  insert into public.stocks (boutique_id, produit_id, seuil_alerte) values (p_boutique, p_produit, p_seuil)
  on conflict (boutique_id, produit_id) do update set seuil_alerte = excluded.seuil_alerte;
end $$;

create or replace function public.refuser_transfert(p_transfert uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_stock(t.source_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock de la boutique sollicitée peuvent refuser' using errcode = '42501';
  end if;
  if t.statut <> 'demande' then raise exception 'Demande déjà traitée'; end if;
  update public.transferts
     set statut = 'refuse', motif_refus = nullif(trim(p_motif), ''), traite_par = (select auth.uid()), traite_le = now()
   where id = p_transfert;
end $$;

create or replace function public.expedier_transfert(p_transfert uuid, p_lignes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int; v_stock int; v_total int := 0;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_stock(t.source_id) then
    raise exception 'Seuls le gérant et le gestionnaire de stock de la boutique sollicitée peuvent expédier' using errcode = '42501';
  end if;
  if t.statut <> 'demande' then raise exception 'Demande déjà traitée'; end if;

  for lt in select * from public.lignes_transfert where transfert_id = p_transfert loop
    select (e->>'quantite')::int into v_qte from jsonb_array_elements(p_lignes) e
     where (e->>'produit_id')::uuid = lt.produit_id;
    v_qte := coalesce(v_qte, 0);
    if v_qte < 0 or v_qte > lt.quantite_demandee then
      raise exception 'Quantité expédiée invalide';
    end if;
    if v_qte > 0 then
      select quantite into v_stock from public.stocks
       where boutique_id = t.source_id and produit_id = lt.produit_id for update;
      if coalesce(v_stock, 0) < v_qte then
        raise exception 'Stock insuffisant pour expédier (% en stock)', coalesce(v_stock, 0);
      end if;
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, auteur_id)
      values (t.source_id, lt.produit_id, 'transfert_sortie', -v_qte, t.id, (select auth.uid()));
    end if;
    update public.lignes_transfert set quantite_expediee = v_qte
     where transfert_id = p_transfert and produit_id = lt.produit_id;
    v_total := v_total + v_qte;
  end loop;

  if v_total = 0 then raise exception 'Rien à expédier : refusez plutôt la demande'; end if;
  update public.transferts set statut = 'expedie', traite_par = (select auth.uid()), traite_le = now() where id = p_transfert;
end $$;

-- Vente : prix de la boutique (promotion comprise), toujours calculé par la base ;
-- plafond de remise selon le rôle DANS cette boutique.
create or replace function public.enregistrer_vente(
  p_id uuid, p_boutique uuid, p_lignes jsonb, p_remise int,
  p_especes int, p_mobile int, p_reference_mobile text, p_realisee_le timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.profils; v_existante public.ventes; l jsonb;
  v_prix int; v_qte int; v_sous_total int := 0; v_total int; v_max_pct int;
begin
  m := public.moi();
  if m.id is null or not public.peut_vendre(p_boutique) then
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
    v_prix := public.prix_effectif(p_boutique, (l->>'produit_id')::uuid);
    if v_prix is null then raise exception 'Produit inconnu ou non vendu dans cette boutique'; end if;
    v_qte := (l->>'quantite')::int;
    if v_qte is null or v_qte < 1 then raise exception 'Quantité invalide'; end if;
    v_sous_total := v_sous_total + v_prix * v_qte;
  end loop;

  if m.role in ('super_admin','responsable_enseigne') then
    v_max_pct := 100;
  else
    select (valeur #>> '{}')::int into v_max_pct from public.parametres
     where cle = case when public.role_dans(p_boutique) = 'gerant' then 'remise_max_pct_gerant' else 'remise_max_pct_vendeur' end;
  end if;
  if coalesce(p_remise, 0) < 0 or coalesce(p_remise, 0) > v_sous_total * coalesce(v_max_pct, 0) / 100 then
    raise exception 'Remise supérieure à votre plafond (% %%)', coalesce(v_max_pct, 0);
  end if;
  v_total := v_sous_total - coalesce(p_remise, 0);

  if coalesce(p_especes, 0) + coalesce(p_mobile, 0) <> v_total then
    raise exception 'Le paiement (% FCFA) ne correspond pas au total (% FCFA)', coalesce(p_especes,0) + coalesce(p_mobile,0), v_total;
  end if;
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
    values (p_id, (l->>'produit_id')::uuid, (l->>'quantite')::int, public.prix_effectif(p_boutique, (l->>'produit_id')::uuid))
    on conflict (vente_id, produit_id) do update set quantite = public.lignes_vente.quantite + excluded.quantite;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, auteur_id)
    values (p_boutique, (l->>'produit_id')::uuid, 'vente', -(l->>'quantite')::int, p_id, m.id);
  end loop;

  return jsonb_build_object('id', p_id, 'numero', (select numero from public.ventes where id = p_id),
                            'total', v_total, 'deja_recue', false);
end $$;

create or replace function public.enregistrer_produit(
  p_id uuid, p_categorie uuid, p_nom text, p_marque text, p_variante text,
  p_code_barres text, p_prix int, p_photo_url text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; m public.profils; v_code text; v_interne boolean := false;
begin
  m := public.moi();
  if not public.peut_gerer_catalogue() then
    raise exception 'Droits insuffisants pour le catalogue' using errcode = '42501';
  end if;
  v_code := nullif(regexp_replace(coalesce(p_code_barres, ''), '\s', '', 'g'), '');

  if p_id is null then
    if v_code is null then v_code := public.generer_code_interne(); v_interne := true; end if;
    insert into public.produits (categorie_id, nom, marque, variante, code_barres, code_interne, prix_vente, photo_url, cree_par)
    values (p_categorie, trim(p_nom), nullif(trim(p_marque), ''), nullif(trim(p_variante), ''),
            v_code, v_interne, p_prix, p_photo_url, m.id)
    returning id into v_id;
  else
    -- Le prix du catalogue vaut pour tout le groupe : chaque boutique ajuste le sien
    -- avec definir_produit_boutique.
    if m.role not in ('super_admin', 'responsable_enseigne') then
      raise exception 'Seuls la direction et les responsables modifient un produit existant' using errcode = '42501';
    end if;
    update public.produits
       set categorie_id = p_categorie, nom = trim(p_nom), marque = nullif(trim(p_marque), ''),
           variante = nullif(trim(p_variante), ''), prix_vente = p_prix,
           photo_url = coalesce(p_photo_url, photo_url),
           code_barres = coalesce(v_code, code_barres)
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.creer_groupe(p_nom text, p_membres uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; m public.profils;
begin
  m := public.moi();
  if m.id is null or (m.role = 'employe'
       and not exists (select 1 from public.affectations a where a.profil_id = m.id and a.role = 'gerant')) then
    raise exception 'Seuls les gérants et au-dessus créent des groupes' using errcode = '42501';
  end if;
  if coalesce(trim(p_nom), '') = '' or cardinality(p_membres) > 200 then raise exception 'Groupe invalide'; end if;
  insert into public.conversations (type, nom, cree_par) values ('groupe', trim(p_nom), m.id) returning id into v_id;
  insert into public.membres (conversation_id, profil_id)
  select v_id, p.id from public.profils p where p.actif and (p.id = any (p_membres) or p.id = m.id)
  on conflict do nothing;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 9. Messagerie : les conversations automatiques suivent les affectations
-- ---------------------------------------------------------------------
create or replace function public.conversations_attendues(p_profil uuid)
returns table (conversation_id uuid, peut_ecrire boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, case when c.type = 'annonces' then p.role in ('super_admin','responsable_enseigne') else true end
    from public.profils p
    join public.conversations c on
         c.type in ('general','annonces')
         -- enseigne : la direction, son responsable, tous ceux qui travaillent dans une de ses boutiques
      or (c.type = 'enseigne' and (p.role = 'super_admin' or c.enseigne_id = p.enseigne_id
            or exists (select 1 from public.affectations a join public.boutiques b on b.id = a.boutique_id
                        where a.profil_id = p.id and b.enseigne_id = c.enseigne_id)))
         -- boutique : ceux qui y sont affectés et le responsable de l'enseigne
      or (c.type = 'boutique' and (exists (select 1 from public.affectations a
                                            where a.profil_id = p.id and a.boutique_id = c.boutique_id)
            or (p.role = 'responsable_enseigne'
                and exists (select 1 from public.boutiques b where b.id = c.boutique_id and b.enseigne_id = p.enseigne_id))))
   where p.id = p_profil and p.actif
$$;

create trigger profil_membres after insert or update of role, enseigne_id, actif on public.profils
  for each row execute function public.profil_synchronise();

create function public.affectation_synchronise() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.synchroniser_membre(coalesce(new.profil_id, old.profil_id));
  return coalesce(new, old);
end $$;
create trigger affectation_membres after insert or update or delete on public.affectations
  for each row execute function public.affectation_synchronise();

-- ---------------------------------------------------------------------
-- 10. Notifications : destinataires selon les affectations
-- ---------------------------------------------------------------------
-- Ceux qui décident pour le stock d'une boutique : gérants, gestionnaires de
-- stock, responsable de l'enseigne.
create or replace function public.responsables_boutique(b uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select a.profil_id as x from public.affectations a join public.profils p on p.id = a.profil_id and p.actif
     where a.boutique_id = b and a.role in ('gerant', 'gestionnaire_stock')
    union all
    select p.id from public.profils p join public.boutiques bo on bo.id = b
     where p.actif and p.role = 'responsable_enseigne' and p.enseigne_id = bo.enseigne_id
  ) t
$$;

create or replace function public.equipe_boutique(b uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select a.profil_id as x from public.affectations a join public.profils p on p.id = a.profil_id and p.actif
     where a.boutique_id = b
    union all select unnest(public.responsables_boutique(b))
  ) t
$$;

-- Remettre les conversations de chacun d'aplomb avec le nouveau modèle.
do $$ declare r record; begin
  for r in select id from public.profils loop perform public.synchroniser_membre(r.id); end loop;
end $$;

-- ---------------------------------------------------------------------
-- 11. Droits
-- ---------------------------------------------------------------------
revoke execute on function
  public.role_dans(uuid), public.peut_gerer_stock(uuid), public.peut_vendre(uuid), public.peut_voir_finances(uuid),
  public.peut_nommer(public.role_utilisateur, uuid), public.peut_affecter(public.role_boutique, uuid),
  public.peut_gerer_profil(uuid),
  public.modifier_compte(uuid, public.role_utilisateur, uuid, boolean),
  public.affecter(uuid, uuid, public.role_boutique), public.retirer_affectation(uuid, uuid),
  public.peut_creer_compte(public.role_utilisateur, uuid, jsonb),
  public.creer_boutique(uuid, text, text, text, text, text, text, text),
  public.modifier_boutique(uuid, text, text, text, boolean, text, text, text, text, text),
  public.prix_effectif(uuid, uuid),
  public.definir_produit_boutique(uuid, uuid, boolean, int, int, timestamptz, timestamptz, boolean),
  public.catalogue_boutique(uuid),
  public.affectation_synchronise()
from public, anon, authenticated;

-- Utilisées par les règles d'accès ou appelées par l'app (chacune vérifie le droit).
grant execute on function
  public.role_dans(uuid), public.peut_gerer_stock(uuid), public.peut_vendre(uuid), public.peut_voir_finances(uuid),
  public.peut_nommer(public.role_utilisateur, uuid), public.peut_affecter(public.role_boutique, uuid),
  public.peut_gerer_profil(uuid),
  public.modifier_compte(uuid, public.role_utilisateur, uuid, boolean),
  public.affecter(uuid, uuid, public.role_boutique), public.retirer_affectation(uuid, uuid),
  public.peut_creer_compte(public.role_utilisateur, uuid, jsonb),
  public.creer_boutique(uuid, text, text, text, text, text, text, text),
  public.modifier_boutique(uuid, text, text, text, boolean, text, text, text, text, text),
  public.prix_effectif(uuid, uuid),
  public.definir_produit_boutique(uuid, uuid, boolean, int, int, timestamptz, timestamptz, boolean),
  public.catalogue_boutique(uuid)
to authenticated;
