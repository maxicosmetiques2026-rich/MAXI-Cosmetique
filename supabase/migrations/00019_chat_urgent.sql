-- =====================================================================
-- 00019 : chat — message urgent, la Directrice dans les boutiques,
--         notifications qui disent quelle boutique est concernée
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Message urgent
-- ---------------------------------------------------------------------
-- N'importe qui peut marquer son message comme urgent en l'écrivant.
alter table public.messages add column urgent boolean not null default false;

-- ---------------------------------------------------------------------
-- 2. La Directrice est membre de la conversation de chaque boutique
-- ---------------------------------------------------------------------
-- Elle voit (et reçoit) ce qui s'y dit, comme l'équipe de la boutique.
create or replace function public.conversations_attendues(p_profil uuid)
returns table (conversation_id uuid, peut_ecrire boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, case when c.type = 'annonces' then p.role in ('super_admin','responsable_enseigne') else true end
    from public.profils p
    join public.conversations c on
         c.type in ('general','annonces')
      or (c.type = 'enseigne' and (p.role = 'super_admin' or c.enseigne_id = p.enseigne_id
            or exists (select 1 from public.affectations a join public.boutiques b on b.id = a.boutique_id
                        where a.profil_id = p.id and b.enseigne_id = c.enseigne_id)))
         -- boutique : ceux qui y sont affectés (superviseurs compris, qui peuvent y écrire),
         -- le responsable de l'enseigne, et la Directrice.
      or (c.type = 'boutique' and (p.role = 'super_admin'
            or exists (select 1 from public.affectations a where a.profil_id = p.id and a.boutique_id = c.boutique_id)
            or (p.role = 'responsable_enseigne'
                and exists (select 1 from public.boutiques b where b.id = c.boutique_id and b.enseigne_id = p.enseigne_id))))
   where p.id = p_profil and p.actif
$$;

do $$ declare r record; begin
  for r in select id from public.profils where actif and role = 'super_admin' loop
    perform public.synchroniser_membre(r.id);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3. Notification d'un message : la boutique concernée, l'urgence
-- ---------------------------------------------------------------------
-- * Écrire à une gérante : sa notification mène au chat de SA boutique
--   (« Pour Bazar · ... »). Une personne sans boutique (Directrice...) la reçoit au chat général.
-- * Message urgent : niveau « urgent » (il passe outre les catégories muettes et reste
--   affiché), une notification à part pour chacun, et les Directrices sont prévenues
--   même si elles ne sont pas dans la conversation.
create or replace function public.notifier_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_auteur text; v_conv public.conversations; v_titre text; v_texte text; v_groupe text;
  v_niveau public.niveau_notification; v_prive boolean;
begin
  if new.supprime_le is not null then return new; end if;
  select nom_complet into v_auteur from public.profils where id = new.auteur_id;
  select * into v_conv from public.conversations where id = new.conversation_id;
  v_prive := v_conv.type = 'prive' or v_conv.nom is null;
  v_groupe := 'conv:' || new.conversation_id;
  v_niveau := case when new.urgent then 'urgent' else 'information' end;
  v_titre := case when new.urgent then 'URGENT · ' else '' end
          || case when v_prive then 'Message de ' || coalesce(v_auteur, 'un collègue') else v_conv.nom end;
  v_texte := case when v_prive then '' else coalesce(v_auteur, '') || ' : ' end
          || case when new.type = 'texte' then left(new.contenu, 200) else 'a envoyé une pièce jointe' end;

  -- Un message ordinaire rafraîchit la notification non lue de la conversation.
  if not new.urgent then
    update public.notifications n
       set titre = left(v_titre, 120), cree_le = now(),
           corps = left(coalesce(case when n.corps like 'Pour %·%' then split_part(n.corps, ' · ', 1) || ' · ' end, '') || v_texte, 300)
     where n.groupe = v_groupe and n.lu_le is null and n.archive_le is null and n.niveau <> 'urgent'
       and n.destinataire_id in (
         select m.profil_id from public.membres m
          where m.conversation_id = new.conversation_id and m.profil_id <> new.auteur_id
            and (m.sourdine_jusqu is null or m.sourdine_jusqu <= now()));
  end if;

  -- Une notification pour chaque membre qui n'en a pas (toujours, si c'est urgent).
  insert into public.notifications (destinataire_id, categorie, niveau, titre, corps, lien, groupe)
  select m.profil_id, 'message', v_niveau, left(v_titre, 120),
         left(case when g.nom is not null and v_conv.type in ('prive','groupe') then 'Pour ' || g.nom || ' · ' else '' end || v_texte, 300),
         case when v_conv.type = 'boutique' then '/boutique/' || v_conv.boutique_id || '/messages?c=' || new.conversation_id
              when g.id is not null then '/boutique/' || g.id || '/messages?c=' || new.conversation_id
              else '/messages?c=' || new.conversation_id end,
         v_groupe
    from public.membres m
    join public.profils p on p.id = m.profil_id and p.actif
    -- La boutique de la gérante destinataire (la première, si elle en tient plusieurs).
    left join lateral (select b.id, b.nom from public.affectations a join public.boutiques b on b.id = a.boutique_id
                        where a.profil_id = m.profil_id and a.role = 'gerant' order by b.nom limit 1) g on true
   where m.conversation_id = new.conversation_id and m.profil_id <> new.auteur_id
     and (new.urgent or m.sourdine_jusqu is null or m.sourdine_jusqu <= now())
     and (new.urgent or not exists (select 1 from public.notifications n
                      where n.destinataire_id = m.profil_id and n.groupe = v_groupe
                        and n.lu_le is null and n.archive_le is null and n.niveau <> 'urgent'));

  -- Urgent : les Directrices hors de la conversation sont prévenues aussi (avec push).
  if new.urgent then
    insert into public.notifications (destinataire_id, categorie, niveau, titre, corps, lien, groupe)
    select p.id, 'message', 'urgent', left(v_titre, 120),
           left(case when v_conv.type = 'boutique' then v_conv.nom || ' · ' else '' end || v_texte, 300),
           case when v_conv.type = 'boutique' then '/boutique/' || v_conv.boutique_id || '/messages?c=' || new.conversation_id
                else '/messages?c=' || new.conversation_id end,
           'urgent:' || new.id
      from public.profils p
     where p.actif and p.role = 'super_admin' and p.id <> new.auteur_id
       and not exists (select 1 from public.membres m where m.conversation_id = new.conversation_id and m.profil_id = p.id);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 4. Liste des conversations : on y ajoute la boutique et le dernier message
-- ---------------------------------------------------------------------
drop function public.mes_conversations();
create function public.mes_conversations()
returns table (id uuid, type public.type_conversation, nom text, boutique_id uuid, dernier_message_le timestamptz,
               apercu text, non_lus bigint, urgents bigint, peut_ecrire boolean, en_sourdine boolean)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.type,
         coalesce(c.nom, (select p.nom_complet from public.membres m2 join public.profils p on p.id = m2.profil_id
                           where m2.conversation_id = c.id and m2.profil_id <> (select auth.uid()) limit 1)),
         c.boutique_id,
         c.dernier_message_le,
         (select case when ms.supprime_le is not null then 'Message supprimé'
                      when ms.type = 'texte' then left(ms.contenu, 120) else 'Pièce jointe' end
            from public.messages ms where ms.conversation_id = c.id order by ms.cree_le desc limit 1),
         (select count(*) from public.messages ms
           where ms.conversation_id = c.id and ms.auteur_id <> (select auth.uid())
             and ms.cree_le > coalesce(m.dernier_lu_le, '-infinity')),
         (select count(*) from public.messages ms
           where ms.conversation_id = c.id and ms.auteur_id <> (select auth.uid()) and ms.urgent
             and ms.cree_le > coalesce(m.dernier_lu_le, '-infinity')),
         m.peut_ecrire,
         coalesce(m.sourdine_jusqu > now(), false)
    from public.membres m join public.conversations c on c.id = m.conversation_id
   where m.profil_id = (select auth.uid())
   order by c.dernier_message_le desc nulls last
$$;

revoke execute on function public.mes_conversations() from public, anon;
grant execute on function public.mes_conversations() to authenticated;
revoke execute on function public.notifier_message(), public.conversations_attendues(uuid) from public, anon, authenticated;
