-- =====================================================================
-- 00044 Packs et produits combinés
-- =====================================================================
-- Un pack est un produit du catalogue (nom, prix global, code-barres) dont la
-- composition est enregistrée. Il n'a pas de stock propre : vendre un pack
-- sort ses composants (avec leurs lots), l'annuler ou le reprendre les remet.
-- La base vérifie la disponibilité de chaque composant avant la vente. Son
-- coût est la somme des coûts des composants, tenue à jour seule ; sa marge
-- en découle. Composition modifiable par les comptes qui gèrent le catalogue.
-- =====================================================================

alter table public.produits add column est_pack boolean not null default false;
grant select (est_pack) on public.produits to authenticated;

create table public.composants_pack (
  pack_id       uuid not null references public.produits(id),
  composant_id  uuid not null references public.produits(id),
  quantite      int not null check (quantite between 1 and 100),
  primary key (pack_id, composant_id),
  check (pack_id <> composant_id)
);
create index on public.composants_pack (composant_id);
alter table public.composants_pack enable row level security;
create policy composants_lecture on public.composants_pack for select to authenticated using (public.est_actif());
revoke all on public.composants_pack from anon;
grant select on public.composants_pack to authenticated;
create trigger audit after insert or update or delete on public.composants_pack for each row execute function public.journaliser();

-- Coût d'un pack : somme des coûts connus des composants (null si un coût manque).
create function public.cout_pack(p_pack uuid) returns int
language sql stable security definer set search_path = '' as $$
  select case when bool_and(p.prix_achat is not null) then sum(p.prix_achat * c.quantite)::int end
    from public.composants_pack c join public.produits p on p.id = c.composant_id where c.pack_id = p_pack
$$;

-- Packs disponibles dans un lieu : limités par le composant le plus rare.
create function public.disponibilite_pack(p_boutique uuid, p_pack uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(min(floor(coalesce(s.quantite, 0)::numeric / c.quantite))::int, 0)
    from public.composants_pack c
    left join public.stocks s on s.produit_id = c.composant_id and s.boutique_id = p_boutique
   where c.pack_id = p_pack
$$;

-- p_composants : [{ produit_id, quantite }] ; liste vide : le produit n'est plus un pack.
create function public.definir_pack(p_pack uuid, p_composants jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare l jsonb; v_id uuid; v_q int; n int;
begin
  if not public.peut_gerer_catalogue() then raise exception 'Droits insuffisants pour le catalogue' using errcode = '42501'; end if;
  if not public.a_le_droit('ajout_produits') then raise exception 'Ce droit vous a été retiré (ajout produits)' using errcode = '42501'; end if;
  if not exists (select 1 from public.produits where id = p_pack and actif) then raise exception 'Produit inconnu' using errcode = '22023'; end if;
  if exists (select 1 from public.composants_pack where composant_id = p_pack) then
    raise exception 'Ce produit entre dans un autre pack : il ne peut pas devenir un pack' using errcode = '22023';
  end if;
  if jsonb_typeof(p_composants) <> 'array' then raise exception 'Composition invalide' using errcode = '22023'; end if;
  n := jsonb_array_length(p_composants);
  if n = 1 or n > 20 then raise exception 'Un pack compte de 2 à 20 produits' using errcode = '22023'; end if;
  if n > 0 and exists (select 1 from public.stocks where produit_id = p_pack and quantite <> 0) then
    raise exception 'Ce produit a du stock à lui : un pack n''en a pas, ses composants le portent' using errcode = '22023';
  end if;
  delete from public.composants_pack where pack_id = p_pack;
  for l in select * from jsonb_array_elements(p_composants) loop
    v_id := (l->>'produit_id')::uuid; v_q := (l->>'quantite')::int;
    if v_q is null or v_q < 1 or v_q > 100 then raise exception 'Quantité d''un composant : de 1 à 100' using errcode = '22023'; end if;
    if not exists (select 1 from public.produits where id = v_id and actif and not est_pack) then
      raise exception 'Un composant doit être un produit simple du catalogue' using errcode = '22023';
    end if;
    insert into public.composants_pack (pack_id, composant_id, quantite) values (p_pack, v_id, v_q);
  end loop;
  update public.produits set est_pack = n > 0, prix_achat = case when n > 0 then public.cout_pack(p_pack) else prix_achat end where id = p_pack;
end $$;

-- Un mouvement sur un pack devient celui de ses composants.
create function public.mouvement_pack() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_nom text; c record; v_dispo int;
begin
  if not exists (select 1 from public.produits where id = new.produit_id and est_pack) then return new; end if;
  select nom || coalesce(' ' || variante, '') into v_nom from public.produits where id = new.produit_id;
  if new.type::text not in ('vente', 'annulation_vente', 'retour_client') then
    raise exception '« % » est un pack : son stock est celui de ses composants', v_nom using errcode = '22023';
  end if;
  for c in select cp.composant_id, cp.quantite, p.nom || coalesce(' ' || p.variante, '') as nom
             from public.composants_pack cp join public.produits p on p.id = cp.composant_id where cp.pack_id = new.produit_id loop
    if new.quantite < 0 then
      select coalesce((select quantite from public.stocks where boutique_id = new.boutique_id and produit_id = c.composant_id), 0) into v_dispo;
      if v_dispo < -new.quantite * c.quantite then
        raise exception 'Pack « % » : il manque « % » (% en stock, % nécessaires)', v_nom, c.nom, v_dispo, -new.quantite * c.quantite using errcode = '22023';
      end if;
    end if;
    insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
    values (new.boutique_id, c.composant_id, new.type, new.quantite * c.quantite, new.reference,
            left(coalesce(new.motif || ' · ', '') || 'Pack ' || v_nom, 200), new.auteur_id);
  end loop;
  return null;   -- le pack lui-même ne bouge pas
end $$;
create trigger pack_eclate before insert on public.mouvements_stock for each row execute function public.mouvement_pack();

-- Coût du pack tenu à jour quand celui d'un composant change.
create function public.cout_packs_a_jour() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.prix_achat is distinct from old.prix_achat and not new.est_pack then
    update public.produits p set prix_achat = public.cout_pack(p.id)
     where p.est_pack and p.id in (select pack_id from public.composants_pack where composant_id = new.id);
  end if;
  return null;
end $$;
create trigger cout_packs after update of prix_achat on public.produits for each row execute function public.cout_packs_a_jour();

-- Catalogue de la caisse : un pack est disponible selon ses composants.
drop function public.catalogue_boutique(uuid);
create function public.catalogue_boutique(p_boutique uuid)
returns table (produit_id uuid, nom text, marque text, variante text, code_barres text, categorie_id uuid,
               prix int, prix_normal int, en_promo boolean, quantite int, seuil_alerte int, en_ligne boolean,
               vente_bloquee boolean, motif_blocage text, prix_minimum int, est_pack boolean)
language sql stable security invoker set search_path = '' as $$
  select p.id, p.nom, p.marque, p.variante, p.code_barres, p.categorie_id,
         public.prix_effectif(p_boutique, p.id),
         coalesce(pb.prix_vente, p.prix_vente),
         public.prix_effectif(p_boutique, p.id) < coalesce(pb.prix_vente, p.prix_vente),
         case when p.est_pack then public.disponibilite_pack(p_boutique, p.id) else coalesce(s.quantite, 0) end,
         coalesce(s.seuil_alerte, 0), coalesce(pb.en_ligne, false),
         p.vente_bloquee or coalesce(pb.vente_bloquee, false),
         coalesce(case when p.vente_bloquee then p.motif_blocage end, case when pb.vente_bloquee then pb.motif_blocage end),
         public.minimum_vente(p.id), p.est_pack
    from public.produits p
    left join public.produits_boutique pb on pb.produit_id = p.id and pb.boutique_id = p_boutique
    left join public.stocks s on s.produit_id = p.id and s.boutique_id = p_boutique
   where p.actif and coalesce(pb.actif, true)
   order by p.nom
$$;

-- Ventes des packs d'un lieu (ou de tous les lieux visibles) sur une période.
create function public.ventes_packs(p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns table (pack_id uuid, pack text, unites bigint, chiffre_affaires bigint, cout bigint, marge bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.nom || coalesce(' ' || p.variante, ''), sum(l.quantite)::bigint, round(sum(l.montant))::bigint,
         case when public.a_le_droit('benefices', p_boutique) and public.voit_couts() then round(sum(l.cout))::bigint end,
         case when public.a_le_droit('benefices', p_boutique) and public.voit_couts() then round(sum(l.montant - l.cout))::bigint end
    from public.lignes_nettes(p_boutique, p_debut, p_fin) l join public.produits p on p.id = l.produit_id and p.est_pack
   group by p.id, p.nom, p.variante
   order by 4 desc
$$;

-- Restauration : le pack et sa composition reviennent avec le catalogue.
alter function public.contenu_sauvegarde() rename to contenu_sauvegarde_avant_packs;
revoke execute on function public.contenu_sauvegarde_avant_packs() from public, anon, authenticated;
create function public.contenu_sauvegarde() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.contenu_sauvegarde_avant_packs()
      || jsonb_build_object('composants_pack', coalesce((select jsonb_agg(to_jsonb(t)) from public.composants_pack t), '[]'))
$$;
revoke execute on function public.contenu_sauvegarde() from public, anon, authenticated;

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

  -- Composition des packs.
  insert into public.composants_pack select s.* from jsonb_populate_recordset(null::public.composants_pack, coalesce(t->'composants_pack', '[]')) s
   where exists (select 1 from public.produits p where p.id = s.pack_id) and exists (select 1 from public.produits p where p.id = s.composant_id)
  on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('composants_pack', n);

  -- Le drapeau reste levé jusqu'à la fin de la transaction : les contrôles différés
  -- (prix minimal des ventes) ne rejugent pas l'historique restauré.
  return b;
end $$;

revoke execute on function public.cout_pack(uuid), public.disponibilite_pack(uuid, uuid), public.definir_pack(uuid, jsonb),
  public.mouvement_pack(), public.cout_packs_a_jour(), public.catalogue_boutique(uuid), public.ventes_packs(uuid, timestamptz, timestamptz) from public, anon;
revoke execute on function public.mouvement_pack(), public.cout_packs_a_jour(), public.cout_pack(uuid) from authenticated;
grant execute on function public.disponibilite_pack(uuid, uuid), public.definir_pack(uuid, jsonb), public.catalogue_boutique(uuid),
  public.ventes_packs(uuid, timestamptz, timestamptz) to authenticated;
