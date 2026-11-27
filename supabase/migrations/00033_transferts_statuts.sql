-- =====================================================================
-- 00033 Transferts : nouveaux statuts
-- =====================================================================
-- Séparés du reste : une valeur ajoutée à un type énuméré ne peut servir
-- qu'une fois la migration qui l'ajoute terminée.
--   brouillon : demande préparée mais pas encore envoyée
--   valide    : demande acceptée par un responsable, à préparer
--   prepare   : marchandise prélevée, prête à partir
--   partiel   : une partie reçue, le reste encore en transit
--   ecart     : réception terminée avec des écarts à régler
alter type public.statut_transfert add value if not exists 'brouillon';
alter type public.statut_transfert add value if not exists 'valide';
alter type public.statut_transfert add value if not exists 'prepare';
alter type public.statut_transfert add value if not exists 'partiel';
alter type public.statut_transfert add value if not exists 'ecart';
