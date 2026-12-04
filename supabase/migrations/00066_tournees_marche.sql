-- Ventes au marché (agent commercial à moto tricycle).
--   1. Départ : l'agent emporte des articles de la boutique ; le stock baisse (sortie tracée).
--   2. Retour : on compte ce qui revient. Vendu = emporté − rapporté. L'application calcule la
--      valeur vendue (prix de la boutique), compare à l'argent remis, et enregistre une VENTE
--      (chiffre d'affaires, caisse ouverte) ; les invendus reviennent en stock.
-- Réservé à la gérante, au gestionnaire de stock et à la direction de la boutique.

create table public.tournees (
  id            uuid primary key default gen_random_uuid(),
  numero        bigint generated always as identity unique,
  boutique_id   uuid not null references public.boutiques(id),
  agent_nom     text not null check (length(trim(agent_nom)) between 2 and 80),
  agent_id      uuid references public.profils(id),
  vehicule      text check (length(vehicule) <= 60),
  destination   text check (length(destination) <= 120),           -- ex. « Marché de Tokoin »
  statut        text not null default 'en_cours' check (statut in ('en_cours', 'cloturee', 'annulee')),
  sortie_le     timestamptz not null default now(),
  retour_le     timestamptz,
  valeur_vendue int,                                                -- au prix de la boutique
  montant_remis int check (montant_remis >= 0),
  ecart         int,                                                -- remis − valeur vendue (négatif = manque)
  vente_id      uuid references public.ventes(id) on delete set null,
  note          text check (length(note) <= 300),
  cree_par      uuid not null references public.profils(id),
  cloture_par   uuid references public.profils(id)
);
create table public.lignes_tournee (
  tournee_id      uuid not null references public.tournees(id) on delete cascade,
  produit_id      uuid not null references public.produits(id),
  quantite_sortie int not null check (quantite_sortie > 0),
  quantite_retour int check (quantite_retour >= 0),
  prix_unitaire   int,
  primary key (tournee_id, produit_id)
);
create index on public.tournees (boutique_id, sortie_le desc);

alter table public.tournees enable row level security;
alter table public.lignes_tournee enable row level security;
create policy tournees_lecture on public.tournees for select to authenticated using (public.peut_voir_boutique(boutique_id));
create policy lignes_tournee_lecture on public.lignes_tournee for select to authenticated
  using (exists (select 1 from public.tournees t where t.id = tournee_id and public.peut_voir_boutique(t.boutique_id)));
grant select on public.tournees, public.lignes_tournee to authenticated;

-- 1. Départ au marché : { boutique, agent_nom, agent_id?, vehicule?, destination?, note?, lignes: [{produit_id, quantite}] }
create or replace function public.ouvrir_tournee(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_b uuid := (p->>'boutique')::uuid; v_id uuid; l jsonb; v_q int; v_stock int; v_nom text;
begin
  if v_b is null or not public.peut_gerer_stock(v_b) then
    raise exception 'Seuls la gérante, le gestionnaire de stock et la direction préparent une sortie au marché' using errcode = '42501';
  end if;
  v_nom := nullif(trim(p->>'agent_nom'), '');
  if v_nom is null or length(v_nom) < 2 then raise exception 'Indiquez le nom de l’agent commercial' using errcode = '22023'; end if;
  if jsonb_typeof(p->'lignes') <> 'array' or jsonb_array_length(p->'lignes') = 0 then
    raise exception 'Ajoutez au moins un article emporté' using errcode = '22023';
  end if;
  insert into public.tournees (boutique_id, agent_nom, agent_id, vehicule, destination, note, cree_par)
  values (v_b, left(v_nom, 80), nullif(p->>'agent_id', '')::uuid, nullif(left(trim(p->>'vehicule'), 60), ''),
          nullif(left(trim(p->>'destination'), 120), ''), nullif(left(trim(p->>'note'), 300), ''), (select auth.uid()))
  returning id into v_id;
  for l in select * from jsonb_array_elements(p->'lignes') loop
    v_q := (l->>'quantite')::int;
    if v_q is null or v_q <= 0 then raise exception 'Quantité invalide' using errcode = '22023'; end if;
    select quantite into v_stock from public.stocks where boutique_id = v_b and produit_id = (l->>'produit_id')::uuid for update;
    if coalesce(v_stock, 0) < v_q then
      raise exception 'Stock insuffisant pour %, % en stock',
        (select nom from public.produits where id = (l->>'produit_id')::uuid), coalesce(v_stock, 0) using errcode = '22023';
    end if;
    insert into public.lignes_tournee (tournee_id, produit_id, quantite_sortie) values (v_id, (l->>'produit_id')::uuid, v_q)
    on conflict (tournee_id, produit_id) do update set quantite_sortie = public.lignes_tournee.quantite_sortie + excluded.quantite_sortie;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
    values (v_b, (l->>'produit_id')::uuid, 'transfert_sortie', -v_q, v_id, left('Sortie marché : ' || v_nom, 200), (select auth.uid()));
  end loop;
  return v_id;
end $$;

-- 2. Retour et comptes : p_retours = [{produit_id, quantite}] (ce que l'agent rapporte), p_remis = argent remis.
create or replace function public.cloturer_tournee(p_tournee uuid, p_retours jsonb, p_remis int, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.tournees; lt public.lignes_tournee; v_ret int; v_prix int; v_valeur int := 0; v_vendus int := 0;
        v_vente uuid; v_session uuid; v_total int; v_vendeur uuid;
begin
  select * into t from public.tournees where id = p_tournee for update;
  if t.id is null or not public.peut_gerer_stock(t.boutique_id) then
    raise exception 'Seuls la gérante, le gestionnaire de stock et la direction font les comptes du marché' using errcode = '42501';
  end if;
  if t.statut <> 'en_cours' then raise exception 'Cette sortie au marché est déjà close' using errcode = '22023'; end if;
  if p_remis is null or p_remis < 0 then raise exception 'Indiquez l’argent remis par l’agent (0 s’il n’a rien vendu)' using errcode = '22023'; end if;

  for lt in select * from public.lignes_tournee where tournee_id = t.id loop
    select coalesce((e->>'quantite')::int, 0) into v_ret from jsonb_array_elements(coalesce(p_retours, '[]')) e
     where (e->>'produit_id')::uuid = lt.produit_id;
    v_ret := coalesce(v_ret, 0);
    if v_ret < 0 or v_ret > lt.quantite_sortie then
      raise exception 'Retour impossible pour % : % emporté(s)', (select nom from public.produits where id = lt.produit_id), lt.quantite_sortie using errcode = '22023';
    end if;
    v_prix := coalesce(public.prix_effectif(t.boutique_id, lt.produit_id), 0);
    update public.lignes_tournee set quantite_retour = v_ret, prix_unitaire = v_prix where tournee_id = t.id and produit_id = lt.produit_id;
    -- Tout ce qui a été emporté revient d'abord dans le stock…
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
    values (t.boutique_id, lt.produit_id, 'transfert_entree', lt.quantite_sortie, t.id, left('Retour marché : ' || t.agent_nom, 200), (select auth.uid()));
    v_valeur := v_valeur + (lt.quantite_sortie - v_ret) * v_prix;
    v_vendus := v_vendus + (lt.quantite_sortie - v_ret);
  end loop;

  -- … puis ce qui a été vendu en sort par une vente ordinaire (chiffre d'affaires, caisse ouverte).
  if v_vendus > 0 then
    v_vente := gen_random_uuid();
    v_total := least(p_remis, v_valeur);                 -- un manque devient une remise ; un surplus reste dans l'écart
    select id into v_session from public.sessions_caisse where boutique_id = t.boutique_id and statut = 'ouverte';
    v_vendeur := coalesce(t.agent_id, (select auth.uid()));
    perform set_config('maxi.restauration', 'oui', true);   -- prix déjà calculés ici ; pas de contrôle de remise de caisse
    insert into public.ventes (id, boutique_id, vendeur_id, sous_total, remise, total, montant_especes, montant_mobile,
                               realisee_le, client_nom, session_id)
    values (v_vente, t.boutique_id, v_vendeur, v_valeur, v_valeur - v_total, v_total, v_total, 0,
            now(), left('Marché · ' || t.agent_nom, 80), v_session);
    insert into public.lignes_vente (vente_id, produit_id, quantite, prix_unitaire)
    select v_vente, produit_id, quantite_sortie - quantite_retour, prix_unitaire
      from public.lignes_tournee where tournee_id = t.id and quantite_sortie - quantite_retour > 0;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
    select t.boutique_id, produit_id, 'vente', -(quantite_sortie - quantite_retour), v_vente, left('Vente au marché : ' || t.agent_nom, 200), (select auth.uid())
      from public.lignes_tournee where tournee_id = t.id and quantite_sortie - quantite_retour > 0;
    perform set_config('maxi.restauration', '', true);
  end if;

  update public.tournees set statut = 'cloturee', retour_le = now(), valeur_vendue = v_valeur, montant_remis = p_remis,
         ecart = p_remis - v_valeur, vente_id = v_vente, cloture_par = (select auth.uid()),
         note = coalesce(nullif(left(trim(p_note), 300), ''), note)
   where id = t.id;
  return jsonb_build_object('vendus', v_vendus, 'valeur', v_valeur, 'remis', p_remis, 'ecart', p_remis - v_valeur, 'vente', v_vente);
end $$;

-- Annuler une sortie encore en cours : tout revient en stock, rien n'est vendu.
create or replace function public.annuler_tournee(p_tournee uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tournees;
begin
  select * into t from public.tournees where id = p_tournee for update;
  if t.id is null or not public.peut_gerer_stock(t.boutique_id) then raise exception 'Droits insuffisants' using errcode = '42501'; end if;
  if t.statut <> 'en_cours' then raise exception 'Cette sortie au marché est déjà close' using errcode = '22023'; end if;
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
  select t.boutique_id, produit_id, 'transfert_entree', quantite_sortie, t.id, left('Sortie marché annulée : ' || t.agent_nom, 200), (select auth.uid())
    from public.lignes_tournee where tournee_id = t.id;
  update public.tournees set statut = 'annulee', retour_le = now(), cloture_par = (select auth.uid()) where id = t.id;
end $$;

revoke execute on function public.ouvrir_tournee(jsonb), public.cloturer_tournee(uuid, jsonb, int, text), public.annuler_tournee(uuid) from public, anon;
grant execute on function public.ouvrir_tournee(jsonb), public.cloturer_tournee(uuid, jsonb, int, text), public.annuler_tournee(uuid) to authenticated;

-- La réinitialisation d'un lieu efface aussi ses sorties au marché (avant ses ventes et son stock).
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.reinitialiser_lieux(uuid[], text[], text)'::regprocedure);
  if position('public.tournees' in v_def) = 0 then
    v_def := replace(v_def, 'perform set_config(''maxi.reinitialisation'', ''oui'', true);',
      'perform set_config(''maxi.reinitialisation'', ''oui'', true);
  delete from public.tournees where boutique_id = any(p_lieux) and (''ventes'' = any(p_parties) or ''stock'' = any(p_parties));');
    if position('public.tournees' in v_def) > 0 then execute v_def; end if;
  end if;
end $$;
