-- =====================================================================
-- 00004 Demandes de transfert entre boutiques
-- =====================================================================
-- Circuit : la boutique qui MANQUE demande  ->  la boutique qui A expédie (ou refuse)
--           ->  la boutique qui a demandé confirme la réception.
-- Le stock sort à l'expédition et entre à la réception : pendant le trajet,
-- la marchandise n'est comptée nulle part, et l'écart éventuel est tracé.

create type public.statut_transfert as enum ('demande','refuse','annule','expedie','recu');

create table public.transferts (
  id              uuid primary key default gen_random_uuid(),
  numero          bigint generated always as identity unique,
  source_id       uuid not null references public.boutiques(id),   -- celle qui fournit
  destination_id  uuid not null references public.boutiques(id),   -- celle qui demande
  statut          public.statut_transfert not null default 'demande',
  note            text check (length(note) <= 300),
  demande_par     uuid not null references public.profils(id),
  demande_le      timestamptz not null default now(),
  traite_par      uuid references public.profils(id),
  traite_le       timestamptz,
  motif_refus     text check (length(motif_refus) <= 200),
  recu_par        uuid references public.profils(id),
  recu_le         timestamptz,
  check (source_id <> destination_id)
);
create index on public.transferts (source_id, statut);
create index on public.transferts (destination_id, statut);

create table public.lignes_transfert (
  transfert_id        uuid not null references public.transferts(id),
  produit_id          uuid not null references public.produits(id),
  quantite_demandee   int not null check (quantite_demandee > 0),
  quantite_expediee   int check (quantite_expediee >= 0),
  quantite_recue      int check (quantite_recue >= 0),
  primary key (transfert_id, produit_id)
);

alter table public.transferts       enable row level security;
alter table public.lignes_transfert enable row level security;

create policy transferts_lecture on public.transferts for select to authenticated
  using (public.travaille_dans(source_id) or public.travaille_dans(destination_id));
create policy lignes_transfert_lecture on public.lignes_transfert for select to authenticated
  using (exists (select 1 from public.transferts t where t.id = transfert_id));

grant select on public.transferts, public.lignes_transfert to authenticated;

-- Lignes : [{"produit_id": "...", "quantite": 5}]
create function public.demander_transfert(p_source uuid, p_destination uuid, p_lignes jsonb, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; l jsonb;
begin
  if not public.travaille_dans(p_destination) then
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

create function public.annuler_transfert(p_transfert uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.travaille_dans(t.destination_id) then
    raise exception 'Annulation refusée' using errcode = '42501';
  end if;
  if t.statut <> 'demande' then raise exception 'Seule une demande pas encore traitée peut être annulée'; end if;
  update public.transferts set statut = 'annule', traite_par = (select auth.uid()), traite_le = now() where id = p_transfert;
end $$;

create function public.refuser_transfert(p_transfert uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_boutique(t.source_id) then
    raise exception 'Seul le gérant de la boutique sollicitée peut refuser' using errcode = '42501';
  end if;
  if t.statut <> 'demande' then raise exception 'Demande déjà traitée'; end if;
  update public.transferts
     set statut = 'refuse', motif_refus = nullif(trim(p_motif), ''), traite_par = (select auth.uid()), traite_le = now()
   where id = p_transfert;
end $$;

-- Expédier : on peut envoyer moins que demandé, jamais plus que le stock.
-- Lignes : [{"produit_id": "...", "quantite": 4}]  (absente = 0)
create function public.expedier_transfert(p_transfert uuid, p_lignes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int; v_stock int; v_total int := 0;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.peut_gerer_boutique(t.source_id) then
    raise exception 'Seul le gérant de la boutique sollicitée peut expédier' using errcode = '42501';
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

-- Recevoir : on déclare ce qui est réellement arrivé. Sans lignes, on reçoit tout ce qui a été expédié.
create function public.recevoir_transfert(p_transfert uuid, p_lignes jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.transferts; lt public.lignes_transfert; v_qte int;
begin
  select * into t from public.transferts where id = p_transfert for update;
  if t.id is null or not public.travaille_dans(t.destination_id) then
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

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
