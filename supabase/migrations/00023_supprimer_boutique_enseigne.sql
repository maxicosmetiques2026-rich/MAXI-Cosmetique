-- =====================================================================
-- 00023 : supprimer une boutique, un magasin ou une enseigne (Directrice seule)
-- =====================================================================
-- Une boutique a des ventes, du stock, des transferts : ils doivent rester dans
-- l'historique et la comptabilité. « Supprimer » la retire donc définitivement de
-- toutes les listes et de tous les menus, ferme la boutique et retire l'accès de
-- son équipe ; ses ventes et mouvements passés restent enregistrés.

alter table public.boutiques add column supprimee_le timestamptz;
alter table public.enseignes add column supprimee_le timestamptz;

-- Ce qui est supprimé n'apparaît plus nulle part.
drop policy boutiques_lecture on public.boutiques;
create policy boutiques_lecture on public.boutiques for select to authenticated
  using (public.est_actif() and supprimee_le is null);
drop policy enseignes_lecture on public.enseignes;
create policy enseignes_lecture on public.enseignes for select to authenticated
  using (public.est_actif() and supprimee_le is null);

create function public.supprimer_boutique(p_boutique uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice supprime une boutique ou un magasin' using errcode = '42501';
  end if;
  update public.boutiques set supprimee_le = now(), actif = false
   where id = p_boutique and supprimee_le is null;
  if not found then raise exception 'Boutique introuvable' using errcode = '22023'; end if;
  -- L'équipe n'y a plus accès (la synchronisation retire aussi les conversations).
  delete from public.affectations where boutique_id = p_boutique;
  -- Les demandes de transfert encore en attente vers ou depuis elle sont annulées.
  update public.transferts set statut = 'annule', traite_le = now(), traite_par = (select auth.uid())
   where statut = 'demande' and (source_id = p_boutique or destination_id = p_boutique);
end $$;

create function public.supprimer_enseigne(p_enseigne uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice supprime une enseigne' using errcode = '42501';
  end if;
  if exists (select 1 from public.boutiques where enseigne_id = p_enseigne and supprimee_le is null) then
    raise exception 'Cette enseigne a encore des boutiques : supprimez-les d''abord' using errcode = '22023';
  end if;
  update public.enseignes set supprimee_le = now(), actif = false where id = p_enseigne and supprimee_le is null;
  if not found then raise exception 'Enseigne introuvable' using errcode = '22023'; end if;
end $$;

-- Modifier une boutique ou une enseigne : désormais la Directrice seule.
create or replace function public.modifier_boutique(
  p_boutique uuid, p_nom text, p_adresse text, p_telephone text, p_actif boolean,
  p_ville text default null, p_horaires text default null, p_description text default null,
  p_couleur text default null, p_logo_url text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice modifie une boutique' using errcode = '42501';
  end if;
  update public.boutiques
     set nom = trim(p_nom), adresse = nullif(trim(p_adresse), ''), telephone = nullif(trim(p_telephone), ''),
         actif = p_actif, ville = nullif(trim(p_ville), ''), horaires = nullif(trim(p_horaires), ''),
         description = nullif(trim(p_description), ''), couleur = p_couleur, logo_url = nullif(trim(p_logo_url), '')
   where id = p_boutique and supprimee_le is null;
  if not found then raise exception 'Boutique introuvable' using errcode = '22023'; end if;
end $$;

revoke execute on function public.supprimer_boutique(uuid), public.supprimer_enseigne(uuid) from public, anon;
grant execute on function public.supprimer_boutique(uuid), public.supprimer_enseigne(uuid) to authenticated;
