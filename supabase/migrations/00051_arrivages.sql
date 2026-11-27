-- =====================================================================
-- 00051 Arrivages en deux temps : d'abord le colis, ensuite les articles
-- =====================================================================
-- 1. On enregistre l'arrivage : fournisseur (saisi par son nom, créé s'il est
--    nouveau), facture ou bon de livraison, références des colis, date.
-- 2. On scanne les articles, tout de suite ou plus tard (l'arrivage en cours est
--    gardé sur le serveur, visible de l'équipe du stock de la boutique). Un code
--    inconnu se crée sur place ; prix de vente, prix d'achat et catégorie sont
--    facultatifs (sans catégorie, le produit va dans « Sans catégorie »).
-- 3. On valide : le stock s'ajoute, la réception rejoint l'historique.

-- Catégorie d'attente pour les produits créés à la volée.
insert into public.categories (nom, ordre) select 'Sans catégorie', 9999
 where not exists (select 1 from public.categories where parent_id is null and nom = 'Sans catégorie');
create function public.categorie_sans() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.categories where parent_id is null and nom = 'Sans catégorie' limit 1
$$;

-- Références des colis sur la réception validée.
alter table public.receptions add column colis text check (length(colis) <= 500);

create table public.arrivages (
  id              uuid primary key default gen_random_uuid(),
  boutique_id     uuid not null references public.boutiques(id),
  fournisseur_id  uuid references public.fournisseurs(id),
  numero          text check (length(numero) <= 60),
  colis           text check (length(colis) <= 500),
  recu_le         date not null default current_date,
  commentaire     text check (length(commentaire) <= 500),
  lignes          jsonb not null default '[]' check (jsonb_typeof(lignes) = 'array' and jsonb_array_length(lignes) <= 300),
  auteur_id       uuid not null references public.profils(id) default auth.uid(),
  cree_le         timestamptz not null default now(),
  maj_le          timestamptz not null default now()
);
create index on public.arrivages (boutique_id, maj_le desc);
alter table public.arrivages enable row level security;
create policy arrivages_lecture on public.arrivages for select to authenticated using (public.peut_gerer_stock(boutique_id));
grant select on public.arrivages to authenticated;
revoke all on public.arrivages from anon;

-- Fournisseur par son nom : retrouvé (sans tenir compte des majuscules), sinon créé.
create function public.fournisseur_par_nom(p_nom text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_nom text := nullif(left(trim(coalesce(p_nom, '')), 120), ''); v_id uuid;
begin
  if v_nom is null then return null; end if;
  if length(v_nom) < 2 then raise exception 'Nom du fournisseur trop court' using errcode = '22023'; end if;
  select id into v_id from public.fournisseurs where actif and lower(trim(nom)) = lower(v_nom) limit 1;
  if v_id is null then
    insert into public.fournisseurs (nom, cree_par) values (v_nom, (select auth.uid())) returning id into v_id;
  end if;
  return v_id;
end $$;

create function public.enregistrer_arrivage(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id', '')::uuid, gen_random_uuid()); v_boutique uuid := (p->>'boutique')::uuid;
        v_fournisseur uuid; v_date date; a public.arrivages;
begin
  if v_boutique is null or not public.peut_gerer_stock(v_boutique) then
    raise exception 'Seuls le gérant et le gestionnaire de stock enregistrent un arrivage' using errcode = '42501';
  end if;
  select * into a from public.arrivages where id = v_id;
  if a.id is not null and a.boutique_id <> v_boutique then raise exception 'Arrivage d’un autre lieu' using errcode = '42501'; end if;
  v_fournisseur := coalesce(nullif(p->>'fournisseur', '')::uuid, public.fournisseur_par_nom(p->>'fournisseur_nom'));
  v_date := coalesce(nullif(p->>'date', '')::date, current_date);
  if v_date > current_date or v_date < current_date - 366 then raise exception 'Date de réception invalide' using errcode = '22023'; end if;
  insert into public.arrivages (id, boutique_id, fournisseur_id, numero, colis, recu_le, commentaire, lignes)
  values (v_id, v_boutique, v_fournisseur, nullif(left(trim(p->>'numero'), 60), ''), nullif(left(trim(p->>'colis'), 500), ''), v_date,
          nullif(left(trim(p->>'commentaire'), 500), ''), coalesce(case when jsonb_typeof(p->'lignes') = 'array' then p->'lignes' end, '[]'))
  on conflict (id) do update set fournisseur_id = excluded.fournisseur_id, numero = excluded.numero, colis = excluded.colis,
    recu_le = excluded.recu_le, commentaire = excluded.commentaire,
    lignes = case when p ? 'lignes' then excluded.lignes else public.arrivages.lignes end, maj_le = now();
  return v_id;
end $$;

create function public.abandonner_arrivage(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.arrivages;
begin
  select * into a from public.arrivages where id = p_id;
  if a.id is null then return; end if;
  if not public.peut_gerer_stock(a.boutique_id) then raise exception 'Droits insuffisants' using errcode = '42501'; end if;
  delete from public.arrivages where id = p_id;
end $$;

-- Validation : le stock s'ajoute (réception ordinaire), l'arrivage en cours disparaît.
create function public.valider_arrivage(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.arrivages; v_rec uuid;
begin
  select * into a from public.arrivages where id = p_id for update;
  if a.id is null then raise exception 'Arrivage introuvable (déjà validé ?)' using errcode = 'P0002'; end if;
  if not public.peut_gerer_stock(a.boutique_id) then raise exception 'Droits insuffisants' using errcode = '42501'; end if;
  if jsonb_array_length(a.lignes) = 0 then raise exception 'Scannez au moins un article avant de valider' using errcode = '22023'; end if;
  v_rec := public.enregistrer_reception(jsonb_build_object('id', a.id, 'boutique', a.boutique_id, 'fournisseur', a.fournisseur_id,
    'numero', a.numero, 'date', a.recu_le, 'commentaire', a.commentaire, 'lignes', a.lignes));
  update public.receptions set colis = a.colis where id = v_rec;
  delete from public.arrivages where id = a.id;
  return v_rec;
end $$;

-- Prix de vente du catalogue changé à la réception (même règle que la fiche produit).
create function public.definir_prix_vente(p_produit uuid, p_prix int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.peut_gerer_catalogue() then raise exception 'Droits insuffisants pour le catalogue' using errcode = '42501'; end if;
  if p_prix is null or p_prix < 0 or p_prix > 100000000 then raise exception 'Prix de vente invalide' using errcode = '22023'; end if;
  update public.produits set prix_vente = p_prix where id = p_produit and actif;
  if not found then raise exception 'Produit introuvable' using errcode = 'P0002'; end if;
end $$;

revoke execute on function public.categorie_sans(), public.fournisseur_par_nom(text), public.enregistrer_arrivage(jsonb),
  public.abandonner_arrivage(uuid), public.valider_arrivage(uuid), public.definir_prix_vente(uuid, int) from public, anon;
grant execute on function public.categorie_sans(), public.enregistrer_arrivage(jsonb), public.abandonner_arrivage(uuid),
  public.valider_arrivage(uuid), public.definir_prix_vente(uuid, int) to authenticated;
revoke execute on function public.fournisseur_par_nom(text) from authenticated;
