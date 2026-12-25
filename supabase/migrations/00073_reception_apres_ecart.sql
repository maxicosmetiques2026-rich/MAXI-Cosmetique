-- =====================================================================
-- 00073 Transfert : on peut encore réceptionner après un écart.
-- =====================================================================
-- Avant : une réception validée trop vite (quantités à 0) passait le transfert en « Écart à régler ». Il ne se
-- réceptionnait plus : il restait « perte » ou « retour au départ », alors que la marchandise était bien arrivée.
-- Tant qu'il reste des unités en transit, la boutique d'arrivée peut maintenant compléter la réception.
do $$
declare v text; v_nouveau text;
begin
  v := pg_get_functiondef('public.receptionner_transfert(uuid, jsonb, boolean, text)'::regprocedure);
  v_nouveau := replace(v,
    'if t.statut not in (''expedie'', ''partiel'') then raise exception ''Ce transfert n''''est pas en route''; end if;',
    'if t.statut not in (''expedie'', ''partiel'', ''ecart'') then raise exception ''Ce transfert n''''est pas en route''; end if;'
      || ' if t.statut = ''ecart'' and not exists (select 1 from public.lignes_transfert x where x.transfert_id = p_transfert'
      || ' and coalesce(x.quantite_expediee, 0) > coalesce(x.quantite_recue, 0) + x.quantite_endommagee + x.quantite_regularisee)'
      || ' then raise exception ''Tout est déjà reçu : il reste à régler les écarts''; end if;');
  if v_nouveau = v then raise exception 'receptionner_transfert : texte attendu introuvable'; end if;
  execute v_nouveau;
end $$;
