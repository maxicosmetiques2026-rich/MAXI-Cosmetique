-- =====================================================================
-- 00013 Rôle « superviseur » dans une boutique ou un magasin
-- =====================================================================
-- Séparé de 00014 : une valeur ajoutée à un type énuméré ne peut pas servir
-- dans la même transaction que son ajout.
-- Le superviseur reçoit des affectations, comme une gérante, mais il ne fait
-- que regarder : ventes, stock, mouvements, clôtures et transferts des
-- boutiques et magasins qui lui sont confiés, sans rien pouvoir modifier.
alter type public.role_boutique add value if not exists 'superviseur';
