-- Effacer définitivement une vente DÉJÀ ANNULÉE (vente test, erreur de saisie) : elle quitte
-- la liste. Réservé à la Directrice et à l'Assistante. Le stock ne bouge pas : la vente et son
-- annulation (et un éventuel retour) se compensaient déjà ; on refuse si ce n'est pas le cas.
create or replace function public.effacer_vente_annulee(p_vente uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.ventes; v_mvts bigint[]; v_retours uuid[];
begin
  if not public.est_super_admin() then
    raise exception 'Seules la Directrice et l’Assistante effacent une vente' using errcode = '42501';
  end if;
  select * into v from public.ventes where id = p_vente for update;
  if v.id is null then raise exception 'Vente introuvable' using errcode = 'P0002'; end if;
  if v.statut <> 'annulee' then raise exception 'Annulez d’abord la vente : seule une vente annulée peut être effacée' using errcode = '22023'; end if;
  select coalesce(array_agg(id), '{}') into v_retours from public.retours where vente_id = v.id;
  if exists (select 1 from public.ventes x where x.avoir_retour_id = any(v_retours)) then
    raise exception 'L’avoir de cette vente a servi à payer une autre vente : elle ne peut pas être effacée' using errcode = '22023';
  end if;
  -- Le stock doit déjà être revenu à l'équilibre pour chaque produit.
  if exists (select 1 from public.mouvements_stock where reference = v.id group by produit_id having sum(quantite) <> 0) then
    raise exception 'Le stock de cette vente n’est pas revenu à l’équilibre : effacement refusé' using errcode = '22023';
  end if;

  perform set_config('maxi.reinitialisation', 'oui', true);
  perform set_config('maxi.restauration', 'oui', true);
  select coalesce(array_agg(id), '{}') into v_mvts from public.mouvements_stock where reference = v.id;
  delete from public.mouvements_lot where mouvement_id = any(v_mvts);
  delete from public.mouvements_stock where id = any(v_mvts);
  delete from public.lignes_retour where retour_id = any(v_retours);
  delete from public.retours where id = any(v_retours);
  delete from public.mouvements_points where vente_id = v.id;
  delete from public.mouvements_credit where vente_id = v.id;
  delete from public.lignes_vente where vente_id = v.id;
  delete from public.ventes where id = v.id;
  perform set_config('maxi.reinitialisation', '', true);
  perform set_config('maxi.restauration', '', true);

  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values ((select auth.uid()), 'EFFACEMENT', 'ventes', v.id::text,
          jsonb_build_object('boutique', v.boutique_id, 'numero', v.numero, 'total', v.total, 'motif_annulation', v.motif_annulation), null);
end $$;
revoke execute on function public.effacer_vente_annulee(uuid) from public, anon;
grant execute on function public.effacer_vente_annulee(uuid) to authenticated;
