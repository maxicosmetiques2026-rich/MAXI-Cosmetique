-- =====================================================================
-- 00010 Corrections signalées par le conseiller de sécurité de Supabase
-- =====================================================================
-- 1. Sur Supabase, les droits par défaut donnent EXECUTE au rôle « anon »
--    (visiteur non connecté) pour toute nouvelle fonction : la révocation par
--    défaut de 00008 ne s'applique pas à ces droits-là. Règle pour toutes les
--    migrations : chaque fonction créée est suivie de
--      revoke execute ... from public, anon;  puis  grant ... to authenticated;
-- 2. pg_net s'installe dans « public » : on le range dans « extensions ».
--    Ses fonctions restent dans le schéma « net », déclencheurs inchangés.

revoke execute on function public.deconnecter_appareils(uuid) from public, anon;

do $$ begin
  if exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace
              where e.extname = 'pg_net' and n.nspname = 'public') then
    drop extension pg_net;
    create schema if not exists extensions;
    create extension pg_net with schema extensions;
  end if;
end $$;
