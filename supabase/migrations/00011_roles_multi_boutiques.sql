-- =====================================================================
-- 00011 Nouveaux rôles (cahier des charges, sections 4.3 et 5.5)
-- =====================================================================
-- Séparé de 00012 : une valeur ajoutée à un type énuméré ne peut pas servir
-- dans la même transaction que son ajout.
--
-- Rôle GLOBAL d'un compte (table profils) :
--   super_admin           administrateur général
--   responsable_enseigne  une enseigne et toutes ses boutiques
--   employe               travaille dans une ou plusieurs boutiques (affectations)
-- Les anciennes valeurs « gerant » et « vendeur » restent dans le type (on ne
-- retire pas une valeur d'un type énuméré) mais ne sont plus acceptées sur un profil.
alter type public.role_utilisateur add value if not exists 'employe';

-- Rôle d'un employé DANS une boutique : un même compte peut être gérant ici et
-- vendeur ailleurs.
create type public.role_boutique as enum ('gerant', 'gestionnaire_stock', 'comptable', 'vendeur');
