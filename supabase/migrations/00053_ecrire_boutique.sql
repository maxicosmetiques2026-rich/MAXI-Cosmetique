-- =====================================================================
-- 00053 Messagerie : écrire à une boutique
-- =====================================================================
-- « Écrire à une boutique » : on choisit la boutique, on écrit à toute son équipe.
-- · Si on fait déjà partie de la conversation de la boutique (direction, équipe,
--   responsable de l'enseigne), c'est elle qui s'ouvre.
-- · Sinon (par exemple une autre boutique), une conversation à part s'ouvre entre
--   soi et l'équipe de cette boutique ; elle est retrouvée à chaque fois, et les
--   nouveaux membres de l'équipe y sont ajoutés.

create function public.boutiques_joignables() returns table (id uuid, nom text, enseigne text, ville text)
language sql stable security definer set search_path = '' as $$
  select b.id, b.nom, e.nom, b.ville from public.boutiques b left join public.enseignes e on e.id = b.enseigne_id
   where public.est_actif() and b.actif and b.supprimee_le is null and not b.magasin_general
   order by e.nom nulls last, b.nom
$$;

create function public.ouvrir_conversation_boutique(p_boutique uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := (select auth.uid()); v_id uuid; v_nom text; v_cle text;
begin
  if not public.est_actif() then raise exception 'Conversation impossible' using errcode = '42501'; end if;
  select nom into v_nom from public.boutiques where id = p_boutique and actif and supprimee_le is null and not magasin_general;
  if v_nom is null then raise exception 'Boutique introuvable' using errcode = 'P0002'; end if;
  -- Déjà membre de la conversation de la boutique : on l'ouvre.
  select c.id into v_id from public.conversations c join public.membres m on m.conversation_id = c.id and m.profil_id = v_moi
   where c.type = 'boutique' and c.boutique_id = p_boutique;
  if v_id is not null then return v_id; end if;
  v_cle := 'boutique:' || p_boutique || ':' || v_moi;
  select id into v_id from public.conversations where cle_privee = v_cle;
  if v_id is null then
    insert into public.conversations (type, nom, cle_privee, cree_par) values ('groupe', left(v_nom, 80), v_cle, v_moi) returning id into v_id;
  end if;
  insert into public.membres (conversation_id, profil_id)
  select v_id, x from (select v_moi as x
                       union select a.profil_id from public.affectations a join public.profils p on p.id = a.profil_id and p.actif
                                where a.boutique_id = p_boutique) t
  on conflict do nothing;
  return v_id;
end $$;

revoke execute on function public.boutiques_joignables(), public.ouvrir_conversation_boutique(uuid) from public, anon;
grant execute on function public.boutiques_joignables(), public.ouvrir_conversation_boutique(uuid) to authenticated;
