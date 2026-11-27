-- =====================================================================
-- 00052 L'argent qui sort de la caisse arrive dans E-Dépenses
-- =====================================================================
-- E-Dépenses est le centre de contrôle de l'argent : tout ce qui sort de la
-- caisse d'une boutique y apparaît.
--   · Dépense payée en caisse : elle devient une dépense « payée » (comptée dans
--     les totaux et les budgets), rattachée au mouvement de caisse.
--   · Retrait (banque, coffre) : il devient une « sortie de caisse à recevoir ».
--     La direction confirme ensuite sur quel compte (banque, coffre, Mobile Money)
--     l'argent est arrivé : le compte est crédité. Rien ne se perd entre les deux.
--   · Entrée (appoint) : visible dans la même liste, pour mémoire.
-- La direction est prévenue de chaque retrait et de chaque dépense payée en caisse.

alter table public.depenses add column mouvement_caisse_id bigint unique references public.mouvements_caisse(id);

create table public.sorties_caisse (
  id                  uuid primary key default gen_random_uuid(),
  mouvement_caisse_id bigint not null unique references public.mouvements_caisse(id),
  boutique_id         uuid not null references public.boutiques(id),
  type                public.type_mouvement_caisse not null,
  montant             int not null check (montant > 0),
  motif               text not null,
  auteur_id           uuid not null references public.profils(id),
  sortie_le           timestamptz not null default now(),
  statut              text not null default 'a_recevoir' check (statut in ('a_recevoir', 'recue', 'depense', 'entree')),
  compte_id           uuid references public.comptes_tresorerie(id),
  recue_par           uuid references public.profils(id),
  recue_le            timestamptz,
  depense_id          uuid references public.depenses(id)
);
create index on public.sorties_caisse (statut, sortie_le desc);
create index on public.sorties_caisse (boutique_id, sortie_le desc);
alter table public.sorties_caisse enable row level security;
create policy sorties_caisse_lecture on public.sorties_caisse for select to authenticated
  using (public.est_super_admin() or public.peut_voir_finances(boutique_id));
create policy sorties_caisse_droit on public.sorties_caisse as restrictive for select to authenticated using (public.a_le_droit('depenses', boutique_id));
grant select on public.sorties_caisse to authenticated;
revoke all on public.sorties_caisse from anon;
create trigger audit after insert or update or delete on public.sorties_caisse for each row execute function public.journaliser();

create function public.caisse_vers_edepenses() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_dep uuid; v_nom text;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return null; end if;
  select nom into v_nom from public.boutiques where id = new.boutique_id;
  if new.type = 'depense' then
    insert into public.depenses (boutique_id, categorie, libelle, montant, mode, date_depense, statut,
                                 demande_par, decide_par, decide_le, paye_par, paye_le, note, mouvement_caisse_id)
    values (new.boutique_id, 'Caisse', left(new.motif, 200), new.montant, 'especes', (new.cree_le at time zone 'Africa/Lome')::date, 'payee',
            new.auteur_id, new.auteur_id, new.cree_le, new.auteur_id, new.cree_le, 'Payée en espèces depuis la caisse', new.id)
    returning id into v_dep;
  end if;
  insert into public.sorties_caisse (mouvement_caisse_id, boutique_id, type, montant, motif, auteur_id, sortie_le, statut, depense_id)
  values (new.id, new.boutique_id, new.type, new.montant, new.motif, new.auteur_id, new.cree_le,
          case new.type when 'retrait' then 'a_recevoir' when 'depense' then 'depense' else 'entree' end, v_dep);
  if new.type in ('retrait', 'depense') then
    perform public.notifier(public.directrices(), 'rappel', case when new.type = 'retrait' then 'important' else 'information' end::public.niveau_notification,
      case when new.type = 'retrait' then 'Argent sorti de la caisse : ' || new.montant || ' FCFA' else 'Dépense payée en caisse : ' || new.montant || ' FCFA' end,
      coalesce(v_nom, 'Boutique') || ' · ' || new.motif || case when new.type = 'retrait' then ' · à confirmer à son arrivée' else '' end,
      '/depenses/caisses', 'sortie_caisse:' || new.id);
  end if;
  return null;
end $$;
create trigger vers_edepenses after insert on public.mouvements_caisse for each row execute function public.caisse_vers_edepenses();

-- La direction confirme l'arrivée d'un retrait sur un compte (banque, coffre…) : le compte est crédité.
create function public.recevoir_sortie_caisse(p_sortie uuid, p_compte uuid, p_reference text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.sorties_caisse; c public.comptes_tresorerie;
begin
  if not public.est_super_admin() then raise exception 'Seule la direction confirme l’arrivée de l’argent' using errcode = '42501'; end if;
  select * into s from public.sorties_caisse where id = p_sortie for update;
  if s.id is null then raise exception 'Sortie introuvable' using errcode = 'P0002'; end if;
  if s.statut <> 'a_recevoir' then raise exception 'Cette sortie est déjà traitée' using errcode = '22023'; end if;
  select * into c from public.comptes_tresorerie where id = p_compte and actif;
  if c.id is null then raise exception 'Compte introuvable' using errcode = '22023'; end if;
  insert into public.mouvements_tresorerie (compte_id, nature, montant, libelle, reference, lien_id, date_operation, auteur_id)
  values (c.id, 'depot', s.montant, left('Versement de la caisse · ' || coalesce((select nom from public.boutiques where id = s.boutique_id), '') || ' · ' || s.motif, 200),
          nullif(left(trim(coalesce(p_reference, '')), 80), ''), s.id, current_date, (select auth.uid()));
  update public.sorties_caisse set statut = 'recue', compte_id = c.id, recue_par = (select auth.uid()), recue_le = now() where id = s.id;
end $$;

revoke execute on function public.caisse_vers_edepenses() from public, anon, authenticated;
revoke execute on function public.recevoir_sortie_caisse(uuid, uuid, text) from public, anon;
grant execute on function public.recevoir_sortie_caisse(uuid, uuid, text) to authenticated;
