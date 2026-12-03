-- Annuler une vente (les articles reviennent en stock) : réservé à la Directrice et à l'Assistante.
-- La gérante passe par « Retour ou échange ».
create or replace function public.annuler_vente(p_vente uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.ventes; v_pts int;
begin
  select * into v from public.ventes where id = p_vente for update;
  if v.id is null or not public.est_super_admin() then
    raise exception 'Seules la Directrice et l’Assistante annulent une vente' using errcode = '42501';
  end if;
  if v.statut = 'annulee' then raise exception 'Vente déjà annulée'; end if;
  if v.cloture_id is not null then raise exception 'La caisse est déjà clôturée pour cette vente'; end if;
  if coalesce(trim(p_motif), '') = '' then raise exception 'Motif obligatoire'; end if;
  if exists (select 1 from public.retours where vente_id = p_vente) then
    raise exception 'Des articles de cette vente ont déjà été retournés : enregistrez un retour pour le reste';
  end if;

  update public.ventes set statut = 'annulee', annulee_par = (select auth.uid()), motif_annulation = trim(p_motif)
   where id = p_vente;
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
  select v.boutique_id, lv.produit_id, 'annulation_vente', lv.quantite, v.id, trim(p_motif), (select auth.uid())
    from public.lignes_vente lv where lv.vente_id = v.id;

  if v.montant_credit > 0 then
    insert into public.mouvements_credit (client_id, boutique_id, nature, montant, vente_id, mode, auteur_id)
    values (v.client_id, v.boutique_id, 'annulation', v.montant_credit, v.id, 'retour', (select auth.uid()));
  end if;
  if v.montant_avoir > 0 and v.avoir_retour_id is not null then
    update public.retours set avoir_restant = avoir_restant + v.montant_avoir where id = v.avoir_retour_id;
  end if;
  if v.client_id is not null then
    select coalesce(sum(points), 0) into v_pts from public.mouvements_points where vente_id = v.id;
    if v_pts <> 0 then
      insert into public.mouvements_points (client_id, points, vente_id, motif, auteur_id)
      values (v.client_id, -v_pts, v.id, 'Vente annulée', (select auth.uid()));
    end if;
  end if;
end $$;
