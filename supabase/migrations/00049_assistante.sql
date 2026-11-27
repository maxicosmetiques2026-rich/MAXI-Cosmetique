-- =====================================================================
-- 00049 Assistante de direction : mêmes droits que la directrice
-- =====================================================================
-- Une assistante est un compte de direction (rôle super_admin) qui porte le
-- titre « Assistante de direction » : elle voit et fait tout ce que la directrice
-- voit et fait. Seul le libellé affiché change (menu, équipe, messagerie, journal).

alter table public.profils add column fonction text check (fonction in ('assistante'));
alter table public.profils add constraint fonction_de_direction check (fonction is null or role = 'super_admin');

-- Un compte qui quitte la direction perd le titre.
create function public.fonction_selon_role() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.role <> 'super_admin' then new.fonction := null; end if;
  return new;
end $$;
create trigger fonction_selon_role before insert or update of role on public.profils
  for each row execute function public.fonction_selon_role();

create function public.definir_fonction(p_profil uuid, p_fonction text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction attribue ce titre' using errcode = '42501';
  end if;
  if p_fonction is not null and p_fonction <> 'assistante' then
    raise exception 'Titre inconnu' using errcode = '22023';
  end if;
  update public.profils set fonction = p_fonction where id = p_profil and role = 'super_admin';
  if not found then raise exception 'Le titre ne s’applique qu’à un compte de direction' using errcode = '22023'; end if;
end $$;

revoke execute on function public.definir_fonction(uuid, text) from public, anon;
revoke execute on function public.fonction_selon_role() from public, anon, authenticated;
grant execute on function public.definir_fonction(uuid, text) to authenticated;
