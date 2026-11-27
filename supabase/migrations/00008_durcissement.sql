-- =====================================================================
-- 00008 Durcissement de la sécurité
-- =====================================================================
-- 1. Les fonctions internes ne sont plus appelables depuis l'API.
-- 2. Les futures fonctions ne sont plus exposées par défaut.
-- 3. Désactiver un compte coupe ses sessions et ses notifications.
-- 4. Déconnexion à distance de tous les appareils d'un employé.
-- 5. Anti-envoi massif dans la messagerie.
-- 6. Abonnements push plafonnés par personne.
-- 7. Les transferts entrent dans le journal d'audit.

-- ---------------------------------------------------------------------
-- 1. Fonctions internes : déclencheurs et outils de synchronisation.
-- Un déclencheur s'exécute sans que l'utilisateur ait le droit EXECUTE :
-- retirer ce droit ne change rien à leur fonctionnement, mais les retire
-- de l'API (/rest/v1/rpc/...).
-- ---------------------------------------------------------------------
revoke execute on function
  public.journaliser(),
  public.message_touche_conversation(),
  public.profil_synchronise(),
  public.structure_synchronise(),
  public.conversation_pour_structure(),
  public.profil_enseigne_depuis_boutique(),
  public.categorie_deux_niveaux(),
  public.appliquer_mouvement(),
  public.interdire_modification(),
  public.synchroniser_membre(uuid),
  public.conversations_attendues(uuid),
  public.generer_code_interne()
from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Par défaut, une nouvelle fonction n'est plus exécutable par tous :
-- chaque migration accorde explicitement ce qui doit l'être.
-- ---------------------------------------------------------------------
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3 et 4. Couper les sessions d'un compte.
-- auth.sessions n'existe que sur Supabase : appel dynamique, sans effet ailleurs.
-- Les jetons déjà émis expirent d'eux-mêmes (1 h au plus), et la RLS refuse
-- déjà tout à un compte inactif : la coupure est immédiate côté données.
-- ---------------------------------------------------------------------
create function public.revoquer_sessions(p_profil uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.abonnements_push where profil_id = p_profil;
  if to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where user_id = $1' using p_profil;
  end if;
end $$;
revoke execute on function public.revoquer_sessions(uuid) from public, anon, authenticated;

create function public.compte_desactive() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.actif and not new.actif then
    perform public.revoquer_sessions(new.id);
  end if;
  return new;
end $$;
revoke execute on function public.compte_desactive() from public, anon, authenticated;
create trigger profil_desactive after update of actif on public.profils
  for each row execute function public.compte_desactive();

-- Déconnecter tous les appareils : soi-même (téléphone perdu), ou quelqu'un
-- qu'on a le droit de gérer.
create function public.deconnecter_appareils(p_profil uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare cible public.profils;
begin
  if p_profil <> (select auth.uid()) then
    select * into cible from public.profils where id = p_profil;
    if cible.id is null or not public.peut_attribuer(cible.role, cible.enseigne_id, cible.boutique_id) then
      raise exception 'Action non autorisée' using errcode = '42501';
    end if;
  elsif not public.est_actif() then
    raise exception 'Compte inactif' using errcode = '42501';
  end if;
  perform public.revoquer_sessions(p_profil);
end $$;
grant execute on function public.deconnecter_appareils(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Messagerie : 30 messages par minute et par personne au plus.
-- ---------------------------------------------------------------------
create index on public.messages (auteur_id, cree_le desc);

create function public.limiter_messages() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.messages
       where auteur_id = new.auteur_id and cree_le > now() - interval '1 minute') >= 30 then
    raise exception 'Trop de messages envoyés : patientez une minute' using errcode = '54000';
  end if;
  return new;
end $$;
revoke execute on function public.limiter_messages() from public, anon, authenticated;
create trigger messages_limite before insert on public.messages
  for each row execute function public.limiter_messages();

-- ---------------------------------------------------------------------
-- 6. Abonnements push : adresse vérifiée, 10 appareils par personne au plus
-- (les plus anciens sont retirés).
-- ---------------------------------------------------------------------
create or replace function public.enregistrer_abonnement_push(p_endpoint text, p_p256dh text, p_auth text, p_appareil text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := (select auth.uid());
begin
  if not public.est_actif() then raise exception 'Compte inactif' using errcode = '42501'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(length(p_p256dh), 0) not between 40 and 200
     or coalesce(length(p_auth), 0) not between 10 and 100 then
    raise exception 'Abonnement invalide';
  end if;
  -- Un téléphone partagé change de main : l'abonnement passe au nouvel utilisateur.
  delete from public.abonnements_push where endpoint = p_endpoint;
  insert into public.abonnements_push (profil_id, endpoint, p256dh, auth, appareil)
  values (v_moi, p_endpoint, p_p256dh, p_auth, left(p_appareil, 120));
  delete from public.abonnements_push
   where profil_id = v_moi
     and id not in (select id from public.abonnements_push where profil_id = v_moi order by cree_le desc limit 10);
end $$;
revoke execute on function public.enregistrer_abonnement_push(text, text, text, text) from public, anon;
grant execute on function public.enregistrer_abonnement_push(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Audit des transferts (création et changements de statut).
-- ---------------------------------------------------------------------
create trigger audit after insert or update on public.transferts
  for each row execute function public.journaliser();
