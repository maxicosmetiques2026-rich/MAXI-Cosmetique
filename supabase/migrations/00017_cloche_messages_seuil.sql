-- =====================================================================
-- 00017 : messages dans la cloche, seuil critique réglable par la direction
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Messages : une notification dans la cloche
-- ---------------------------------------------------------------------
-- Un message reçu laisse une trace dans la cloche de chaque membre (sauf l'auteur,
-- et sauf ceux qui ont mis la conversation en sourdine). Une seule notification
-- non lue par conversation : les messages suivants la mettent à jour au lieu
-- d'en empiler une par message.
-- Le téléphone, lui, est déjà prévenu par push_message : la notification
-- « conversation » ne repart donc pas en push (voir push_notification).
create function public.notifier_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_auteur text; v_conv public.conversations; v_titre text; v_corps text; v_groupe text;
begin
  if new.supprime_le is not null then return new; end if;
  select nom_complet into v_auteur from public.profils where id = new.auteur_id;
  select * into v_conv from public.conversations where id = new.conversation_id;
  v_groupe := 'conv:' || new.conversation_id;
  v_titre := case when v_conv.type = 'prive' or v_conv.nom is null then 'Message de ' || coalesce(v_auteur, 'un collègue')
                  else v_conv.nom end;
  v_corps := case when v_conv.type = 'prive' or v_conv.nom is null then '' else coalesce(v_auteur, '') || ' : ' end
          || case when new.type = 'texte' then left(new.contenu, 200) else 'a envoyé une pièce jointe' end;

  -- Les membres déjà prévenus (notification non lue) : on rafraîchit la leur.
  update public.notifications n
     set titre = left(v_titre, 120), corps = left(v_corps, 300), cree_le = now()
   where n.groupe = v_groupe and n.lu_le is null and n.archive_le is null
     and n.destinataire_id in (
       select m.profil_id from public.membres m
        where m.conversation_id = new.conversation_id and m.profil_id <> new.auteur_id
          and (m.sourdine_jusqu is null or m.sourdine_jusqu <= now()));

  -- Les autres : une nouvelle notification.
  insert into public.notifications (destinataire_id, categorie, niveau, titre, corps, lien, groupe)
  select m.profil_id, 'message', 'information', left(v_titre, 120), left(v_corps, 300),
         '/messages/' || new.conversation_id, v_groupe
    from public.membres m
    join public.profils p on p.id = m.profil_id and p.actif
   where m.conversation_id = new.conversation_id and m.profil_id <> new.auteur_id
     and (m.sourdine_jusqu is null or m.sourdine_jusqu <= now())
     and not exists (select 1 from public.notifications n
                      where n.destinataire_id = m.profil_id and n.groupe = v_groupe
                        and n.lu_le is null and n.archive_le is null);
  return new;
end $$;
create trigger message_cloche after insert on public.messages
  for each row execute function public.notifier_message();

-- Pas de double push : les notifications de conversation sont déjà parties par push_message.
create or replace function public.push_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.groupe like 'conv:%' then return new; end if;
  perform public.declencher_push('notifications', new.id::text);
  return new;
end $$;

-- Ouvrir la conversation (marquer_lu) éteint aussi sa notification dans la cloche.
create or replace function public.eteindre_notification_conversation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.dernier_lu_le is distinct from old.dernier_lu_le then
    update public.notifications set lu_le = now()
     where destinataire_id = new.profil_id and groupe = 'conv:' || new.conversation_id and lu_le is null;
  end if;
  return new;
end $$;
create trigger membre_lu_cloche after update of dernier_lu_le on public.membres
  for each row execute function public.eteindre_notification_conversation();

-- ---------------------------------------------------------------------
-- 2. Seuil critique par défaut, réglé dans Paramètres
-- ---------------------------------------------------------------------
-- Un produit dont la boutique n'a pas fixé de seuil (seuil_alerte = 0) prend ce
-- seuil par défaut. 0 : pas de seuil par défaut (seule la rupture alerte).
insert into public.parametres (cle, valeur) values ('seuil_critique_defaut', '5')
on conflict (cle) do nothing;

create function public.seuil_effectif(p_seuil int) returns int
language sql stable security definer set search_path = '' as $$
  select case when p_seuil > 0 then p_seuil
              else coalesce((select (valeur #>> '{}')::int from public.parametres where cle = 'seuil_critique_defaut'), 0) end
$$;

create or replace function public.alerter_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_produit text; v_boutique text; v_rupture boolean; v_seuil int;
begin
  v_seuil := public.seuil_effectif(new.seuil_alerte);
  v_rupture := old.quantite > 0 and new.quantite <= 0;
  if not v_rupture and not (v_seuil > 0 and old.quantite > v_seuil and new.quantite <= v_seuil) then
    return new;
  end if;
  select nom || coalesce(' ' || variante, '') into v_produit from public.produits where id = new.produit_id;
  select nom into v_boutique from public.boutiques where id = new.boutique_id;
  perform public.notifier(public.responsables_boutique(new.boutique_id), 'stock', 'important',
    case when v_rupture then 'Rupture de stock' else 'Stock bas' end,
    v_produit || ' : ' || greatest(new.quantite, 0) || ' restant(s) à ' || v_boutique,
    '/stock/' || new.produit_id, 'stock:' || new.boutique_id || ':' || new.produit_id);
  return new;
end $$;

-- Produits sous leur seuil critique, lus avec les droits de l'appelant (RLS) :
-- chacun ne voit que les stocks qu'il a le droit de voir.
create function public.stocks_critiques()
returns table (boutique_id uuid, boutique text, produit_id uuid, produit text, quantite int, seuil int)
language sql stable security invoker set search_path = '' as $$
  select s.boutique_id, b.nom, s.produit_id, p.nom || coalesce(' ' || p.variante, ''), s.quantite, public.seuil_effectif(s.seuil_alerte)
    from public.stocks s
    join public.produits p on p.id = s.produit_id
    join public.boutiques b on b.id = s.boutique_id
   where s.quantite <= public.seuil_effectif(s.seuil_alerte)
     and (public.seuil_effectif(s.seuil_alerte) > 0 or s.quantite <= 0)
   order by s.quantite, p.nom
   limit 200
$$;

-- Validation du nouveau réglage.
create or replace function public.modifier_parametre(p_cle text, p_valeur jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_nb int;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la direction modifie les réglages du groupe' using errcode = '42501';
  end if;
  if not exists (select 1 from public.parametres where cle = p_cle) then
    raise exception 'Réglage inconnu : %', p_cle using errcode = '22023';
  end if;
  if p_cle like 'remise_max_pct_%' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'La remise doit être un nombre' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 100 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'La remise est un pourcentage entier entre 0 et 100' using errcode = '22023';
    end if;
  elsif p_cle like 'remise_active_%' then
    if jsonb_typeof(p_valeur) <> 'boolean' then
      raise exception 'Valeur attendue : activée ou désactivée' using errcode = '22023';
    end if;
  elsif p_cle = 'seuil_critique_defaut' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Le seuil doit être un nombre' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 100000 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'Le seuil est un nombre entier d''unités, de 0 à 100 000' using errcode = '22023';
    end if;
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
end $$;

-- Droits : déclencheurs et outil interne fermés, lecture des stocks critiques ouverte aux connectés.
revoke execute on function public.notifier_message(), public.eteindre_notification_conversation(),
  public.push_notification(), public.alerter_stock()
  from public, anon, authenticated;
-- seuil_effectif ne renvoie qu'un nombre : stocks_critiques (droits de l'appelant) en a besoin.
revoke execute on function public.stocks_critiques(), public.seuil_effectif(int) from public, anon;
grant execute on function public.stocks_critiques(), public.seuil_effectif(int) to authenticated;
