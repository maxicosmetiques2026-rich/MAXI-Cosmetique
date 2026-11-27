-- =====================================================================
-- 00055 Un client saisi à la caisse entre dans le fichier clients
-- =====================================================================
-- Quand une vente porte un nom de client sans fiche (saisie libre à la
-- caisse, vente directe, vente gardée hors connexion), on retrouve le
-- client par son numéro (8 derniers chiffres) ou, à défaut, par son nom
-- exact s'il n'y en a qu'un ; sinon on crée sa fiche. La vente est
-- rattachée à cette fiche : elle apparaît dans le volet Clients.

create function public.client_depuis_vente() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_nom text := nullif(left(trim(new.client_nom), 80), ''); v_tel text; v_id uuid;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  if new.client_id is not null or v_nom is null or length(v_nom) < 2 then return new; end if;
  v_tel := nullif(regexp_replace(trim(coalesce(new.client_telephone, '')), '\s+', ' ', 'g'), '');
  if v_tel is not null and v_tel !~ '^\+?[0-9 ]{8,20}$' then v_tel := null; end if;
  if v_tel is not null then
    select id into v_id from public.clients where actif and public.tel_court(telephone) = public.tel_court(v_tel) order by cree_le limit 1;
  end if;
  if v_id is null and v_tel is null then
    select min(id::text)::uuid into v_id from public.clients
     where actif and lower(trim(coalesce(prenom || ' ', '') || nom)) = lower(v_nom) or actif and lower(trim(nom)) = lower(v_nom)
    having count(*) = 1;
  end if;
  if v_id is null then
    insert into public.clients (nom, telephone, note, cree_par)
    values (v_nom, v_tel, 'Fiche créée à la caisse', coalesce(new.vendeur_id, (select auth.uid())))
    returning id into v_id;
  end if;
  new.client_id := v_id;
  return new;
end $$;
revoke execute on function public.client_depuis_vente() from public, anon, authenticated;
create trigger client_depuis_vente before insert on public.ventes for each row execute function public.client_depuis_vente();
