-- =====================================================================
-- 00038 Accès par établissement
-- =====================================================================
-- 1. Droits par lieu : la Directrice retire un droit à un compte partout ou
--    seulement dans un lieu précis. Les contrôles en base tiennent compte du
--    lieu de l'opération (vente, réception, inventaire, clôture, dépense, prix,
--    crédit, perte, chaque étape d'un transfert, lecture du stock détaillé,
--    rapports et tableau de bord du lieu).
-- 2. Nouveau droit « stocks_autres_lieux » : retiré, le compte ne voit plus
--    que le stock des lieux où il travaille (recherche de disponibilité,
--    stock d'un autre lieu, magasin général compris).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Droits retirés : partout (lieu vide) ou dans un lieu
-- ---------------------------------------------------------------------
alter table public.droits_retires add column boutique_id uuid references public.boutiques(id) on delete cascade;
alter table public.droits_retires drop constraint droits_retires_pkey;
create unique index droits_retires_unique on public.droits_retires
  (profil_id, droit, coalesce(boutique_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.droits_retires drop constraint droits_retires_droit_check;
alter table public.droits_retires add constraint droits_retires_droit_check check (droit in (
  'ajout_produits', 'modification_prix', 'entrees_stock', 'remises', 'annulations', 'retours', 'inventaires',
  'benefices', 'depenses', 'cloture_caisse', 'rapports', 'exports', 'consultation_stock',
  'transfert_creer', 'transfert_valider', 'transfert_preparer', 'transfert_expedier', 'transfert_recevoir',
  'transfert_ecarts', 'transfert_annuler', 'transfert_consulter', 'pertes_valider', 'ventes_credit', 'stocks_autres_lieux'));

-- Le droit dans un lieu : refusé s'il est retiré partout ou dans ce lieu.
create function public.a_le_droit(p_droit text, p_boutique uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is null
      or not exists (select 1 from public.droits_retires
                      where profil_id = (select auth.uid()) and droit = p_droit
                        and (boutique_id is null or boutique_id = p_boutique))
$$;

-- Sans lieu précisé : le lieu de l'opération en cours s'il est connu
-- (rapports, tableau de bord), sinon seuls les retraits « partout » comptent.
-- Ce réglage ne peut qu'ajouter un refus, jamais en lever un.
create or replace function public.a_le_droit(p_droit text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.a_le_droit(p_droit, nullif(current_setting('maxi.lieu', true), '')::uuid)
$$;

create function public.definir_droit(p_profil uuid, p_droit text, p_autorise boolean, p_boutique uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then raise exception 'Seule la Directrice règle les droits des comptes' using errcode = '42501'; end if;
  if exists (select 1 from public.profils where id = p_profil and role = 'super_admin') then
    raise exception 'Les droits d''une Directrice ne se retirent pas';
  end if;
  if p_boutique is not null and not exists (select 1 from public.boutiques where id = p_boutique and supprimee_le is null) then
    raise exception 'Lieu introuvable' using errcode = '22023';
  end if;
  if p_autorise then
    -- Autoriser partout lève tous les retraits ; dans un lieu, seulement celui de ce lieu.
    delete from public.droits_retires where profil_id = p_profil and droit = p_droit
       and (p_boutique is null or boutique_id = p_boutique);
    if p_boutique is not null and exists (select 1 from public.droits_retires where profil_id = p_profil and droit = p_droit and boutique_id is null) then
      raise exception 'Ce droit est retiré partout : rétablissez-le partout d''abord' using errcode = '22023';
    end if;
  else
    if p_boutique is null then
      delete from public.droits_retires where profil_id = p_profil and droit = p_droit and boutique_id is not null;
    end if;
    insert into public.droits_retires (profil_id, droit, boutique_id, retire_par) values (p_profil, p_droit, p_boutique, (select auth.uid()))
    on conflict do nothing;
  end if;
end $$;

create or replace function public.definir_droit(p_profil uuid, p_droit text, p_autorise boolean)
returns void language sql security definer set search_path = '' as $$
  select public.definir_droit(p_profil, p_droit, p_autorise, null::uuid)
$$;

-- ---------------------------------------------------------------------
-- 2. Contrôles en écriture : le droit du lieu de l'opération
-- ---------------------------------------------------------------------
create or replace function public.verifier_droits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_droit text; v_lieux uuid[];
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  v_lieux := array[(to_jsonb(new)->>'boutique_id')::uuid];
  if tg_table_name = 'ventes' then
    if tg_op = 'INSERT' and new.remise - coalesce(new.remise_fidelite, 0) > 0 then v_droit := 'remises';
    elsif tg_op = 'UPDATE' and old.statut = 'validee' and new.statut = 'annulee' then v_droit := 'annulations'; end if;
  elsif tg_table_name = 'retours' then v_droit := 'retours';
  elsif tg_table_name = 'receptions' then v_droit := 'entrees_stock';
  elsif tg_table_name = 'inventaires' then
    if tg_op = 'INSERT' or (old.statut = 'en_cours' and new.statut = 'valide') then v_droit := 'inventaires'; end if;
  elsif tg_table_name = 'clotures_caisse' then
    if tg_op = 'INSERT' then v_droit := 'cloture_caisse'; end if;
  elsif tg_table_name = 'produits' then
    if tg_op = 'INSERT' then v_droit := 'ajout_produits';
    elsif new.prix_vente is distinct from old.prix_vente then v_droit := 'modification_prix'; end if;
  elsif tg_table_name = 'produits_boutique' then
    if tg_op = 'INSERT' and (new.prix_vente is not null or new.prix_promo is not null) then v_droit := 'modification_prix';
    elsif tg_op = 'UPDATE' and (new.prix_vente is distinct from old.prix_vente or new.prix_promo is distinct from old.prix_promo) then v_droit := 'modification_prix'; end if;
  elsif tg_table_name = 'depenses' then
    if tg_op = 'INSERT' then v_droit := 'depenses'; end if;
  elsif tg_table_name = 'pertes' then
    if tg_op = 'UPDATE' and old.statut = 'en_attente' and new.statut in ('validee', 'refusee') then v_droit := 'pertes_valider'; end if;
  elsif tg_table_name = 'transferts' then
    if tg_op = 'INSERT' then
      if new.statut = 'expedie' then v_droit := 'transfert_expedier'; v_lieux := array[new.source_id];
      else v_droit := 'transfert_creer'; v_lieux := array[new.source_id, new.destination_id]; end if;
    elsif new.statut is distinct from old.statut then
      if new.statut = 'demande' then v_droit := 'transfert_creer'; v_lieux := array[new.source_id, new.destination_id];
      elsif new.statut in ('valide', 'refuse') then v_droit := 'transfert_valider'; v_lieux := array[new.source_id, new.destination_id];
      elsif new.statut = 'annule' then v_droit := 'transfert_annuler'; v_lieux := array[new.source_id, new.destination_id];
      elsif new.statut = 'prepare' then v_droit := 'transfert_preparer'; v_lieux := array[new.source_id];
      elsif new.statut = 'expedie' then v_droit := 'transfert_expedier'; v_lieux := array[new.source_id];
      elsif old.statut = 'ecart' and new.statut = 'recu' then v_droit := 'transfert_ecarts'; v_lieux := array[new.destination_id];
      elsif new.statut in ('recu', 'partiel', 'ecart') then v_droit := 'transfert_recevoir'; v_lieux := array[new.destination_id];
      end if;
    end if;
  end if;
  if v_droit is not null and exists (select 1 from unnest(v_lieux) l where not public.a_le_droit(v_droit, l)) then
    raise exception 'Ce droit vous a été retiré (%) dans ce lieu : voyez la Directrice', replace(v_droit, '_', ' ') using errcode = '42501';
  end if;
  return new;
end $$;
create trigger droits before update on public.pertes for each row execute function public.verifier_droits();
create trigger droits before insert or update on public.transferts for each row execute function public.verifier_droits();

create or replace function public.controler_credit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  if new.nature = 'credit' then
    if not public.a_le_droit('ventes_credit', new.boutique_id) then
      raise exception 'Ce droit vous a été retiré (ventes à crédit) : voyez la Directrice' using errcode = '42501';
    end if;
    if coalesce((select (valeur #>> '{}')::boolean from public.parametres where cle = 'credit_bloquer_si_echu'), true)
       and public.credit_echu(new.client_id) > 0 then
      raise exception 'Crédit refusé : ce client a % FCFA de crédit échu à régler d''abord', public.credit_echu(new.client_id) using errcode = '42501';
    end if;
    new.echeance := coalesce(new.echeance, current_date + public.parametre_entier('credit_delai_jours', 30));
    if new.echeance < current_date then raise exception 'Échéance invalide'; end if;
  else
    new.echeance := null;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 3. Lectures : le droit du lieu de la ligne
-- ---------------------------------------------------------------------
drop policy depenses_droit on public.depenses;
create policy depenses_droit on public.depenses as restrictive for select to authenticated using (public.a_le_droit('depenses', boutique_id));
drop policy mouvements_droit on public.mouvements_stock;
create policy mouvements_droit on public.mouvements_stock as restrictive for select to authenticated using (public.a_le_droit('consultation_stock', boutique_id));
drop policy lots_droit on public.lots;
create policy lots_droit on public.lots as restrictive for select to authenticated using (public.a_le_droit('consultation_stock', boutique_id));
drop policy transferts_droit on public.transferts;
create policy transferts_droit on public.transferts as restrictive for select to authenticated
  using (public.a_le_droit('transfert_consulter', source_id) and public.a_le_droit('transfert_consulter', destination_id));
-- Stock d'un autre lieu (magasin général compris) : masqué sans le droit.
create policy stocks_autres_lieux on public.stocks as restrictive for select to authenticated
  using (public.travaille_dans(boutique_id) or public.a_le_droit('stocks_autres_lieux'));

-- Rapports et tableau de bord : le lieu demandé fixe les droits applicables.
alter function public.rapport(text, uuid, timestamptz, timestamptz) rename to rapport_tous_lieux;
revoke execute on function public.rapport_tous_lieux(text, uuid, timestamptz, timestamptz) from public, anon, authenticated;
create function public.rapport(p_type text, p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform set_config('maxi.lieu', coalesce(p_boutique::text, ''), true);
  r := public.rapport_tous_lieux(p_type, p_boutique, p_debut, p_fin);
  perform set_config('maxi.lieu', '', true);
  return r;
end $$;

create or replace function public.tableau_bord(p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform set_config('maxi.lieu', coalesce(p_boutique::text, ''), true);
  r := public.tableau_bord_brut(p_boutique, p_debut, p_fin);
  if (r->>'finances')::boolean and not public.a_le_droit('benefices') then
    r := r #- '{periode,benefice}' #- '{precedente,benefice}';
    r := jsonb_set(r, '{top}', coalesce((select jsonb_agg(e - 'marge') from jsonb_array_elements(r->'top') e), '[]'));
    r := r || jsonb_build_object('sans_benefices', true);
  end if;
  perform set_config('maxi.lieu', '', true);
  return r;
end $$;

-- Disponibilités et stock d'un autre lieu : seulement ses propres lieux sans le droit.
create or replace function public.disponibilites(p_recherche text)
returns table (produit_id uuid, produit text, marque text, code_barres text, categorie text,
               lieu_id uuid, lieu text, magasin boolean, quantite int)
language sql stable security definer set search_path = '' as $$
  select p.id, p.nom || coalesce(' ' || p.variante, ''), p.marque, p.code_barres, c.nom,
         b.id, b.nom, b.magasin_general, s.quantite
    from public.produits p
    join public.categories c on c.id = p.categorie_id
    join public.stocks s on s.produit_id = p.id and s.quantite > 0
    join public.boutiques b on b.id = s.boutique_id and b.actif
   where public.est_actif() and p.actif
     and (public.travaille_dans(b.id) or public.a_le_droit('stocks_autres_lieux'))
     and length(trim(coalesce(p_recherche, ''))) >= 2
     and (p.nom ilike '%' || trim(p_recherche) || '%' or p.marque ilike '%' || trim(p_recherche) || '%'
          or p.variante ilike '%' || trim(p_recherche) || '%' or p.code_barres = trim(p_recherche))
   order by p.nom, b.magasin_general desc, s.quantite desc
   limit 300
$$;

create or replace function public.stock_du_lieu(p_lieu uuid)
returns table (produit_id uuid, produit text, quantite int)
language sql stable security definer set search_path = '' as $$
  select p.id, p.nom || coalesce(' ' || p.variante, ''), s.quantite
    from public.stocks s
    join public.produits p on p.id = s.produit_id and p.actif
    join public.boutiques b on b.id = s.boutique_id and b.actif
   where public.est_actif() and s.boutique_id = p_lieu and s.quantite > 0
     and (public.travaille_dans(p_lieu) or public.a_le_droit('stocks_autres_lieux'))
   order by p.nom
   limit 2000
$$;

-- ---------------------------------------------------------------------
-- 4. Droits d'exécution
-- ---------------------------------------------------------------------
revoke execute on function public.a_le_droit(text, uuid), public.definir_droit(uuid, text, boolean, uuid),
  public.rapport(text, uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.a_le_droit(text, uuid), public.definir_droit(uuid, text, boolean, uuid), public.rapport(text, uuid, timestamptz, timestamptz) to authenticated;
