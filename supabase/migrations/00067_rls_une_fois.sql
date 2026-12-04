-- Règles d'accès plus rapides : les fonctions sans argument (est_actif(), est_super_admin(),
-- auth.uid()…) étaient recalculées pour CHAQUE ligne lue. Écrites « (select f()) », Postgres
-- ne les calcule qu'une fois par requête. Mêmes règles, même résultat ; seulement plus rapide
-- (catalogue d'une boutique : 270 ms → environ 60 ms côté base).
do $$
declare
  p record; q text; c text; cmd text;
  motif constant text := '(?<!SELECT )\m(auth\.uid|est_actif|est_super_admin|sert_les_clients|est_direction|voit_couts|peut_voir_fournisseurs)\(\)';
begin
  for p in select * from pg_policies where schemaname = 'public' loop
    q := regexp_replace(p.qual, motif, '(SELECT \1())', 'g');
    c := regexp_replace(p.with_check, motif, '(SELECT \1())', 'g');
    if q is distinct from p.qual or c is distinct from p.with_check then
      -- Les fonctions du schéma public sont nommées en entier (le search_path est vide ici).
      q := regexp_replace(q, '\(SELECT (est_actif|est_super_admin|sert_les_clients|est_direction|voit_couts|peut_voir_fournisseurs)\(\)\)', '(SELECT public.\1())', 'g');
      c := regexp_replace(c, '\(SELECT (est_actif|est_super_admin|sert_les_clients|est_direction|voit_couts|peut_voir_fournisseurs)\(\)\)', '(SELECT public.\1())', 'g');
      cmd := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
      if q is not null then cmd := cmd || ' using (' || q || ')'; end if;
      if c is not null then cmd := cmd || ' with check (' || c || ')'; end if;
      execute cmd;
    end if;
  end loop;
end $$;
