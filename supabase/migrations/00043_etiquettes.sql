-- =====================================================================
-- 00043 Étiquettes et codes-barres
-- =====================================================================
-- 1. Codes internes : le générateur saute tout code déjà pris (même un code
--    fabricant commençant par 2) ; un code interne peut être attribué à tous
--    les produits qui n'en ont pas, sans jamais créer de doublon.
-- 2. Impressions d'étiquettes : chaque impression (lieu, format, origine,
--    produits et quantités) est gardée pour être réimprimée à l'identique.
-- =====================================================================

create or replace function public.generer_code_interne() returns text
language plpgsql set search_path = '' as $$
declare base text; code text; somme int; i int;
begin
  loop
    base := '20' || lpad(nextval('public.seq_code_interne')::text, 10, '0');
    somme := 0;
    for i in 1..12 loop
      somme := somme + substr(base, i, 1)::int * case when i % 2 = 0 then 3 else 1 end;
    end loop;
    code := base || ((10 - somme % 10) % 10)::text;
    exit when not exists (select 1 from public.produits where code_barres = code);
  end loop;
  return code;
end $$;

-- Attribue un code interne aux produits sans code-barres (tous, ou ceux de la liste).
create function public.attribuer_codes_internes(p_produits uuid[] default null) returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if not public.peut_gerer_catalogue() then raise exception 'Droits insuffisants pour le catalogue' using errcode = '42501'; end if;
  for r in select id from public.produits
            where actif and code_barres is null and (p_produits is null or id = any (p_produits))
            for update loop
    update public.produits set code_barres = public.generer_code_interne(), code_interne = true where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

create table public.impressions_etiquettes (
  id           uuid primary key default gen_random_uuid(),
  boutique_id  uuid not null references public.boutiques(id),
  format       text not null check (format in ('a4_24', 'a4_40', 'a4_14', 'rouleau_50x30', 'rouleau_40x25')),
  origine      text not null check (origine in ('selection', 'serie', 'reception', 'reimpression')),
  reception_id uuid references public.receptions(id),
  lignes       jsonb not null,
  nb_etiquettes int not null check (nb_etiquettes between 1 and 2000),
  auteur_id    uuid not null references public.profils(id),
  cree_le      timestamptz not null default now()
);
create index on public.impressions_etiquettes (boutique_id, cree_le desc);
create trigger inalterable before update or delete on public.impressions_etiquettes for each row execute function public.interdire_modification();
alter table public.impressions_etiquettes enable row level security;
create policy impressions_lecture on public.impressions_etiquettes for select to authenticated using (public.travaille_dans(boutique_id));
revoke all on public.impressions_etiquettes from anon;
grant select on public.impressions_etiquettes to authenticated;

-- p_lignes : [{ produit_id, quantite }]. Gestion du stock ou de la boutique requise.
create function public.enregistrer_impression(p_boutique uuid, p_format text, p_origine text, p_lignes jsonb, p_reception uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_total int := 0; l jsonb; v_q int;
begin
  if not (public.peut_gerer_stock(p_boutique) or public.peut_gerer_boutique(p_boutique)) then
    raise exception 'Seuls la gérante et le gestionnaire de stock impriment des étiquettes' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 or jsonb_array_length(p_lignes) > 500 then
    raise exception 'Choisissez de 1 à 500 produits' using errcode = '22023';
  end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    v_q := (l->>'quantite')::int;
    if v_q is null or v_q < 1 or v_q > 500 then raise exception 'De 1 à 500 étiquettes par produit' using errcode = '22023'; end if;
    if not exists (select 1 from public.produits where id = (l->>'produit_id')::uuid) then raise exception 'Produit inconnu' using errcode = '22023'; end if;
    v_total := v_total + v_q;
  end loop;
  if v_total > 2000 then raise exception 'Au plus 2 000 étiquettes par impression' using errcode = '22023'; end if;
  if p_reception is not null and not exists (select 1 from public.receptions where id = p_reception and boutique_id = p_boutique) then
    raise exception 'Réception introuvable dans ce lieu' using errcode = '22023';
  end if;
  insert into public.impressions_etiquettes (boutique_id, format, origine, reception_id, lignes, nb_etiquettes, auteur_id)
  values (p_boutique, p_format, p_origine, p_reception,
          (select jsonb_agg(jsonb_build_object('produit_id', e->>'produit_id', 'quantite', (e->>'quantite')::int)) from jsonb_array_elements(p_lignes) e),
          v_total, (select auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.attribuer_codes_internes(uuid[]), public.enregistrer_impression(uuid, text, text, jsonb, uuid) from public, anon;
grant execute on function public.attribuer_codes_internes(uuid[]), public.enregistrer_impression(uuid, text, text, jsonb, uuid) to authenticated;
