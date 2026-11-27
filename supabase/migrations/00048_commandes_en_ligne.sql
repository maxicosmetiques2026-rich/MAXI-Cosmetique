-- =====================================================================
-- 00048 Site public, lot 2 : panier, commandes en ligne, livraison, retrait, paiements
-- =====================================================================
-- Le visiteur envoie seulement des produits et des quantités : le serveur recalcule
-- les prix, vérifie le stock et refuse les abus (trop de commandes d'un même numéro).
-- Le stock est retiré quand l'équipe confirme la commande, et rendu si elle est
-- annulée ou retournée. Chaque changement d'état est historisé.

-- ---------------------------------------------------------------------
-- 1. Réglages de commande
-- ---------------------------------------------------------------------
alter table public.site_reglages
  add column livraison_active  boolean not null default true,
  add column retrait_actif     boolean not null default true,
  add column paiements_site    text[] not null default '{livraison,retrait}'
    check (paiements_site <@ array['livraison','retrait','tmoney','flooz','carte']),
  add column commande_minimum  int not null default 0 check (commande_minimum between 0 and 10000000),
  add column message_commande  text not null default 'Merci ! Notre équipe vous appelle pour confirmer votre commande.' check (length(message_commande) <= 300);

create table public.zones_livraison (
  id      uuid primary key default gen_random_uuid(),
  nom     text not null unique check (length(trim(nom)) between 2 and 80),
  frais   int  not null default 0 check (frais between 0 and 1000000),
  delai   text check (length(delai) <= 80),
  ordre   int  not null default 0,
  actif   boolean not null default true
);
alter table public.zones_livraison enable row level security;
create policy zones_lecture on public.zones_livraison for select to authenticated using (public.est_actif());
grant select on public.zones_livraison to authenticated;
create trigger audit after insert or update or delete on public.zones_livraison for each row execute function public.journaliser();

-- ---------------------------------------------------------------------
-- 2. Commandes
-- ---------------------------------------------------------------------
create sequence public.seq_commande_en_ligne;

create table public.commandes_en_ligne (
  id               uuid primary key default gen_random_uuid(),
  numero           text not null unique,
  client_id        uuid references auth.users(id) on delete set null,     -- compte client (lot 3), sinon invité
  nom              text not null check (length(trim(nom)) between 2 and 80),
  telephone        text not null check (telephone ~ '^\+?[0-9 ]{8,20}$'),
  email            text check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  mode             text not null check (mode in ('livraison', 'retrait')),
  zone_id          uuid references public.zones_livraison(id),
  adresse          text check (length(adresse) <= 300),
  boutique_id      uuid references public.boutiques(id),                  -- boutique qui prépare (ou de retrait)
  mode_paiement    text not null check (mode_paiement in ('livraison', 'retrait', 'tmoney', 'flooz', 'carte')),
  instructions     text check (length(instructions) <= 500),
  sous_total       int  not null check (sous_total >= 0),
  remise           int  not null default 0 check (remise >= 0),
  frais_livraison  int  not null default 0 check (frais_livraison >= 0),
  total            int  not null check (total >= 0),
  code_promo       text,
  statut           text not null default 'nouvelle' check (statut in ('nouvelle', 'en_attente_confirmation', 'confirmee', 'en_attente_paiement',
                     'payee', 'en_preparation', 'prete', 'en_livraison', 'livree', 'annulee', 'refusee', 'retournee', 'remboursee', 'partiellement_remboursee')),
  stock_retire     boolean not null default false,
  canal            text not null default 'site' check (canal in ('site', 'whatsapp', 'telephone')),
  livreur          text check (length(livreur) <= 80),
  depart_le        timestamptz,
  livree_le        timestamptz,
  retrait_par      text check (length(retrait_par) <= 80),
  retiree_le       timestamptz,
  motif            text check (length(motif) <= 300),
  cree_le          timestamptz not null default now(),
  maj_le           timestamptz not null default now(),
  check (mode = 'retrait' or adresse is not null)
);
create index on public.commandes_en_ligne (statut, cree_le desc);
create index on public.commandes_en_ligne (boutique_id, cree_le desc);
create index on public.commandes_en_ligne (client_id);
create index on public.commandes_en_ligne (right(regexp_replace(telephone, '[^0-9]', '', 'g'), 8), cree_le desc);

create table public.lignes_commande_en_ligne (
  commande_id    uuid not null references public.commandes_en_ligne(id) on delete cascade,
  produit_id     uuid not null references public.produits(id),
  nom            text not null,
  variante       text,
  prix_unitaire  int  not null check (prix_unitaire >= 0),
  quantite       int  not null check (quantite between 1 and 99),
  primary key (commande_id, produit_id)
);

create table public.historique_commandes (
  id           bigint generated always as identity primary key,
  commande_id  uuid not null references public.commandes_en_ligne(id) on delete cascade,
  statut       text not null,
  note         text check (length(note) <= 300),
  auteur_id    uuid references public.profils(id),
  cree_le      timestamptz not null default now()
);
create index on public.historique_commandes (commande_id, cree_le);
create trigger historique_commandes_inalterable before update or delete on public.historique_commandes
  for each row execute function public.interdire_modification();

create table public.paiements_commandes (
  id           uuid primary key default gen_random_uuid(),
  commande_id  uuid not null references public.commandes_en_ligne(id) on delete cascade,
  mode         text not null check (mode in ('livraison', 'retrait', 'tmoney', 'flooz', 'carte', 'especes', 'virement')),
  montant      int  not null check (montant <> 0),                 -- négatif : remboursement
  reference    text check (length(reference) <= 80),
  statut       text not null default 'confirme' check (statut in ('en_attente', 'confirme', 'echoue', 'annule')),
  auteur_id    uuid references public.profils(id),
  cree_le      timestamptz not null default now()
);
create index on public.paiements_commandes (commande_id);

alter table public.commandes_en_ligne enable row level security;
alter table public.lignes_commande_en_ligne enable row level security;
alter table public.historique_commandes enable row level security;
alter table public.paiements_commandes enable row level security;

-- L'équipe voit les commandes de ses boutiques ; la direction les voit toutes.
create function public.voit_commande(p_boutique uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.est_direction() or (p_boutique is not null and (public.peut_gerer_boutique(p_boutique)
         or coalesce(public.role_dans(p_boutique) in ('vendeur', 'superviseur', 'comptable', 'gestionnaire_stock'), false)))
$$;
create policy commandes_lecture on public.commandes_en_ligne for select to authenticated using (public.voit_commande(boutique_id));
create policy lignes_commande_lecture on public.lignes_commande_en_ligne for select to authenticated
  using (exists (select 1 from public.commandes_en_ligne c where c.id = commande_id and public.voit_commande(c.boutique_id)));
create policy historique_commande_lecture on public.historique_commandes for select to authenticated
  using (exists (select 1 from public.commandes_en_ligne c where c.id = commande_id and public.voit_commande(c.boutique_id)));
create policy paiements_commande_lecture on public.paiements_commandes for select to authenticated
  using (exists (select 1 from public.commandes_en_ligne c where c.id = commande_id and public.voit_commande(c.boutique_id)));
grant select on public.commandes_en_ligne, public.lignes_commande_en_ligne, public.historique_commandes, public.paiements_commandes to authenticated;
create trigger audit after insert or update or delete on public.commandes_en_ligne for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.paiements_commandes for each row execute function public.journaliser();

-- Alerte « nouvelle commande » : réglable comme les autres notifications.
alter table public.regles_notifications drop constraint if exists regles_notifications_evenement_check;
alter table public.regles_notifications add constraint regles_notifications_evenement_check check (evenement in
  ('reception', 'ecart_inventaire', 'cloture_caisse', 'depense_importante', 'connexion_inhabituelle', 'rapport_semaine', 'commande_en_ligne'));
insert into public.regles_notifications (evenement, roles) values ('commande_en_ligne', array['direction', 'gerant']);

-- Deux numéros identiques, avec ou sans l'indicatif (+228) : on compare les 8 derniers chiffres.
create function public.meme_telephone(a text, b text) returns boolean
language sql immutable set search_path = '' as $$
  select length(regexp_replace(coalesce(b, ''), '[^0-9]', '', 'g')) >= 8
     and right(regexp_replace(coalesce(a, ''), '[^0-9]', '', 'g'), 8) = right(regexp_replace(coalesce(b, ''), '[^0-9]', '', 'g'), 8)
$$;

-- ---------------------------------------------------------------------
-- 3. Côté visiteur
-- ---------------------------------------------------------------------
create function public.site_options_commande() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'livraison', r.livraison_active, 'retrait', r.retrait_actif, 'paiements', to_jsonb(r.paiements_site),
    'minimum', r.commande_minimum, 'message', r.message_commande,
    'zones', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'nom', z.nom, 'frais', z.frais, 'delai', z.delai) order by z.ordre, z.nom)
                         from public.zones_livraison z where z.actif), '[]'),
    'boutiques', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'nom', b.nom, 'adresse', b.adresse, 'ville', b.ville, 'horaires', b.horaires) order by b.nom)
                         from public.boutiques b where b.actif and b.visible_site and b.supprimee_le is null and not b.magasin_general), '[]'))
    from public.site_reglages r
$$;

-- Stock d'un produit dans une boutique précise (retrait).
create function public.site_stock_boutique(p_produit uuid, p_boutique uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select greatest(s.quantite, 0) from public.stocks s where s.produit_id = p_produit and s.boutique_id = p_boutique), 0)
$$;

-- Panier relu par le serveur : prix du moment, disponibilité, quantité possible.
create function public.site_verifier_panier(p_lignes jsonb, p_boutique uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'quantite', l.q,
           'trouve', v.id is not null,
           'nom', v.nom, 'variante', v.variante, 'photo', v.photo_url, 'prix', v.prix, 'prix_normal', v.prix_normal,
           'disponibilite', case when v.id is null then 'indisponible' else public.site_disponibilite(v.stock, v.vente_bloquee) end,
           'max', case when v.id is null or v.vente_bloquee then 0
                       else least(99, case when p_boutique is null then v.stock else public.site_stock_boutique(v.id, p_boutique) end) end)
           order by l.n), '[]')
    from (select (e->>'id')::uuid as id, greatest(1, least(99, coalesce((e->>'quantite')::int, 1))) as q, n
            from jsonb_array_elements(case when jsonb_typeof(p_lignes) = 'array' then p_lignes else '[]' end) with ordinality as t(e, n)
           where (e->>'id') ~ '^[0-9a-f-]{36}$' limit 50) l
    left join public.site_produits_visibles v on v.id = l.id
$$;

create function public.site_commander(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.site_reglages; v_id uuid := gen_random_uuid(); v_numero text; v_tel text; v_mode text; v_paiement text;
        v_zone public.zones_livraison; v_boutique uuid; v_sous int := 0; v_frais int := 0; l record; v_manque text[] := '{}';
        v_lignes int := 0;
begin
  select * into r from public.site_reglages;
  v_tel := trim(coalesce(p->>'telephone', ''));
  v_mode := p->>'mode'; v_paiement := p->>'paiement';
  if coalesce(length(trim(p->>'nom')), 0) < 2 then raise exception 'Indiquez votre nom' using errcode = '22023'; end if;
  if v_tel !~ '^\+?[0-9 ]{8,20}$' then raise exception 'Numéro de téléphone invalide' using errcode = '22023'; end if;
  if v_mode = 'livraison' and not r.livraison_active or v_mode = 'retrait' and not r.retrait_actif or v_mode not in ('livraison', 'retrait') then
    raise exception 'Mode de réception indisponible' using errcode = '22023';
  end if;
  if not v_paiement = any (r.paiements_site) or (v_paiement = 'livraison' and v_mode <> 'livraison') or (v_paiement = 'retrait' and v_mode <> 'retrait') then
    raise exception 'Mode de paiement indisponible' using errcode = '22023';
  end if;
  -- Pas plus de 5 commandes en une heure pour un même numéro.
  if (select count(*) from public.commandes_en_ligne where public.meme_telephone(telephone, v_tel)
       and cree_le > now() - interval '1 hour') >= 5 then
    raise exception 'Trop de commandes en peu de temps : appelez-nous ou réessayez plus tard' using errcode = '54000';
  end if;
  if v_mode = 'livraison' then
    select * into v_zone from public.zones_livraison where id = nullif(p->>'zone', '')::uuid and actif;
    if v_zone.id is null and exists (select 1 from public.zones_livraison where actif) then raise exception 'Choisissez une zone de livraison' using errcode = '22023'; end if;
    if coalesce(length(trim(p->>'adresse')), 0) < 5 then raise exception 'Indiquez l’adresse de livraison' using errcode = '22023'; end if;
    v_frais := coalesce(v_zone.frais, 0);
  else
    select id into v_boutique from public.boutiques where id = nullif(p->>'boutique', '')::uuid and actif and visible_site and supprimee_le is null and not magasin_general;
    if v_boutique is null then raise exception 'Choisissez la boutique de retrait' using errcode = '22023'; end if;
  end if;

  create temporary table if not exists _panier (produit_id uuid primary key, quantite int, nom text, variante text, prix int, stock int, bloque boolean) on commit drop;
  delete from _panier;
  insert into _panier
  select v.id, least(99, greatest(1, sum((e->>'quantite')::int)))::int, v.nom, v.variante, v.prix,
         case when v_boutique is null then v.stock else public.site_stock_boutique(v.id, v_boutique) end, v.vente_bloquee
    from jsonb_array_elements(coalesce(p->'lignes', '[]')) e
    join public.site_produits_visibles v on v.id = (e->>'id')::uuid
   where (e->>'id') ~ '^[0-9a-f-]{36}$' and (e->>'quantite') ~ '^[0-9]{1,3}$'
   group by v.id, v.nom, v.variante, v.prix, v.stock, v.vente_bloquee;
  get diagnostics v_lignes = row_count;
  if jsonb_array_length(coalesce(p->'lignes', '[]')) = 0 then raise exception 'Votre panier est vide' using errcode = '22023'; end if;
  if v_lignes > 50 or jsonb_array_length(coalesce(p->'lignes', '[]')) > 50 then raise exception 'Panier trop grand' using errcode = '22023'; end if;
  if v_lignes < jsonb_array_length(coalesce(p->'lignes', '[]')) then
    raise exception 'Un produit du panier n’est plus en vente : actualisez votre panier' using errcode = '22023';
  end if;
  for l in select * from _panier loop
    if l.bloque or l.stock < l.quantite then v_manque := v_manque || (l.nom || coalesce(' ' || l.variante, '')); end if;
    v_sous := v_sous + l.prix * l.quantite;
  end loop;
  if cardinality(v_manque) > 0 then
    raise exception 'Stock insuffisant pour : %', array_to_string(v_manque, ', ') using errcode = '22023';
  end if;
  if v_sous < r.commande_minimum then
    raise exception 'Commande minimum : % FCFA', r.commande_minimum using errcode = '22023';
  end if;

  -- Livraison : la boutique qui a tout en stock (la plus fournie), sinon l'équipe choisira.
  if v_mode = 'livraison' then
    select b.id into v_boutique from public.boutiques b
     where b.actif and b.supprimee_le is null and not b.magasin_general
       and not exists (select 1 from _panier x where public.site_stock_boutique(x.produit_id, b.id) < x.quantite)
     order by (select sum(public.site_stock_boutique(x.produit_id, b.id)) from _panier x) desc limit 1;
  end if;

  v_numero := 'MX' || to_char(now() at time zone 'Africa/Lome', 'YYMMDD') || '-' || lpad(nextval('public.seq_commande_en_ligne')::text, 4, '0');
  insert into public.commandes_en_ligne (id, numero, client_id, nom, telephone, email, mode, zone_id, adresse, boutique_id, mode_paiement,
                                         instructions, sous_total, frais_livraison, total)
  values (v_id, v_numero, (select auth.uid()) , trim(p->>'nom'), v_tel, nullif(trim(coalesce(p->>'email', '')), ''), v_mode, v_zone.id,
          nullif(trim(coalesce(p->>'adresse', '')), ''), v_boutique, v_paiement, nullif(trim(coalesce(p->>'instructions', '')), ''),
          v_sous, v_frais, v_sous + v_frais);
  insert into public.lignes_commande_en_ligne (commande_id, produit_id, nom, variante, prix_unitaire, quantite)
  select v_id, produit_id, nom, variante, prix, quantite from _panier;
  insert into public.historique_commandes (commande_id, statut, note) values (v_id, 'nouvelle', 'Commande passée sur le site');
  if v_paiement in ('tmoney', 'flooz', 'carte') then
    insert into public.paiements_commandes (commande_id, mode, montant, statut) values (v_id, v_paiement, v_sous + v_frais, 'en_attente');
  end if;
  perform public.notifier(public.destinataires('commande_en_ligne', v_boutique) || case when v_boutique is null then public.directrices() else '{}'::uuid[] end,
    'commande', 'important', 'Nouvelle commande en ligne ' || v_numero,
    trim(p->>'nom') || ' · ' || (v_sous + v_frais) || ' FCFA · ' || case when v_mode = 'livraison' then 'livraison' else 'retrait en boutique' end,
    '/site/commandes', 'commande:' || v_id);
  return jsonb_build_object('numero', v_numero, 'total', v_sous + v_frais, 'message', r.message_commande);
end $$;

-- Suivi par le client : numéro ET téléphone (personne d'autre ne voit la commande).
create function public.site_suivre_commande(p_numero text, p_telephone text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('numero', c.numero, 'statut', c.statut, 'cree_le', c.cree_le, 'mode', c.mode, 'mode_paiement', c.mode_paiement,
    'sous_total', c.sous_total, 'remise', c.remise, 'frais_livraison', c.frais_livraison, 'total', c.total,
    'boutique', (select nom from public.boutiques where id = c.boutique_id), 'zone', (select nom from public.zones_livraison where id = c.zone_id),
    'lignes', (select jsonb_agg(jsonb_build_object('nom', l.nom, 'variante', l.variante, 'prix', l.prix_unitaire, 'quantite', l.quantite)) from public.lignes_commande_en_ligne l where l.commande_id = c.id),
    'historique', (select jsonb_agg(jsonb_build_object('statut', h.statut, 'le', h.cree_le) order by h.cree_le) from public.historique_commandes h where h.commande_id = c.id),
    'annulable', c.statut in ('nouvelle', 'en_attente_confirmation'))
    from public.commandes_en_ligne c
   where c.numero = upper(trim(p_numero))
     and public.meme_telephone(c.telephone, p_telephone)
$$;

create function public.site_annuler_commande(p_numero text, p_telephone text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_boutique uuid; v_num text;
begin
  select id, boutique_id, numero into v_id, v_boutique, v_num from public.commandes_en_ligne
   where numero = upper(trim(p_numero)) and statut in ('nouvelle', 'en_attente_confirmation')
     and public.meme_telephone(telephone, p_telephone)
   for update;
  if v_id is null then raise exception 'Cette commande ne peut plus être annulée en ligne : appelez-nous' using errcode = '22023'; end if;
  update public.commandes_en_ligne set statut = 'annulee', motif = 'Annulée par le client', maj_le = now() where id = v_id;
  insert into public.historique_commandes (commande_id, statut, note) values (v_id, 'annulee', 'Annulée par le client sur le site');
  perform public.notifier(public.destinataires('commande_en_ligne', v_boutique) || public.directrices(), 'commande', 'information',
    'Commande ' || v_num || ' annulée par le client', '', '/site/commandes', 'commande:' || v_id);
end $$;

-- ---------------------------------------------------------------------
-- 4. Côté équipe
-- ---------------------------------------------------------------------
create function public.peut_traiter_commande(p_boutique uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.est_direction() or (p_boutique is not null and public.peut_gerer_boutique(p_boutique))
$$;

create function public.commande_changer_statut(p_commande uuid, p_statut text, p_note text default null, p_details jsonb default '{}')
returns void language plpgsql security definer set search_path = '' as $$
declare c public.commandes_en_ligne; m public.profils; v_ok boolean; l record; v_boutique uuid;
begin
  m := public.moi();
  select * into c from public.commandes_en_ligne where id = p_commande for update;
  if c.id is null then raise exception 'Commande introuvable' using errcode = 'P0002'; end if;
  v_boutique := coalesce(nullif(p_details->>'boutique', '')::uuid, c.boutique_id);
  if not public.peut_traiter_commande(c.boutique_id) or (v_boutique is distinct from c.boutique_id and not public.peut_traiter_commande(v_boutique)) then
    raise exception 'Droits insuffisants pour cette commande' using errcode = '42501';
  end if;
  v_ok := case c.statut
    when 'nouvelle' then p_statut in ('en_attente_confirmation', 'confirmee', 'refusee', 'annulee')
    when 'en_attente_confirmation' then p_statut in ('confirmee', 'refusee', 'annulee')
    when 'confirmee' then p_statut in ('en_attente_paiement', 'payee', 'en_preparation', 'annulee')
    when 'en_attente_paiement' then p_statut in ('payee', 'en_preparation', 'annulee')
    when 'payee' then p_statut in ('en_preparation', 'annulee', 'remboursee')
    when 'en_preparation' then p_statut in ('prete', 'en_livraison', 'annulee')
    when 'prete' then p_statut in ('livree', 'annulee')
    when 'en_livraison' then p_statut in ('livree', 'en_preparation', 'annulee')
    when 'livree' then p_statut in ('retournee', 'remboursee', 'partiellement_remboursee')
    when 'retournee' then p_statut in ('remboursee', 'partiellement_remboursee')
    else false end;
  if not v_ok then raise exception 'Passage impossible de « % » à « % »', c.statut, p_statut using errcode = '22023'; end if;
  if p_statut in ('prete') and c.mode <> 'retrait' or p_statut = 'en_livraison' and c.mode <> 'livraison' then
    raise exception 'Étape incompatible avec le mode de réception' using errcode = '22023';
  end if;
  if p_statut in ('refusee', 'annulee') and coalesce(length(trim(p_note)), 0) < 3 then
    raise exception 'Indiquez le motif' using errcode = '22023';
  end if;

  -- Confirmation : le stock est retiré de la boutique qui prépare.
  if p_statut = 'confirmee' and not c.stock_retire then
    if v_boutique is null then raise exception 'Choisissez la boutique qui prépare la commande' using errcode = '22023'; end if;
    for l in select * from public.lignes_commande_en_ligne where commande_id = c.id loop
      if public.site_stock_boutique(l.produit_id, v_boutique) < l.quantite then
        raise exception 'Stock insuffisant à cette boutique pour « % »', l.nom using errcode = '22023';
      end if;
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (v_boutique, l.produit_id, 'vente', -l.quantite, c.id, 'Commande en ligne ' || c.numero, m.id);
    end loop;
    c.stock_retire := true;
  end if;
  -- Annulation après confirmation : le stock revient ; retour : les articles reviennent en rayon.
  if p_statut in ('annulee', 'refusee', 'retournee') and c.stock_retire then
    for l in select * from public.lignes_commande_en_ligne where commande_id = c.id loop
      insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
      values (c.boutique_id, l.produit_id, case when p_statut = 'retournee' then 'retour_client' else 'annulation_vente' end::public.type_mouvement,
              l.quantite, c.id, 'Commande en ligne ' || c.numero || ' : ' || p_statut, m.id);
    end loop;
    c.stock_retire := false;
  end if;

  update public.commandes_en_ligne set statut = p_statut, boutique_id = v_boutique, stock_retire = c.stock_retire, maj_le = now(),
         motif = case when p_statut in ('annulee', 'refusee', 'retournee') then trim(p_note) else motif end,
         livreur = coalesce(nullif(trim(p_details->>'livreur'), ''), livreur),
         depart_le = case when p_statut = 'en_livraison' then now() else depart_le end,
         livree_le = case when p_statut = 'livree' and mode = 'livraison' then now() else livree_le end,
         retrait_par = case when p_statut = 'livree' and mode = 'retrait' then coalesce(nullif(trim(p_details->>'retrait_par'), ''), nom) else retrait_par end,
         retiree_le = case when p_statut = 'livree' and mode = 'retrait' then now() else retiree_le end
   where id = c.id;
  insert into public.historique_commandes (commande_id, statut, note, auteur_id) values (c.id, p_statut, nullif(trim(p_note), ''), m.id);
end $$;

create function public.commande_enregistrer_paiement(p_commande uuid, p_mode text, p_montant int, p_reference text, p_statut text default 'confirme')
returns void language plpgsql security definer set search_path = '' as $$
declare c public.commandes_en_ligne; v_paye int;
begin
  select * into c from public.commandes_en_ligne where id = p_commande for update;
  if c.id is null then raise exception 'Commande introuvable' using errcode = 'P0002'; end if;
  if not public.peut_traiter_commande(c.boutique_id) then raise exception 'Droits insuffisants pour cette commande' using errcode = '42501'; end if;
  if p_montant is null or p_montant = 0 or abs(p_montant) > c.total then raise exception 'Montant invalide' using errcode = '22023'; end if;
  if p_mode in ('tmoney', 'flooz', 'carte', 'virement') and coalesce(length(trim(p_reference)), 0) < 4 then
    raise exception 'Référence de la transaction obligatoire' using errcode = '22023';
  end if;
  insert into public.paiements_commandes (commande_id, mode, montant, reference, statut, auteur_id)
  values (c.id, p_mode, p_montant, nullif(trim(p_reference), ''), coalesce(p_statut, 'confirme'), (select auth.uid()));
  select coalesce(sum(montant), 0) into v_paye from public.paiements_commandes where commande_id = c.id and statut = 'confirme';
  if v_paye >= c.total and c.statut in ('confirmee', 'en_attente_paiement') then
    update public.commandes_en_ligne set statut = 'payee', maj_le = now() where id = c.id;
    insert into public.historique_commandes (commande_id, statut, note, auteur_id) values (c.id, 'payee', 'Paiement complet reçu', (select auth.uid()));
  end if;
end $$;

-- Paiement en attente : l'équipe le confirme ou le marque échoué (après vérification).
create function public.commande_valider_paiement(p_paiement uuid, p_statut text, p_reference text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare pa public.paiements_commandes; c public.commandes_en_ligne; v_paye int;
begin
  select * into pa from public.paiements_commandes where id = p_paiement for update;
  select * into c from public.commandes_en_ligne where id = pa.commande_id for update;
  if pa.id is null or not public.peut_traiter_commande(c.boutique_id) then raise exception 'Droits insuffisants' using errcode = '42501'; end if;
  if pa.statut <> 'en_attente' or p_statut not in ('confirme', 'echoue', 'annule') then raise exception 'Paiement déjà traité' using errcode = '22023'; end if;
  if p_statut = 'confirme' and coalesce(length(trim(coalesce(p_reference, pa.reference))), 0) < 4 and pa.mode in ('tmoney', 'flooz', 'carte') then
    raise exception 'Référence de la transaction obligatoire' using errcode = '22023';
  end if;
  update public.paiements_commandes set statut = p_statut, reference = coalesce(nullif(trim(p_reference), ''), reference), auteur_id = (select auth.uid()) where id = pa.id;
  select coalesce(sum(montant), 0) into v_paye from public.paiements_commandes where commande_id = c.id and statut = 'confirme';
  if v_paye >= c.total and c.statut in ('confirmee', 'en_attente_paiement') then
    update public.commandes_en_ligne set statut = 'payee', maj_le = now() where id = c.id;
    insert into public.historique_commandes (commande_id, statut, note, auteur_id) values (c.id, 'payee', 'Paiement confirmé', (select auth.uid()));
  end if;
end $$;

create function public.enregistrer_zone_livraison(p_id uuid, p_nom text, p_frais int, p_delai text, p_actif boolean, p_ordre int default 0)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.est_direction() then raise exception 'Seule la direction règle la livraison' using errcode = '42501'; end if;
  if p_id is null then
    insert into public.zones_livraison (nom, frais, delai, actif, ordre) values (trim(p_nom), p_frais, nullif(trim(p_delai), ''), coalesce(p_actif, true), coalesce(p_ordre, 0)) returning id into v_id;
  else
    update public.zones_livraison set nom = trim(p_nom), frais = p_frais, delai = nullif(trim(p_delai), ''), actif = coalesce(p_actif, true), ordre = coalesce(p_ordre, 0)
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

-- Réglages du site : clés de commande en plus.
create or replace function public.enregistrer_site_reglages(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare k text; permis text[] := array['nom','slogan','a_propos','vision','valeurs','services','telephone','whatsapp','email','adresse',
  'facebook','instagram','tiktok','afficher_ruptures','afficher_quantites','seuil_stock_limite','jours_nouveaute','sections_accueil',
  'livraison_active','retrait_actif','paiements_site','commande_minimum','message_commande'];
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
    sections_accueil = coalesce(p->'sections_accueil', sections_accueil),
    livraison_active = coalesce((p->>'livraison_active')::boolean, livraison_active),
    retrait_actif = coalesce((p->>'retrait_actif')::boolean, retrait_actif),
    paiements_site = coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'paiements_site') = 'array' then p->'paiements_site' end) x), paiements_site),
    commande_minimum = coalesce((p->>'commande_minimum')::int, commande_minimum),
    message_commande = coalesce(p->>'message_commande', message_commande),
    maj_le = now();
end $$;

-- ---------------------------------------------------------------------
-- 5. Droits
-- ---------------------------------------------------------------------
revoke execute on function public.voit_commande(uuid), public.site_stock_boutique(uuid, uuid), public.peut_traiter_commande(uuid), public.meme_telephone(text, text) from public, anon;
grant execute on function public.voit_commande(uuid), public.peut_traiter_commande(uuid) to authenticated;
revoke execute on function public.site_stock_boutique(uuid, uuid) from authenticated;
revoke execute on function public.site_options_commande(), public.site_verifier_panier(jsonb, uuid), public.site_commander(jsonb),
  public.site_suivre_commande(text, text), public.site_annuler_commande(text, text),
  public.commande_changer_statut(uuid, text, text, jsonb), public.commande_enregistrer_paiement(uuid, text, int, text, text),
  public.commande_valider_paiement(uuid, text, text), public.enregistrer_zone_livraison(uuid, text, int, text, boolean, int) from public, anon;
grant execute on function public.site_options_commande(), public.site_verifier_panier(jsonb, uuid), public.site_commander(jsonb),
  public.site_suivre_commande(text, text), public.site_annuler_commande(text, text) to anon, authenticated;
grant execute on function public.commande_changer_statut(uuid, text, text, jsonb), public.commande_enregistrer_paiement(uuid, text, int, text, text),
  public.commande_valider_paiement(uuid, text, text), public.enregistrer_zone_livraison(uuid, text, int, text, boolean, int) to authenticated;
revoke all on public.zones_livraison, public.commandes_en_ligne, public.lignes_commande_en_ligne, public.historique_commandes, public.paiements_commandes from anon;
revoke usage on sequence public.seq_commande_en_ligne from anon;
