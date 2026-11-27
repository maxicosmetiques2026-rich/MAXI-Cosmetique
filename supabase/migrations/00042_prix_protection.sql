-- =====================================================================
-- 00042 Prix et protection contre les erreurs de vente
-- =====================================================================
-- 1. Prix d'achat confidentiel : la colonne n'est lisible qu'à travers
--    couts_produits(), réservée à la direction, aux gérantes, comptables et
--    gestionnaires de stock. L'état d'un inventaire le masque aux autres.
-- 2. Historique des prix (achat, vente, minimum, prix et promotion d'une
--    boutique) : ancien, nouveau, auteur, date.
-- 3. Prix minimal par produit (direction) et marge minimale réglable : une
--    promotion ne descend jamais sous le minimum ; une vente en dessous
--    (remise d'article ou de panier) n'est permise qu'à la gérante du lieu
--    (droit « vente_sous_minimum », retirable), et la direction en est avertie.
-- 4. Alertes : prix de vente sous le coût d'achat, changement de prix important.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Prix d'achat confidentiel
-- ---------------------------------------------------------------------
create function public.est_direction() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profils where id = (select auth.uid()) and actif and role in ('super_admin', 'responsable_enseigne'))
$$;
create function public.voit_couts() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is null or public.est_direction()
      or exists (select 1 from public.affectations a join public.profils p on p.id = a.profil_id and p.actif
                  where a.profil_id = (select auth.uid()) and a.role in ('gerant', 'comptable', 'gestionnaire_stock'))
$$;

-- Toutes les colonnes restent lisibles, sauf le prix d'achat.
-- (Une colonne ajoutée plus tard doit être ouverte de la même façon ; les tests le vérifient.)
revoke select on public.produits from authenticated, anon;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns where table_schema = 'public' and table_name = 'produits' and column_name <> 'prix_achat';
  execute format('grant select (%s) on public.produits to authenticated', cols);
end $$;

create function public.couts_produits() returns table (produit_id uuid, prix_achat int)
language sql stable security definer set search_path = '' as $$
  select p.id, p.prix_achat from public.produits p where public.voit_couts() and p.prix_achat is not null
$$;

create or replace function public.etat_inventaire(p_inventaire uuid)
returns table (produit_id uuid, produit text, categorie text, prix_achat int, theorique int, comptee int, ecart int, compte boolean, observation text)
language plpgsql stable security definer set search_path = '' as $$
declare i public.inventaires;
begin
  select * into i from public.inventaires x where x.id = p_inventaire;
  if i.id is null or not public.peut_voir_boutique(i.boutique_id) then
    raise exception 'Accès refusé à cet inventaire' using errcode = '42501';
  end if;
  return query
    select p.id, p.nom || coalesce(' ' || p.variante, ''), c.nom, case when public.voit_couts() then p.prix_achat end,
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

-- ---------------------------------------------------------------------
-- 2. Prix minimal, marge minimale
-- ---------------------------------------------------------------------
insert into public.parametres (cle, valeur) values ('marge_minimale_pct', '0'), ('alerte_variation_prix_pct', '30')
on conflict (cle) do nothing;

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
  elsif p_cle like 'remise_active_%' or p_cle = 'credit_bloquer_si_echu' then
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
  elsif p_cle = 'deconnexion_inactivite_min' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre de minutes' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 1440 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'De 0 (jamais) à 1 440 minutes' using errcode = '22023';
    end if;
  elsif p_cle in ('credit_delai_jours', 'fournisseur_delai_jours') then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre de jours' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 1 or v_nb > 365 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'De 1 à 365 jours' using errcode = '22023';
    end if;
  elsif p_cle = 'promo_globale_pct' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un pourcentage' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 90 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'La promotion va de 0 à 90 %%' using errcode = '22023';
    end if;
  elsif p_cle in ('promo_globale_debut', 'promo_globale_fin') then
    -- Une chaîne vide : pas de date.
    if jsonb_typeof(p_valeur) <> 'string' then
      raise exception 'Valeur attendue : une date' using errcode = '22023';
    end if;
    if (p_valeur #>> '{}') <> '' then
      perform (p_valeur #>> '{}')::timestamptz;
    end if;
  elsif p_cle in ('marge_minimale_pct', 'alerte_variation_prix_pct') then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un pourcentage' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 90 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'Un pourcentage entier de 0 à 90' using errcode = '22023';
    end if;
  elsif p_cle = 'promo_globale_active' then
    if jsonb_typeof(p_valeur) <> 'boolean' then
      raise exception 'Valeur attendue : activée ou désactivée' using errcode = '22023';
    end if;
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
  if p_cle in ('promo_globale_debut', 'promo_globale_fin') and exists (
       select 1 from public.parametres d, public.parametres f
        where d.cle = 'promo_globale_debut' and f.cle = 'promo_globale_fin'
          and (d.valeur #>> '{}') <> '' and (f.valeur #>> '{}') <> ''
          and (f.valeur #>> '{}')::timestamptz <= (d.valeur #>> '{}')::timestamptz) then
    raise exception 'La fin de la promotion doit suivre son début' using errcode = '22023';
  end if;
end $$;

alter table public.produits add column prix_minimum int check (prix_minimum between 0 and 100000000);
grant select (prix_minimum) on public.produits to authenticated;

-- Minimum de vente : le plus haut entre le prix minimal du produit et le prix
-- qui garde la marge minimale réglée (si un prix d'achat est connu).
create function public.minimum_vente(p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select nullif(greatest(coalesce(p.prix_minimum, 0),
                         case when public.parametre_entier('marge_minimale_pct', 0) > 0 and p.prix_achat is not null
                              then ceil(p.prix_achat * 100.0 / (100 - public.parametre_entier('marge_minimale_pct', 0)))::int else 0 end), 0)
    from public.produits p where p.id = p_produit
$$;

create function public.definir_prix_minimum(p_produit uuid, p_minimum int) returns void
language plpgsql security definer set search_path = '' as $$
declare v_prix int;
begin
  if not public.est_direction() then raise exception 'Seule la direction fixe le prix minimal' using errcode = '42501'; end if;
  if not public.a_le_droit('modification_prix') then raise exception 'Ce droit vous a été retiré (modification prix)' using errcode = '42501'; end if;
  select prix_vente into v_prix from public.produits where id = p_produit;
  if v_prix is null then raise exception 'Produit inconnu' using errcode = '22023'; end if;
  if p_minimum is not null and (p_minimum < 0 or p_minimum > v_prix) then
    raise exception 'Le prix minimal va de 0 au prix de vente (% FCFA)', v_prix using errcode = '22023';
  end if;
  update public.produits set prix_minimum = nullif(p_minimum, 0) where id = p_produit;
end $$;

-- Prix de vente du catalogue jamais sous le minimum fixé.
create function public.coherence_prix() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  if new.prix_minimum is not null and new.prix_vente < new.prix_minimum then
    raise exception 'Le prix de vente (% FCFA) est sous le prix minimal (% FCFA)', new.prix_vente, new.prix_minimum using errcode = '22023';
  end if;
  return new;
end $$;
create trigger coherence_prix before insert or update on public.produits for each row execute function public.coherence_prix();

create or replace function public.definir_produit_boutique(
  p_boutique uuid, p_produit uuid, p_actif boolean, p_prix int,
  p_prix_promo int default null, p_promo_debut timestamptz default null, p_promo_fin timestamptz default null,
  p_en_ligne boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_base int; v_min int;
begin
  if not public.peut_gerer_boutique(p_boutique) then
    raise exception 'Seul le gérant fixe les prix de sa boutique' using errcode = '42501';
  end if;
  select coalesce(p_prix, prix_vente) into v_base from public.produits where id = p_produit;
  if v_base is null then raise exception 'Produit inconnu'; end if;
  if p_prix_promo is not null and p_prix_promo >= v_base then
    raise exception 'Le prix promotionnel doit être inférieur au prix normal (% FCFA)', v_base;
  end if;
  -- Sous le prix minimal : seule la direction accorde un prix spécial.
  v_min := public.minimum_vente(p_produit);
  if v_min is not null and least(coalesce(p_prix, v_base), coalesce(p_prix_promo, v_base)) < v_min and not public.est_direction() then
    raise exception 'Prix inférieur au minimum autorisé (% FCFA) : seule la direction accorde un prix spécial', v_min using errcode = '42501';
  end if;
  insert into public.produits_boutique (boutique_id, produit_id, actif, prix_vente, prix_promo, promo_debut, promo_fin, en_ligne, maj_par)
  values (p_boutique, p_produit, coalesce(p_actif, true), p_prix, p_prix_promo, p_promo_debut, p_promo_fin, coalesce(p_en_ligne, false), (select auth.uid()))
  on conflict (boutique_id, produit_id) do update
    set actif = excluded.actif, prix_vente = excluded.prix_vente, prix_promo = excluded.prix_promo,
        promo_debut = excluded.promo_debut, promo_fin = excluded.promo_fin, en_ligne = excluded.en_ligne,
        maj_le = now(), maj_par = excluded.maj_par;
end $$;

-- Prix appliqué : une promotion (du produit ou générale) ne descend jamais
-- sous le minimum de vente, et le prix ne dépasse jamais le prix normal.
create or replace function public.prix_effectif(p_boutique uuid, p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select case
           when pb.actif is false then null
           else least(coalesce(pb.prix_vente, p.prix_vente), greatest(
             least(
               case when pb.prix_promo is not null
                         and (pb.promo_debut is null or pb.promo_debut <= now())
                         and (pb.promo_fin is null or pb.promo_fin > now()) then pb.prix_promo end,
               round(coalesce(pb.prix_vente, p.prix_vente) * (100 - public.promo_globale_pct()) / 100.0)::int,
               coalesce(pb.prix_vente, p.prix_vente)),
             public.minimum_vente(p.id)))
         end
    from public.produits p
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
   where p.id = p_produit and p.actif
$$;

-- ---------------------------------------------------------------------
-- 3. Ventes sous le minimum
-- ---------------------------------------------------------------------
alter table public.droits_retires drop constraint droits_retires_droit_check;
alter table public.droits_retires add constraint droits_retires_droit_check check (droit in (
  'ajout_produits', 'modification_prix', 'entrees_stock', 'remises', 'annulations', 'retours', 'inventaires',
  'benefices', 'depenses', 'cloture_caisse', 'rapports', 'exports', 'consultation_stock',
  'transfert_creer', 'transfert_valider', 'transfert_preparer', 'transfert_expedier', 'transfert_recevoir',
  'transfert_ecarts', 'transfert_annuler', 'transfert_consulter', 'pertes_valider', 'ventes_credit', 'stocks_autres_lieux',
  'vente_sous_minimum'));

create function public.peut_vendre_sous_minimum(p_boutique uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.peut_gerer_boutique(p_boutique) and public.a_le_droit('vente_sous_minimum', p_boutique)
$$;

-- Ligne par ligne : produit retiré de la vente, puis prix net de la ligne.
create or replace function public.controler_ligne_vente() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_boutique uuid; v_nom text; v_motif text; v_min int; v_net numeric;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  select boutique_id into v_boutique from public.ventes where id = new.vente_id;
  select p.nom || coalesce(' ' || p.variante, ''), coalesce(case when p.vente_bloquee then p.motif_blocage end, case when pb.vente_bloquee then pb.motif_blocage end)
    into v_nom, v_motif
    from public.produits p left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = v_boutique
   where p.id = new.produit_id and (p.vente_bloquee or coalesce(pb.vente_bloquee, false));
  if v_nom is not null then
    raise exception '« % » n''est pas disponible à la vente (%)', v_nom, coalesce(v_motif, 'retiré de la vente') using errcode = '42501';
  end if;
  v_min := public.minimum_vente(new.produit_id);
  v_net := (new.prix_unitaire::numeric * new.quantite - coalesce(new.remise, 0)) / new.quantite;
  if v_min is not null and v_net < v_min and not public.peut_vendre_sous_minimum(v_boutique) then
    raise exception '« % » : prix minimal % FCFA (prix demandé % FCFA). Seule la gérante peut vendre en dessous.',
      (select nom || coalesce(' ' || variante, '') from public.produits where id = new.produit_id), v_min, round(v_net) using errcode = '42501';
  end if;
  return new;
end $$;

-- La vente entière, une fois toutes ses lignes posées (remise de panier comprise,
-- remise de fidélité exclue) : jamais sous la somme des minimums sans autorisation.
create function public.controler_vente_minimum() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v public.ventes; v_min bigint;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return null; end if;
  select * into v from public.ventes where id = new.vente_id;
  if v.id is null or v.statut <> 'validee' then return null; end if;
  select sum(coalesce(public.minimum_vente(l.produit_id), 0)::bigint * l.quantite) into v_min from public.lignes_vente l where l.vente_id = v.id;
  if v_min > 0 and v.total + coalesce(v.remise_fidelite, 0) < v_min then
    if not public.peut_vendre_sous_minimum(v.boutique_id) then
      raise exception 'Vente sous les prix minimaux (% FCFA au moins hors fidélité, % FCFA demandés). Seule la gérante peut l''accorder.',
        v_min, v.total + coalesce(v.remise_fidelite, 0) using errcode = '42501';
    end if;
    perform public.notifier(public.directrices(), 'stock', 'important', 'Vente sous le prix minimal',
      (select nom from public.boutiques where id = v.boutique_id) || ' : ticket n° ' || v.numero || ', ' || (v.total + coalesce(v.remise_fidelite, 0)) || ' FCFA pour ' || v_min || ' FCFA de minimum',
      '/boutique/' || v.boutique_id || '/facturation', 'sous-minimum:' || v.id);
  end if;
  return null;
end $$;
create constraint trigger minimum_vente after insert on public.lignes_vente deferrable initially deferred
  for each row execute function public.controler_vente_minimum();

create or replace function public.restaurer_sauvegarde(p_doc jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b jsonb; n int; t jsonb;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut restaurer la base.' using errcode = '42501';
  end if;
  if p_doc ? 'empreinte' and md5((p_doc->'tables')::text) is distinct from p_doc->>'empreinte' then
    raise exception 'Sauvegarde altérée : son empreinte ne correspond pas à son contenu.' using errcode = '22023';
  end if;
  perform set_config('maxi.restauration', 'oui', true);
  b := public.restaurer_sauvegarde_brut(p_doc);
  t := coalesce(p_doc->'tables', '{}');

  -- Pertes : un lot reconstruit porte un nouvel identifiant ; la perte garde sa trace sans lot.
  insert into public.pertes overriding system value
    select (jsonb_populate_record(null::public.pertes, e || jsonb_build_object('lot_id',
              case when exists (select 1 from public.lots l where l.id = (e->>'lot_id')::uuid) then e->'lot_id' else 'null'::jsonb end))).*
      from jsonb_array_elements(coalesce(t->'pertes', '[]')) e
    on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('pertes', n);
  perform setval(pg_get_serial_sequence('public.pertes', 'numero'), greatest((select max(numero) from public.pertes), 1));

  -- Transferts : routes autorisées et historique des étapes.
  insert into public.routes_transfert select * from jsonb_populate_recordset(null::public.routes_transfert, coalesce(t->'routes_transfert', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('routes_transfert', n);
  insert into public.etapes_transfert overriding system value
    select s.* from jsonb_populate_recordset(null::public.etapes_transfert, coalesce(t->'etapes_transfert', '[]')) s
     where exists (select 1 from public.transferts x where x.id = s.transfert_id) order by s.id on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('etapes_transfert', n);
  perform setval(pg_get_serial_sequence('public.etapes_transfert', 'id'), greatest((select max(id) from public.etapes_transfert), 1));

  -- Droits retirés : seulement pour les comptes qui existent encore.
  insert into public.droits_retires (profil_id, droit, retire_par, retire_le, boutique_id)
    select s.profil_id, s.droit, s.retire_par, s.retire_le, s.boutique_id
      from jsonb_populate_recordset(null::public.droits_retires, coalesce(t->'droits_retires', '[]')) s
     where exists (select 1 from public.profils p where p.id = s.profil_id and p.role <> 'super_admin')
       and (s.boutique_id is null or exists (select 1 from public.boutiques x where x.id = s.boutique_id))
    on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('droits_retires', n);

  -- Finances, dans l'ordre des dépendances.
  insert into public.comptes_tresorerie select * from jsonb_populate_recordset(null::public.comptes_tresorerie, coalesce(t->'comptes_tresorerie', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('comptes_tresorerie', n);
  insert into public.factures select * from jsonb_populate_recordset(null::public.factures, coalesce(t->'factures', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('factures', n);
  insert into public.depenses overriding system value
    select * from jsonb_populate_recordset(null::public.depenses, coalesce(t->'depenses', '[]')) s order by s.numero on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('depenses', n);
  perform setval(pg_get_serial_sequence('public.depenses', 'numero'), greatest((select max(numero) from public.depenses), 1));
  insert into public.mouvements_tresorerie overriding system value
    select * from jsonb_populate_recordset(null::public.mouvements_tresorerie, coalesce(t->'mouvements_tresorerie', '[]')) s order by s.id on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('mouvements_tresorerie', n);
  perform setval(pg_get_serial_sequence('public.mouvements_tresorerie', 'id'), greatest((select max(id) from public.mouvements_tresorerie), 1));
  insert into public.budgets select * from jsonb_populate_recordset(null::public.budgets, coalesce(t->'budgets', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('budgets', n);

  -- Ressources humaines : le lien vers un compte disparu est retiré.
  insert into public.employes
    select (jsonb_populate_record(null::public.employes, e || jsonb_build_object('profil_id',
              case when exists (select 1 from public.profils p where p.id = (e->>'profil_id')::uuid) then e->'profil_id' else 'null'::jsonb end))).*
      from jsonb_array_elements(coalesce(t->'employes', '[]')) e
    on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('employes', n);
  insert into public.presences select * from jsonb_populate_recordset(null::public.presences, coalesce(t->'presences', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('presences', n);
  insert into public.conges select * from jsonb_populate_recordset(null::public.conges, coalesce(t->'conges', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('conges', n);
  insert into public.bulletins (id, employe_id, mois, salaire_base, primes, retenues, avances, jours_absence, note, statut, compte_id, paye_le, paye_par, cree_le)
    select s.id, s.employe_id, s.mois, s.salaire_base, s.primes, s.retenues, s.avances, s.jours_absence, s.note, s.statut, s.compte_id, s.paye_le, s.paye_par, s.cree_le
      from jsonb_populate_recordset(null::public.bulletins, coalesce(t->'bulletins', '[]')) s on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('bulletins', n);
  insert into public.avances select * from jsonb_populate_recordset(null::public.avances, coalesce(t->'avances', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('avances', n);

  -- Le drapeau reste levé jusqu'à la fin de la transaction : les contrôles différés
  -- (prix minimal des ventes) ne rejugent pas l'historique restauré.
  return b;
end $$;

-- ---------------------------------------------------------------------
-- 4. Historique des prix et alertes
-- ---------------------------------------------------------------------
create table public.historique_prix (
  id           bigint generated always as identity primary key,
  produit_id   uuid not null references public.produits(id),
  boutique_id  uuid references public.boutiques(id),           -- vide : prix du catalogue
  champ        text not null check (champ in ('prix_vente', 'prix_achat', 'prix_minimum', 'prix_promo')),
  ancien       int,
  nouveau      int,
  auteur_id    uuid references public.profils(id),
  le           timestamptz not null default now()
);
create index on public.historique_prix (produit_id, le desc);
create trigger inalterable before update or delete on public.historique_prix for each row execute function public.interdire_modification();
alter table public.historique_prix enable row level security;
create policy historique_prix_lecture on public.historique_prix for select to authenticated using (public.voit_couts());
revoke all on public.historique_prix from anon;
grant select on public.historique_prix to authenticated;

create function public.suivre_prix() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_boutique uuid; v_produit uuid; v_achat int; v_vente int; v_ancien_vente int; v_seuil int; v_nom text; v_dest uuid[]; v_achat_change boolean := false;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return null; end if;
  if tg_table_name = 'produits' then
    v_produit := new.id; v_achat := new.prix_achat; v_vente := new.prix_vente;
    v_ancien_vente := case when tg_op = 'UPDATE' then old.prix_vente end;
    if tg_op = 'UPDATE' then
      v_achat_change := old.prix_achat is distinct from new.prix_achat;
      insert into public.historique_prix (produit_id, champ, ancien, nouveau, auteur_id)
      select new.id, c, a, n, (select auth.uid()) from (values ('prix_vente', old.prix_vente, new.prix_vente), ('prix_achat', old.prix_achat, new.prix_achat),
                                                               ('prix_minimum', old.prix_minimum, new.prix_minimum)) x(c, a, n)
       where a is distinct from n;
    end if;
  else
    v_boutique := new.boutique_id; v_produit := new.produit_id;
    select prix_achat, prix_vente into v_achat, v_vente from public.produits where id = new.produit_id;
    v_ancien_vente := coalesce(case when tg_op = 'UPDATE' then old.prix_vente end, v_vente);
    v_vente := coalesce(new.prix_vente, v_vente);
    insert into public.historique_prix (produit_id, boutique_id, champ, ancien, nouveau, auteur_id)
    select new.produit_id, new.boutique_id, c, a, n, (select auth.uid()) from (values
      ('prix_vente', case when tg_op = 'UPDATE' then old.prix_vente end, new.prix_vente),
      ('prix_promo', case when tg_op = 'UPDATE' then old.prix_promo end, new.prix_promo)) x(c, a, n)
     where a is distinct from n;
  end if;
  select nom || coalesce(' ' || variante, '') into v_nom from public.produits where id = v_produit;
  v_dest := public.directrices() || case when v_boutique is not null then public.responsables_boutique(v_boutique) else '{}'::uuid[] end;
  -- Prix de vente sous le coût d'achat.
  if v_achat is not null and v_vente < v_achat and (tg_op = 'INSERT' or v_ancien_vente is distinct from v_vente or v_achat_change) then
    perform public.notifier(v_dest, 'stock', 'urgent', 'Prix de vente sous le coût',
      v_nom || ' : vendu ' || v_vente || ' FCFA, acheté ' || v_achat || ' FCFA', '/', 'sous-cout:' || v_produit || ':' || coalesce(v_boutique::text, 'catalogue'));
  end if;
  -- Changement de prix important.
  v_seuil := public.parametre_entier('alerte_variation_prix_pct', 30);
  if v_seuil > 0 and v_ancien_vente > 0 and v_vente is distinct from v_ancien_vente
     and abs(v_vente - v_ancien_vente) * 100 >= v_seuil * v_ancien_vente then
    perform public.notifier(v_dest, 'stock', 'important', 'Changement de prix important',
      v_nom || ' : ' || v_ancien_vente || ' → ' || v_vente || ' FCFA' || case when v_boutique is not null then ' (' || (select nom from public.boutiques where id = v_boutique) || ')' else '' end,
      '/', 'variation-prix:' || v_produit || ':' || now()::date);
  end if;
  return null;
end $$;
create trigger prix_suivis after insert or update on public.produits for each row execute function public.suivre_prix();
create trigger prix_suivis after insert or update on public.produits_boutique for each row execute function public.suivre_prix();

-- ---------------------------------------------------------------------
-- 5. Catalogue de la caisse : avec le minimum de vente
-- ---------------------------------------------------------------------
drop function public.catalogue_boutique(uuid);
create function public.catalogue_boutique(p_boutique uuid)
returns table (produit_id uuid, nom text, marque text, variante text, code_barres text, categorie_id uuid,
               prix int, prix_normal int, en_promo boolean, quantite int, seuil_alerte int, en_ligne boolean,
               vente_bloquee boolean, motif_blocage text, prix_minimum int)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.nom, p.marque, p.variante, p.code_barres, p.categorie_id,
         public.prix_effectif(p_boutique, p.id),
         coalesce(pb.prix_vente, p.prix_vente),
         public.prix_effectif(p_boutique, p.id) < coalesce(pb.prix_vente, p.prix_vente),
         coalesce(s.quantite, 0), coalesce(s.seuil_alerte, 0), coalesce(pb.en_ligne, false),
         p.vente_bloquee or coalesce(pb.vente_bloquee, false),
         coalesce(case when p.vente_bloquee then p.motif_blocage end, case when pb.vente_bloquee then pb.motif_blocage end),
         public.minimum_vente(p.id)
    from public.produits p
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
    left join public.stocks s on s.produit_id = p.id and s.boutique_id = p_boutique
   where p.actif and coalesce(pb.actif, true)
   order by p.nom
$$;

-- ---------------------------------------------------------------------
-- 6. Droits d'exécution
-- ---------------------------------------------------------------------
revoke execute on function public.est_direction(), public.voit_couts(), public.couts_produits(), public.minimum_vente(uuid),
  public.definir_prix_minimum(uuid, int), public.coherence_prix(), public.peut_vendre_sous_minimum(uuid),
  public.controler_vente_minimum(), public.suivre_prix(), public.catalogue_boutique(uuid) from public, anon;
revoke execute on function public.coherence_prix(), public.controler_vente_minimum(), public.suivre_prix() from authenticated;
grant execute on function public.est_direction(), public.voit_couts(), public.couts_produits(), public.minimum_vente(uuid),
  public.definir_prix_minimum(uuid, int), public.peut_vendre_sous_minimum(uuid), public.catalogue_boutique(uuid) to authenticated;

-- Recherche par code-barres : même règle pour le prix d'achat.
create or replace function public.produit_par_code(p_code text) returns public.produits
language plpgsql stable security definer set search_path = '' as $$
declare r public.produits;
begin
  if not public.est_actif() then return null; end if;
  select * into r from public.produits where code_barres = regexp_replace(p_code, '\s', '', 'g') and actif;
  if r.id is not null and not public.voit_couts() then r.prix_achat := null; end if;
  return r;
end $$;
revoke execute on function public.produit_par_code(text) from public, anon;
grant execute on function public.produit_par_code(text) to authenticated;
