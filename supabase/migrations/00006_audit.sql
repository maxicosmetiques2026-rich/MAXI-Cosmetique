-- =====================================================================
-- 00006 Journal d'audit
-- =====================================================================
-- Qui a fait quoi, quand, sur les données sensibles. Inaltérable, lisible
-- par la direction uniquement. Les ventes et mouvements de stock ont déjà
-- leur propre trace (auteur, date) et ne sont pas dupliqués ici, sauf les
-- annulations et clôtures.

create table public.journal (
  id         bigint generated always as identity primary key,
  acteur_id  uuid,                         -- null = action système ou service
  action     text not null,                -- INSERT / UPDATE / DELETE
  table_nom  text not null,
  cible_id   text,
  avant      jsonb,
  apres      jsonb,
  cree_le    timestamptz not null default now()
);
create index on public.journal (cree_le desc);
create index on public.journal (table_nom, cible_id);

create function public.journaliser() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_avant jsonb; v_apres jsonb; k text;
begin
  if tg_op in ('UPDATE','DELETE') then v_avant := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_apres := to_jsonb(new); end if;
  -- En modification, on ne garde que les champs qui ont changé.
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(v_apres) loop
      if v_avant->k = v_apres->k then v_avant := v_avant - k; v_apres := v_apres - k; end if;
    end loop;
    if v_apres = '{}'::jsonb then return new; end if;
  end if;
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values ((select auth.uid()), tg_op, tg_table_name,
          coalesce(v_apres->>'id', v_avant->>'id', v_apres->>'cle', v_avant->>'cle'), v_avant, v_apres);
  return coalesce(new, old);
end $$;

create trigger audit after insert or update or delete on public.enseignes       for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.boutiques       for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.profils         for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.produits        for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.parametres      for each row execute function public.journaliser();
create trigger audit after insert or update or delete on public.categories      for each row execute function public.journaliser();
create trigger audit after update                     on public.ventes          for each row execute function public.journaliser();
create trigger audit after insert                     on public.clotures_caisse for each row execute function public.journaliser();

create trigger journal_inalterable before update or delete on public.journal
  for each row execute function public.interdire_modification();
create trigger journal_pas_de_vidage before truncate on public.journal
  for each statement execute function public.interdire_modification();

alter table public.journal enable row level security;
create policy journal_lecture on public.journal for select to authenticated using (public.est_super_admin());
grant select on public.journal to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
