-- =====================================================================
-- 00021 : fiche produit complète, modifier / retirer un produit,
--         date de péremption, recherche d'un produit dans tous les lieux
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Prix d'achat et date de péremption
-- ---------------------------------------------------------------------
alter table public.produits add column prix_achat int check (prix_achat between 0 and 100000000);
-- La péremption se note à l'entrée en stock (chaque arrivage a la sienne).
alter table public.mouvements_stock add column peremption date;

-- ---------------------------------------------------------------------
-- 2. Créer ou modifier un produit
-- ---------------------------------------------------------------------
-- Création : direction, gérantes et gestionnaires de stock (inchangé).
-- Modification : désormais aussi les gérantes et gestionnaires de stock.
drop function public.enregistrer_produit(uuid, uuid, text, text, text, text, int, text);
create function public.enregistrer_produit(
  p_id uuid, p_categorie uuid, p_nom text, p_marque text, p_variante text,
  p_code_barres text, p_prix int, p_photo_url text default null, p_prix_achat int default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; m public.profils; v_code text; v_interne boolean := false;
begin
  m := public.moi();
  if not public.peut_gerer_catalogue() then
    raise exception 'Droits insuffisants pour le catalogue' using errcode = '42501';
  end if;
  if p_prix_achat is not null and p_prix_achat < 0 then raise exception 'Prix d''achat invalide' using errcode = '22023'; end if;
  v_code := nullif(regexp_replace(coalesce(p_code_barres, ''), '\s', '', 'g'), '');

  if p_id is null then
    if v_code is null then v_code := public.generer_code_interne(); v_interne := true; end if;
    insert into public.produits (categorie_id, nom, marque, variante, code_barres, code_interne, prix_vente, prix_achat, photo_url, cree_par)
    values (p_categorie, trim(p_nom), nullif(trim(p_marque), ''), nullif(trim(p_variante), ''),
            v_code, v_interne, p_prix, p_prix_achat, p_photo_url, m.id)
    returning id into v_id;
  else
    update public.produits
       set categorie_id = p_categorie, nom = trim(p_nom), marque = nullif(trim(p_marque), ''),
           variante = nullif(trim(p_variante), ''), prix_vente = p_prix, prix_achat = p_prix_achat,
           photo_url = coalesce(p_photo_url, photo_url),
           code_barres = coalesce(v_code, code_barres)
     where id = p_id and actif returning id into v_id;
    if v_id is null then raise exception 'Produit introuvable' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 3. Retirer un produit du catalogue
-- ---------------------------------------------------------------------
-- On ne supprime jamais vraiment (ventes et mouvements y renvoient) : le produit
-- est retiré du catalogue, il disparaît des listes, son historique reste.
-- Direction et gérantes seulement.
create function public.retirer_produit(p_produit uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.profils;
begin
  m := public.moi();
  if m.id is null or not (m.role in ('super_admin','responsable_enseigne')
       or exists (select 1 from public.affectations a where a.profil_id = m.id and a.role = 'gerant')) then
    raise exception 'Seules la direction et les gérantes retirent un produit' using errcode = '42501';
  end if;
  update public.produits set actif = false where id = p_produit and actif;
  if not found then raise exception 'Produit introuvable' using errcode = '22023'; end if;
end $$;

-- ---------------------------------------------------------------------
-- 4. Entrée en stock avec date de péremption (par ligne, facultative)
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
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id, peremption)
    values (p_boutique, (l->>'produit_id')::uuid, 'reception', (l->>'quantite')::int, v_ref, p_motif, (select auth.uid()),
            nullif(l->>'peremption', '')::date);
  end loop;
  return v_ref;
end $$;

-- ---------------------------------------------------------------------
-- 5. Où trouver un produit ? (toutes les boutiques et tous les magasins)
-- ---------------------------------------------------------------------
-- Toute l'équipe active peut chercher un produit absent de sa boutique et voir
-- où il est disponible : on ne renvoie que le lieu et la quantité, rien d'autre.
create function public.disponibilites(p_recherche text)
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
     and length(trim(coalesce(p_recherche, ''))) >= 2
     and (p.nom ilike '%' || trim(p_recherche) || '%' or p.marque ilike '%' || trim(p_recherche) || '%'
          or p.variante ilike '%' || trim(p_recherche) || '%' or p.code_barres = trim(p_recherche))
   order by p.nom, b.magasin_general desc, s.quantite desc
   limit 300
$$;

revoke execute on function public.enregistrer_produit(uuid, uuid, text, text, text, text, int, text, int),
  public.retirer_produit(uuid), public.disponibilites(text) from public, anon;
grant execute on function public.enregistrer_produit(uuid, uuid, text, text, text, text, int, text, int),
  public.retirer_produit(uuid), public.disponibilites(text) to authenticated;
