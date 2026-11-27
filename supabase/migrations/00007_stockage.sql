-- =====================================================================
-- 00007 Stockage des fichiers (photos produits, pièces jointes du chat)
-- =====================================================================
-- Tous les compartiments sont PRIVÉS : un fichier n'est lisible qu'avec une
-- session valide et les droits sur son dossier. Taille et types limités
-- côté serveur, pas seulement dans l'app.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('produits',   'produits',   false, 2097152,            -- 2 Mo
     array['image/jpeg','image/png','image/webp']),
  ('messagerie', 'messagerie', false, 10485760,           -- 10 Mo
     array['image/jpeg','image/png','image/webp','audio/webm','audio/mp4','audio/ogg','application/pdf'])
on conflict (id) do nothing;

-- Photos produits : toute l'équipe lit, le catalogue est géré par gérant et au-dessus.
create policy produits_photos_lecture on storage.objects for select to authenticated
  using (bucket_id = 'produits' and public.est_actif());
create policy produits_photos_ajout on storage.objects for insert to authenticated
  with check (bucket_id = 'produits' and public.peut_gerer_catalogue());

-- Pièces jointes : chemin « <conversation_id>/<fichier> », réservé aux membres.
create policy messagerie_lecture on storage.objects for select to authenticated
  using (bucket_id = 'messagerie'
         and public.est_membre(((storage.foldername(name))[1])::uuid));
create policy messagerie_ajout on storage.objects for insert to authenticated
  with check (bucket_id = 'messagerie'
              and public.peut_ecrire(((storage.foldername(name))[1])::uuid));
