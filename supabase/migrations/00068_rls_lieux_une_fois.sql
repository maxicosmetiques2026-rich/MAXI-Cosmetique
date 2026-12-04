-- Suite de 00067 : travaille_dans(b) et peut_voir_boutique(b) étaient appelées pour chaque ligne
-- (stock, ventes…). On calcule une fois par requête la liste des lieux concernés, puis on
-- compare. Mêmes droits : la liste est exactement l'ensemble des lieux pour lesquels la
-- fonction répond oui ; une ligne sans lieu (NULL) garde l'appel d'origine.
create or replace function public.lieux_travail() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(b.id), '{}') from public.boutiques b where public.travaille_dans(b.id)
$$;
create or replace function public.lieux_visibles() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(b.id), '{}') from public.boutiques b where public.peut_voir_boutique(b.id)
$$;
revoke execute on function public.lieux_travail(), public.lieux_visibles() from public, anon;
grant execute on function public.lieux_travail(), public.lieux_visibles() to authenticated;

create or replace function pg_temp.accelerer(t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(regexp_replace(t,
    -- a_le_droit('…') sans lieu : constant pour toute la requête.
    '(?<!SELECT )(?<![a-z_.])a_le_droit\((''[a-z_]+''::text)\)', '(SELECT public.a_le_droit(\1))', 'g'),
    '(?<![a-z_.])travaille_dans\(([a-z_]+(\.[a-z_]+)?)\)',
    '(\1 = ANY ((SELECT public.lieux_travail())::uuid[]) OR (\1 IS NULL AND public.travaille_dans(\1)))', 'g'),
    '(?<![a-z_.])peut_voir_boutique\(([a-z_]+(\.[a-z_]+)?)\)',
    '(\1 = ANY ((SELECT public.lieux_visibles())::uuid[]) OR (\1 IS NULL AND public.peut_voir_boutique(\1)))', 'g')
$$;

do $$
declare p record; q text; c text; cmd text;
begin
  for p in select * from pg_policies where schemaname = 'public' loop
    q := pg_temp.accelerer(p.qual); c := pg_temp.accelerer(p.with_check);
    if q is distinct from p.qual or c is distinct from p.with_check then
      cmd := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
      if q is not null then cmd := cmd || ' using (' || q || ')'; end if;
      if c is not null then cmd := cmd || ' with check (' || c || ')'; end if;
      execute cmd;
    end if;
  end loop;
end $$;
