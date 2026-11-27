-- =====================================================================
-- 00032 Tâches planifiées (pg_cron) : sauvegarde de la nuit, alerte du matin
-- =====================================================================
-- Heures en temps universel (celui du Togo) : sauvegarde à 2 h, péremptions à 7 h.
-- Sans pg_cron (base de test), rien n'est planifié.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron';
    execute $c$select cron.schedule('maxi-sauvegarde-quotidienne', '0 2 * * *', 'select public.sauvegarde_automatique()')$c$;
    execute $c$select cron.schedule('maxi-alerte-peremptions', '0 7 * * *', 'select public.alerter_peremptions(30)')$c$;
  end if;
end $$;
