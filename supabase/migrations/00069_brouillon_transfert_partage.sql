-- Brouillon de transfert : la direction et les responsables du stock du départ ou de l'arrivée
-- peuvent aussi le reprendre (modifier, envoyer), pas seulement son auteur — par exemple quand
-- l'auteur a quitté l'entreprise ou que la saisie a été commencée par une collègue.
-- Et correctif : envoyer un brouillon déjà enregistré échouait
-- (« statut is of type statut_transfert but expression is of type text »).
do $$
declare v text;
begin
  v := pg_get_functiondef('public.creer_transfert(jsonb)'::regprocedure);
  v := regexp_replace(v,
    't\.statut <> ''brouillon'' or t\.demande_par <> \(select auth\.uid\(\)\) then\s+raise exception ''Seul l''''auteur modifie son brouillon''',
    't.statut <> ''brouillon'' or not (t.demande_par = (select auth.uid()) or public.est_super_admin()'
      || ' or public.peut_gerer_stock(t.source_id) or public.peut_gerer_stock(t.destination_id)) then'
      || ' raise exception ''Seuls l''''auteur, la direction et les responsables du stock modifient ce brouillon''');
  v := regexp_replace(v,
    'statut = case when v_brouillon then ''brouillon'' else ''demande'' end,',
    'statut = (case when v_brouillon then ''brouillon'' else ''demande'' end)::public.statut_transfert,');
  if position('responsables du stock modifient' in v) = 0 or position('end)::public.statut_transfert,' in v) = 0 then
    raise exception 'creer_transfert : texte attendu introuvable';
  end if;
  execute v;

  v := pg_get_functiondef('public.soumettre_transfert(uuid)'::regprocedure);
  v := regexp_replace(v,
    'if t\.id is null or t\.demande_par <> \(select auth\.uid\(\)\) then raise exception ''Seul l''''auteur soumet son brouillon''',
    'if t.id is null or not (t.demande_par = (select auth.uid()) or public.est_super_admin()'
      || ' or public.peut_gerer_stock(t.source_id) or public.peut_gerer_stock(t.destination_id)) then'
      || ' raise exception ''Seuls l''''auteur, la direction et les responsables du stock envoient ce brouillon''');
  if position('responsables du stock envoient' in v) = 0 then raise exception 'soumettre_transfert : texte attendu introuvable'; end if;
  execute v;
end $$;
