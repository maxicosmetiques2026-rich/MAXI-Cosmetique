-- =====================================================================
-- 00035 Mouvements de stock : nouveaux types
-- =====================================================================
-- Séparés du reste (une valeur ajoutée à un type énuméré ne sert qu'après
-- la fin de la migration qui l'ajoute).
--   retour_client : article rendu par un client (+)
--   offert        : produit offert (-)
--   demonstration : produit utilisé pour un test ou une démonstration (-)
alter type public.type_mouvement add value if not exists 'retour_client';
alter type public.type_mouvement add value if not exists 'offert';
alter type public.type_mouvement add value if not exists 'demonstration';
