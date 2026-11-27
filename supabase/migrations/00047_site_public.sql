-- =====================================================================
-- 00047 Site public, lot 1 : vitrine et catalogue en ligne
-- =====================================================================
-- Le site lit les mêmes produits, prix, stocks et boutiques que l'application.
-- Les visiteurs (rôle anon) n'ont accès à AUCUNE table : seulement à des
-- fonctions qui renvoient des champs choisis (jamais de prix d'achat, de
-- quantités exactes sauf si la direction l'autorise, ni de données internes).

-- ---------------------------------------------------------------------
-- 1. Champs de vitrine
-- ---------------------------------------------------------------------
alter table public.produits
  add column details      text check (length(details) <= 4000),        -- description détaillée
  add column conseils     text check (length(conseils) <= 2000),       -- conseils d'utilisation
  add column galerie      text[] not null default '{}' check (cardinality(galerie) <= 8),
  add column recommande   boolean not null default false,               -- mis en avant sur le site
  add column publie_le    timestamptz;
grant select (details, conseils, galerie, recommande, publie_le) on public.produits to authenticated;

alter table public.categories
  add column description text check (length(description) <= 300),
  add column image       text check (length(image) <= 300),
  add column visible_site boolean not null default true;

alter table public.boutiques
  add column whatsapp     text check (whatsapp ~ '^\+?[0-9 ]{8,20}$'),
  add column lien_carte   text check (lien_carte ~ '^https://'),
  add column visible_site boolean not null default true;

-- Réglages du site : une seule ligne, modifiée par la direction.
create table public.site_reglages (
  id                  boolean primary key default true check (id),
  nom                 text not null default 'MAXI Cosmétiques' check (length(nom) between 2 and 80),
  slogan              text not null default 'La beauté à portée de main' check (length(slogan) <= 160),
  a_propos            text not null default '' check (length(a_propos) <= 4000),
  vision              text not null default '' check (length(vision) <= 1500),
  valeurs             text not null default '' check (length(valeurs) <= 1500),
  services            text not null default '' check (length(services) <= 1500),
  telephone           text check (telephone ~ '^\+?[0-9 ]{8,20}$'),
  whatsapp            text check (whatsapp ~ '^\+?[0-9 ]{8,20}$'),
  email               text check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  adresse             text check (length(adresse) <= 200),
  facebook            text check (facebook ~ '^https://'),
  instagram           text check (instagram ~ '^https://'),
  tiktok              text check (tiktok ~ '^https://'),
  afficher_ruptures   boolean not null default true,    -- montrer les produits épuisés
  afficher_quantites  boolean not null default false,   -- montrer le nombre exact en stock
  seuil_stock_limite  int not null default 3 check (seuil_stock_limite between 0 and 1000),
  jours_nouveaute     int not null default 30 check (jours_nouveaute between 1 and 365),
  sections_accueil    jsonb not null default '["bannieres","promotions","nouveautes","meilleures_ventes","categories","recommandes","plus_consultes","boutiques","a_propos"]'
                      check (jsonb_typeof(sections_accueil) = 'array'),
  maj_le              timestamptz not null default now()
);
insert into public.site_reglages default values;
alter table public.site_reglages enable row level security;
create policy site_reglages_lecture on public.site_reglages for select to authenticated using (public.est_actif());
grant select on public.site_reglages to authenticated;
create trigger audit after insert or update or delete on public.site_reglages for each row execute function public.journaliser();

-- Consultations de produits (anonymes, agrégées par jour) : « les plus consultés ».
create table public.site_consultations (
  produit_id uuid not null references public.produits(id),
  jour       date not null default current_date,
  vues       int  not null default 0,
  primary key (produit_id, jour)
);
alter table public.site_consultations enable row level security;
create policy site_consultations_lecture on public.site_consultations for select to authenticated using (public.est_actif());
grant select on public.site_consultations to authenticated;

-- ---------------------------------------------------------------------
-- 2. Prix et disponibilité affichés en ligne
-- ---------------------------------------------------------------------
-- Prix du catalogue, promotion générale comprise, jamais sous le minimum de vente.
create function public.site_prix(p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select least(p.prix_vente, greatest(round(p.prix_vente * (100 - public.promo_globale_pct()) / 100.0)::int,
                                      coalesce(public.minimum_vente(p.id), 0)))
    from public.produits p where p.id = p_produit
$$;

-- Stock vendable : boutiques actives et visibles (pas le magasin général).
create function public.site_stock(p_produit uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(greatest(s.quantite, 0)), 0)::int
    from public.stocks s join public.boutiques b on b.id = s.boutique_id
   where s.produit_id = p_produit and b.actif and b.supprimee_le is null and not b.magasin_general
     and not exists (select 1 from public.produits_boutique pb
                      where pb.boutique_id = b.id and pb.produit_id = p_produit and (not pb.actif or pb.vente_bloquee))
$$;

-- Produits visibles : publiés, actifs, catégorie visible.
create view public.site_produits_visibles with (security_invoker = false) as
  select p.id, p.nom, p.marque, p.variante, p.reference, p.code_barres, p.description, p.details, p.conseils,
         p.photo_url, p.galerie, p.recommande, p.est_pack, p.vente_bloquee, p.categorie_id,
         coalesce(c.parent_id, c.id) as categorie_racine,
         coalesce(p.publie_le, p.cree_le) as publie_le,
         p.prix_vente as prix_normal, public.site_prix(p.id) as prix,
         public.site_stock(p.id) as stock
    from public.produits p join public.categories c on c.id = p.categorie_id
    left join public.categories cp on cp.id = c.parent_id
   where p.publie and p.actif and c.actif and c.visible_site and coalesce(cp.actif and cp.visible_site, true);
revoke all on public.site_produits_visibles from public, anon, authenticated;

create function public.site_disponibilite(p_stock int, p_bloque boolean) returns text
language sql stable security definer set search_path = '' as $$
  select case when p_bloque then 'indisponible'
              when p_stock <= 0 then 'rupture'
              when p_stock <= (select seuil_stock_limite from public.site_reglages) then 'limite'
              else 'disponible' end
$$;

-- Carte produit renvoyée au site.
create function public.site_carte(v public.site_produits_visibles) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', v.id, 'nom', v.nom, 'marque', v.marque, 'variante', v.variante, 'photo', v.photo_url,
    'prix', v.prix, 'prix_normal', v.prix_normal, 'promo', v.prix < v.prix_normal,
    'nouveau', v.publie_le > now() - make_interval(days => (select jours_nouveaute from public.site_reglages)),
    'disponibilite', public.site_disponibilite(v.stock, v.vente_bloquee),
    'quantite', case when (select afficher_quantites from public.site_reglages) then v.stock end,
    'categorie', v.categorie_id, 'pack', v.est_pack)
$$;

-- ---------------------------------------------------------------------
-- 3. Fonctions publiques
-- ---------------------------------------------------------------------
create function public.site_infos() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'nom', r.nom, 'slogan', r.slogan, 'a_propos', r.a_propos, 'vision', r.vision, 'valeurs', r.valeurs, 'services', r.services,
    'telephone', r.telephone, 'whatsapp', r.whatsapp, 'email', r.email, 'adresse', r.adresse,
    'facebook', r.facebook, 'instagram', r.instagram, 'tiktok', r.tiktok, 'sections', r.sections_accueil,
    'promo_pct', public.promo_globale_pct())
    from public.site_reglages r
$$;

create function public.site_categories() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'parent', c.parent_id, 'nom', c.nom, 'description', c.description,
           'image', c.image, 'produits', (select count(*) from public.site_produits_visibles v where v.categorie_id = c.id or v.categorie_racine = c.id))
           order by c.parent_id nulls first, c.ordre, c.nom), '[]')
    from public.categories c left join public.categories p on p.id = c.parent_id
   where c.actif and c.visible_site and coalesce(p.actif and p.visible_site, true)
$$;

create function public.site_marques() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(distinct v.marque order by v.marque), '[]') from public.site_produits_visibles v where v.marque is not null
$$;

-- Catalogue : recherche, filtres, tri, pagination.
create function public.site_catalogue(
  p_recherche text default null, p_categorie uuid default null, p_marque text default null,
  p_prix_min int default null, p_prix_max int default null, p_disponible boolean default false,
  p_promo boolean default false, p_nouveau boolean default false, p_variante text default null,
  p_tri text default 'pertinence', p_page int default 1, p_par_page int default 24)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := nullif(trim(coalesce(p_recherche, '')), ''); v_par int := least(greatest(coalesce(p_par_page, 24), 1), 60);
        v_page int := greatest(coalesce(p_page, 1), 1); v_total int; v_items jsonb; r public.site_reglages;
begin
  if length(v_q) > 80 then v_q := left(v_q, 80); end if;
  select * into r from public.site_reglages;
  with base as (
    select v.*, (select coalesce(sum(lv.quantite), 0) from public.lignes_vente lv join public.ventes ve on ve.id = lv.vente_id
                  where lv.produit_id = v.id and ve.statut = 'validee' and ve.realisee_le > now() - interval '90 days') as ventes,
           (select coalesce(sum(sc.vues), 0) from public.site_consultations sc where sc.produit_id = v.id and sc.jour > current_date - 90) as vues
      from public.site_produits_visibles v
     where (v_q is null or v.nom ilike '%' || v_q || '%' or v.marque ilike '%' || v_q || '%' or v.reference ilike v_q || '%'
            or v.code_barres = v_q or v.variante ilike '%' || v_q || '%' or v.description ilike '%' || v_q || '%')
       and (p_categorie is null or v.categorie_id = p_categorie or v.categorie_racine = p_categorie)
       and (p_marque is null or v.marque = p_marque)
       and (p_variante is null or v.variante ilike '%' || p_variante || '%')
       and (p_prix_min is null or v.prix >= p_prix_min) and (p_prix_max is null or v.prix <= p_prix_max)
       and (not p_disponible or (v.stock > 0 and not v.vente_bloquee))
       and (not p_promo or v.prix < v.prix_normal)
       and (not p_nouveau or v.publie_le > now() - make_interval(days => r.jours_nouveaute))
       and (r.afficher_ruptures or v.stock > 0 or p_recherche is not null)
  )
  select count(*)::int,
         coalesce(jsonb_agg(public.site_carte(row(b.id, b.nom, b.marque, b.variante, b.reference, b.code_barres, b.description, b.details,
           b.conseils, b.photo_url, b.galerie, b.recommande, b.est_pack, b.vente_bloquee, b.categorie_id, b.categorie_racine, b.publie_le,
           b.prix_normal, b.prix, b.stock)::public.site_produits_visibles) order by
           case when p_tri = 'prix_asc' then b.prix end asc nulls last,
           case when p_tri = 'prix_desc' then b.prix end desc nulls last,
           case when p_tri = 'nouveautes' then b.publie_le end desc nulls last,
           case when p_tri in ('ventes', 'popularite') then b.ventes end desc nulls last,
           case when p_tri = 'consultes' then b.vues end desc nulls last,
           case when p_tri = 'promotions' then b.prix_normal - b.prix end desc nulls last,
           (b.stock > 0) desc, b.recommande desc, b.nom)
           filter (where b.rn > (v_page - 1) * v_par and b.rn <= v_page * v_par), '[]')
    into v_total, v_items
    from (select base.*, row_number() over (order by
           case when p_tri = 'prix_asc' then base.prix end asc nulls last,
           case when p_tri = 'prix_desc' then base.prix end desc nulls last,
           case when p_tri = 'nouveautes' then base.publie_le end desc nulls last,
           case when p_tri in ('ventes', 'popularite') then base.ventes end desc nulls last,
           case when p_tri = 'consultes' then base.vues end desc nulls last,
           case when p_tri = 'promotions' then base.prix_normal - base.prix end desc nulls last,
           (base.stock > 0) desc, base.recommande desc, base.nom) as rn from base) b;
  return jsonb_build_object('total', v_total, 'page', v_page, 'par_page', v_par, 'produits', v_items);
end $$;

-- Suggestions de recherche (nom, marque, catégorie).
create function public.site_suggestions(p_texte text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with q as (select left(trim(coalesce(p_texte, '')), 60) as t)
  select jsonb_build_object(
    'produits', coalesce((select jsonb_agg(x) from (select jsonb_build_object('id', v.id, 'nom', v.nom, 'variante', v.variante, 'prix', v.prix, 'photo', v.photo_url) x
                  from public.site_produits_visibles v, q where length(q.t) >= 2 and (v.nom ilike '%' || q.t || '%' or v.marque ilike '%' || q.t || '%')
                  order by v.nom limit 6) s), '[]'),
    'marques', coalesce((select jsonb_agg(distinct v.marque) from public.site_produits_visibles v, q
                  where length(q.t) >= 2 and v.marque ilike '%' || q.t || '%'), '[]'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nom', c.nom)) from public.categories c, q
                  where length(q.t) >= 2 and c.actif and c.visible_site and c.nom ilike '%' || q.t || '%'), '[]'))
$$;

-- Fiche produit : détails, variantes (même nom et marque), disponibilité par boutique, similaires.
create function public.site_produit(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v public.site_produits_visibles; r public.site_reglages;
begin
  select * into v from public.site_produits_visibles where id = p_id;
  if not found then return null; end if;
  select * into r from public.site_reglages;
  return public.site_carte(v) || jsonb_build_object(
    'reference', v.reference, 'code_barres', v.code_barres, 'description', v.description, 'details', v.details,
    'conseils', v.conseils, 'galerie', to_jsonb(v.galerie),
    'categorie_nom', (select nom from public.categories where id = v.categorie_id),
    'categorie_racine', v.categorie_racine,
    'categorie_racine_nom', (select nom from public.categories where id = v.categorie_racine),
    'variantes', coalesce((select jsonb_agg(public.site_carte(x) order by x.variante nulls first) from public.site_produits_visibles x
                    where x.nom = v.nom and x.marque is not distinct from v.marque), '[]'),
    'boutiques', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'nom', b.nom, 'ville', b.ville,
                    'disponible', coalesce(s.quantite, 0) > 0, 'quantite', case when r.afficher_quantites then greatest(coalesce(s.quantite, 0), 0) end) order by b.nom)
                    from public.boutiques b left join public.stocks s on s.boutique_id = b.id and s.produit_id = v.id
                   where b.actif and b.visible_site and b.supprimee_le is null and not b.magasin_general), '[]'),
    'similaires', coalesce((select jsonb_agg(public.site_carte(x)) from (select * from public.site_produits_visibles x
                    where x.categorie_id = v.categorie_id and x.id <> v.id and x.nom <> v.nom order by (x.stock > 0) desc, x.recommande desc, random() limit 8) x), '[]'),
    'complementaires', coalesce((select jsonb_agg(public.site_carte(x)) from (select * from public.site_produits_visibles x
                    where x.categorie_racine = v.categorie_racine and x.categorie_id <> v.categorie_id order by x.recommande desc, (x.stock > 0) desc, random() limit 6) x), '[]'));
end $$;

-- Une vue de fiche produit (compteur anonyme, sans aucune donnée sur le visiteur).
create function public.site_vue_produit(p_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.site_consultations (produit_id, jour, vues)
  select p_id, current_date, 1 where exists (select 1 from public.site_produits_visibles where id = p_id)
  on conflict (produit_id, jour) do update set vues = public.site_consultations.vues + 1
$$;

-- Accueil : chaque bloc d'une seule requête.
create function public.site_accueil() returns jsonb
language sql stable security definer set search_path = '' as $$
  with r as (select * from public.site_reglages),
  ventes as (select lv.produit_id, sum(lv.quantite) q from public.lignes_vente lv join public.ventes ve on ve.id = lv.vente_id
              where ve.statut = 'validee' and ve.realisee_le > now() - interval '90 days' group by lv.produit_id),
  vues as (select produit_id, sum(vues) q from public.site_consultations where jour > current_date - 90 group by produit_id)
  select jsonb_build_object(
    'promotions', coalesce((select jsonb_agg(public.site_carte(x)) from (select v.* from public.site_produits_visibles v
                    where v.prix < v.prix_normal order by v.stock > 0 desc, v.prix_normal - v.prix desc limit 8) x), '[]'),
    'nouveautes', coalesce((select jsonb_agg(public.site_carte(x)) from (select v.* from public.site_produits_visibles v, r
                    where v.publie_le > now() - make_interval(days => r.jours_nouveaute) order by v.publie_le desc limit 8) x), '[]'),
    'meilleures_ventes', coalesce((select jsonb_agg(public.site_carte(x)) from (select v.* from public.site_produits_visibles v
                    join ventes s on s.produit_id = v.id order by s.q desc limit 8) x), '[]'),
    'plus_consultes', coalesce((select jsonb_agg(public.site_carte(x)) from (select v.* from public.site_produits_visibles v
                    join vues s on s.produit_id = v.id order by s.q desc limit 8) x), '[]'),
    'recommandes', coalesce((select jsonb_agg(public.site_carte(x)) from (select v.* from public.site_produits_visibles v
                    where v.recommande order by v.stock > 0 desc, v.nom limit 8) x), '[]'),
    'disponibles', coalesce((select jsonb_agg(public.site_carte(x)) from (select v.* from public.site_produits_visibles v
                    where v.stock > 0 and not v.vente_bloquee order by random() limit 8) x), '[]'),
    'nb_produits', (select count(*) from public.site_produits_visibles))
$$;

create function public.site_boutiques() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'nom', b.nom, 'enseigne', e.nom, 'adresse', b.adresse, 'ville', b.ville,
           'telephone', b.telephone, 'whatsapp', b.whatsapp, 'horaires', b.horaires, 'description', b.description,
           'logo', b.logo_url, 'couleur', coalesce(b.couleur, e.couleur), 'carte', b.lien_carte) order by e.nom nulls last, b.nom), '[]')
    from public.boutiques b left join public.enseignes e on e.id = b.enseigne_id
   where b.actif and b.visible_site and b.supprimee_le is null and not b.magasin_general
$$;

-- Photos : un visiteur ne peut lire que les photos des produits publiés.
create function public.site_photo_publique(p_nom text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.site_produits_visibles v
                  where v.id::text = (storage.foldername(p_nom))[1])
$$;
create policy produits_photos_site on storage.objects for select to anon
  using (bucket_id = 'produits' and public.site_photo_publique(name));

-- ---------------------------------------------------------------------
-- 4. Gestion depuis l'application (direction et responsables)
-- ---------------------------------------------------------------------
create function public.publier_produits(p_produits uuid[], p_publie boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not public.est_direction() then
    raise exception 'Seuls la direction et les responsables publient sur le site' using errcode = '42501';
  end if;
  update public.produits set publie = p_publie, publie_le = case when p_publie and not publie then now() else publie_le end
   where id = any(p_produits) and publie is distinct from p_publie;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.vitrine_produit(p_produit uuid, p_details text, p_conseils text, p_galerie text[], p_recommande boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_direction() then
    raise exception 'Seuls la direction et les responsables gèrent la vitrine' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(coalesce(p_galerie, '{}')) g where g !~ ('^' || p_produit::text || '/[A-Za-z0-9._-]+$')) then
    raise exception 'Photo de galerie invalide' using errcode = '22023';
  end if;
  update public.produits set details = nullif(trim(p_details), ''), conseils = nullif(trim(p_conseils), ''),
         galerie = coalesce(p_galerie, '{}'), recommande = coalesce(p_recommande, false)
   where id = p_produit;
  if not found then raise exception 'Produit introuvable' using errcode = 'P0002'; end if;
end $$;

create function public.enregistrer_site_reglages(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare k text; permis text[] := array['nom','slogan','a_propos','vision','valeurs','services','telephone','whatsapp','email','adresse',
  'facebook','instagram','tiktok','afficher_ruptures','afficher_quantites','seuil_stock_limite','jours_nouveaute','sections_accueil'];
begin
  if not public.est_direction() then
    raise exception 'Seule la direction règle le site' using errcode = '42501';
  end if;
  for k in select jsonb_object_keys(p) loop
    if not k = any(permis) then raise exception 'Réglage inconnu : %', k using errcode = '22023'; end if;
  end loop;
  if p ? 'sections_accueil' and exists (select 1 from jsonb_array_elements_text(p->'sections_accueil') s
       where s not in ('bannieres','promotions','nouveautes','meilleures_ventes','categories','recommandes','plus_consultes','disponibles','boutiques','a_propos','actualites','evenements','annonces')) then
    raise exception 'Section d’accueil inconnue' using errcode = '22023';
  end if;
  update public.site_reglages set
    nom = coalesce(p->>'nom', nom), slogan = coalesce(p->>'slogan', slogan), a_propos = coalesce(p->>'a_propos', a_propos),
    vision = coalesce(p->>'vision', vision), valeurs = coalesce(p->>'valeurs', valeurs), services = coalesce(p->>'services', services),
    telephone = case when p ? 'telephone' then nullif(trim(p->>'telephone'), '') else telephone end,
    whatsapp = case when p ? 'whatsapp' then nullif(trim(p->>'whatsapp'), '') else whatsapp end,
    email = case when p ? 'email' then nullif(trim(p->>'email'), '') else email end,
    adresse = case when p ? 'adresse' then nullif(trim(p->>'adresse'), '') else adresse end,
    facebook = case when p ? 'facebook' then nullif(trim(p->>'facebook'), '') else facebook end,
    instagram = case when p ? 'instagram' then nullif(trim(p->>'instagram'), '') else instagram end,
    tiktok = case when p ? 'tiktok' then nullif(trim(p->>'tiktok'), '') else tiktok end,
    afficher_ruptures = coalesce((p->>'afficher_ruptures')::boolean, afficher_ruptures),
    afficher_quantites = coalesce((p->>'afficher_quantites')::boolean, afficher_quantites),
    seuil_stock_limite = coalesce((p->>'seuil_stock_limite')::int, seuil_stock_limite),
    jours_nouveaute = coalesce((p->>'jours_nouveaute')::int, jours_nouveaute),
    sections_accueil = coalesce(p->'sections_accueil', sections_accueil), maj_le = now();
end $$;

create function public.vitrine_boutique(p_boutique uuid, p_visible boolean, p_whatsapp text, p_lien_carte text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_direction() and not ((public.moi()).role = 'responsable_enseigne'
       and exists (select 1 from public.boutiques b where b.id = p_boutique and b.enseigne_id = (public.moi()).enseigne_id)) then
    raise exception 'Droits insuffisants pour cette boutique' using errcode = '42501';
  end if;
  update public.boutiques set visible_site = coalesce(p_visible, visible_site), whatsapp = nullif(trim(p_whatsapp), ''),
         lien_carte = nullif(trim(p_lien_carte), '') where id = p_boutique;
end $$;

create function public.vitrine_categorie(p_categorie uuid, p_visible boolean, p_description text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_direction() then
    raise exception 'Droits insuffisants pour le catalogue' using errcode = '42501';
  end if;
  update public.categories set visible_site = coalesce(p_visible, visible_site), description = nullif(trim(p_description), '') where id = p_categorie;
end $$;

-- ---------------------------------------------------------------------
-- 5. Droits
-- ---------------------------------------------------------------------
revoke execute on function public.site_prix(uuid), public.site_stock(uuid), public.site_disponibilite(int, boolean),
  public.site_carte(public.site_produits_visibles), public.site_photo_publique(text) from public, anon, authenticated;
grant execute on function public.site_photo_publique(text) to anon;
revoke execute on function public.site_infos(), public.site_categories(), public.site_marques(),
  public.site_catalogue(text, uuid, text, int, int, boolean, boolean, boolean, text, text, int, int),
  public.site_suggestions(text), public.site_produit(uuid), public.site_vue_produit(uuid), public.site_accueil(), public.site_boutiques(),
  public.publier_produits(uuid[], boolean), public.vitrine_produit(uuid, text, text, text[], boolean),
  public.enregistrer_site_reglages(jsonb), public.vitrine_boutique(uuid, boolean, text, text), public.vitrine_categorie(uuid, boolean, text) from public, anon;
revoke all on public.site_reglages, public.site_consultations from anon;
grant execute on function public.site_infos(), public.site_categories(), public.site_marques(),
  public.site_catalogue(text, uuid, text, int, int, boolean, boolean, boolean, text, text, int, int),
  public.site_suggestions(text), public.site_produit(uuid), public.site_vue_produit(uuid), public.site_accueil(), public.site_boutiques()
  to anon, authenticated;
grant execute on function public.publier_produits(uuid[], boolean), public.vitrine_produit(uuid, text, text, text[], boolean),
  public.enregistrer_site_reglages(jsonb), public.vitrine_boutique(uuid, boolean, text, text), public.vitrine_categorie(uuid, boolean, text) to authenticated;
