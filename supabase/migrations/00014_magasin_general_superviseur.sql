-- =====================================================================
-- 00014 Magasin général et superviseurs (organisation confirmée le 15/11/2026)
-- =====================================================================
-- Rôles utilisés par le groupe :
--   Directrice  (super_admin)  : tout, partout.
--   Gérante     (gerant)       : une boutique ; y voit ventes et stock, et voit
--                                aussi le stock du magasin général.
--   Superviseur (superviseur)  : les boutiques et magasins qui lui sont confiés,
--                                en LECTURE SEULE (ventes, stock, mouvements,
--                                clôtures, transferts).
-- Le magasin général est le dépôt central du groupe, auquel toutes les
-- boutiques sont rattachées : il n'appartient à aucune enseigne.

-- ---------------------------------------------------------------------
-- 1. Le magasin général
-- ---------------------------------------------------------------------
alter table public.boutiques add column magasin_general boolean not null default false;
alter table public.boutiques alter column enseigne_id drop not null;
alter table public.boutiques add constraint enseigne_ou_magasin_general
  check (enseigne_id is not null or magasin_general);
-- Un seul magasin général pour le groupe.
create unique index boutiques_un_magasin_general on public.boutiques (magasin_general) where magasin_general;

create function public.creer_magasin_general(p_nom text, p_code text, p_adresse text default null, p_telephone text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction crée le magasin général' using errcode = '42501';
  end if;
  insert into public.boutiques (enseigne_id, magasin_general, nom, code, adresse, telephone)
  values (null, true, trim(p_nom), upper(trim(p_code)), nullif(trim(p_adresse), ''), nullif(trim(p_telephone), ''))
  returning id into v_id;
  return v_id;
end $$;

-- La direction peut modifier le magasin général (il n'a pas d'enseigne).
create or replace function public.modifier_boutique(
  p_boutique uuid, p_nom text, p_adresse text, p_telephone text, p_actif boolean,
  p_ville text default null, p_horaires text default null, p_description text default null,
  p_couleur text default null, p_logo_url text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.boutiques;
begin
  select * into b from public.boutiques where id = p_boutique;
  if b.id is null
     or not (case when b.enseigne_id is null then public.est_super_admin() else public.peut_gerer_enseigne(b.enseigne_id) end) then
    raise exception 'Modification refusée' using errcode = '42501';
  end if;
  update public.boutiques
     set nom = trim(p_nom), adresse = nullif(trim(p_adresse), ''), telephone = nullif(trim(p_telephone), ''),
         actif = p_actif, ville = nullif(trim(p_ville), ''), horaires = nullif(trim(p_horaires), ''),
         description = nullif(trim(p_description), ''), couleur = p_couleur, logo_url = nullif(trim(p_logo_url), '')
   where id = p_boutique;
end $$;

-- ---------------------------------------------------------------------
-- 2. Lire n'est pas agir : le superviseur lit, il n'agit jamais
-- ---------------------------------------------------------------------
-- Peut AGIR dans une boutique (demander, recevoir, annuler un transfert) :
-- y travailler, sauf comme superviseur.
create function public.peut_agir(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.peut_gerer_boutique(b) or coalesce(public.role_dans(b) <> 'superviseur', false)
$$;

-- Ventes et clôtures : la gérante, la comptable et le superviseur de la boutique les voient.
create or replace function public.peut_voir_finances(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.peut_gerer_boutique(b) or coalesce(public.role_dans(b) in ('comptable', 'superviseur'), false)
$$;

-- Stock : on voit celui des boutiques où l'on travaille (superviseur compris)
-- et celui du magasin général. Plus celui des autres boutiques.
drop policy stocks_lecture on public.stocks;
create policy stocks_lecture on public.stocks for select to authenticated
  using (public.travaille_dans(boutique_id)
         or (public.est_actif() and exists (select 1 from public.boutiques b where b.id = boutique_id and b.magasin_general)));

create or replace function public.demander_transfert(p_source uuid, p_destination uuid, p_lignes jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; l jsonb;
begin
  if not public.peut_agir(p_destination) then
    raise exception 'Vous ne pouvez demander que pour votre boutique' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then
    raise exception 'Aucun produit demandé';
  end if;
  insert into public.transferts (source_id, destination_id, note, demande_par)
  values (p_source, p_destination, nullif(trim(p_note), ''), (select auth.uid())) returning id into v_id;
  for l in select * from jsonb_array_elements(p_lignes) loop
    insert into public.lignes_transfert (transfert_id, produit_id, quantite_demandee)
    values (v_id, (l->>'produit_id')::uuid, (l->>'quantite')::int);
  end loop;
  return v_id;
end $$;

create or replace function public.annuler_transfert(p_transfert uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_agir(t.destination_id) then
    raise exception 'Annulation refusée' using errcode = '42501';
  end if;
  if t.statut <> 'demande' then raise exception 'Seule une demande pas encore traitée peut être annulée'; end if;
  update public.transferts set statut = 'annule', traite_par = (select auth.uid()), traite_le = now() where id = p_transfert;
end $$;

create or replace function public.recevoir_transfert(p_transfert uuid, p_lignes jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_agir(t.destination_id) then
    raise exception 'Seule la boutique destinataire confirme la réception' using errcode = '42501';
  end if;
  if t.statut <> 'expedie' then raise exception 'Ce transfert n''est pas en route'; end if;

  for lt in select * from public.lignes_transfert where transfert_id = p_transfert and quantite_expediee > 0 loop
    v_qte := null;
    if p_lignes is not null then
      select (e->>'quantite')::int into v_qte from jsonb_array_elements(p_lignes) e
       where (e->>'produit_id')::uuid = lt.produit_id;
    end if;
    v_qte := coalesce(v_qte, lt.quantite_expediee);
    if v_qte < 0 or v_qte > lt.quantite_expediee then raise exception 'Quantité reçue invalide'; end if;
    if v_qte > 0 then
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, auteur_id)
      values (t.destination_id, lt.produit_id, 'transfert_entree', v_qte, t.id, (select auth.uid()));
    end if;
    update public.lignes_transfert set quantite_recue = v_qte
     where transfert_id = p_transfert and produit_id = lt.produit_id;
  end loop;
  update public.transferts set statut = 'recu', recu_par = (select auth.uid()), recu_le = now() where id = p_transfert;
end $$;

-- ---------------------------------------------------------------------
-- 3. Droits
-- ---------------------------------------------------------------------
revoke execute on function
  public.creer_magasin_general(text, text, text, text),
  public.modifier_boutique(uuid, text, text, text, boolean, text, text, text, text, text),
  public.peut_agir(uuid)
from public, anon;
grant execute on function
  public.creer_magasin_general(text, text, text, text),
  public.modifier_boutique(uuid, text, text, text, boolean, text, text, text, text, text),
  public.peut_agir(uuid)
to authenticated;
