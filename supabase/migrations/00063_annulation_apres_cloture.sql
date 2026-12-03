-- La direction (Directrice, Assistante) annule une vente même après la clôture de la caisse,
-- et même si une partie a déjà été retournée : seuls les articles non encore retournés
-- reviennent en stock (le retour a déjà remis les siens). La clôture garde ses chiffres.
create or replace function public.annuler_vente(p_vente uuid, p_motif text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.ventes; v_pts int;
begin
  select * into v from public.ventes where id = p_vente for update;
  if v.id is null or not public.est_super_admin() then
    raise exception 'Seules la Directrice et l’Assistante annulent une vente' using errcode = '42501';
  end if;
  if v.statut = 'annulee' then raise exception 'Vente déjà annulée'; end if;
  if coalesce(trim(p_motif), '') = '' then raise exception 'Motif obligatoire'; end if;

  update public.ventes set statut = 'annulee', annulee_par = (select auth.uid()), motif_annulation = trim(p_motif)
   where id = p_vente;
  -- Retour en stock : la quantité vendue moins ce qui a déjà été retourné.
  insert into public.mouvements_stock (boutique_id, produit_id, type, quantite, reference, motif, auteur_id)
  select v.boutique_id, lv.produit_id, 'annulation_vente', lv.quantite - coalesce(r.deja, 0), v.id, trim(p_motif), (select auth.uid())
    from public.lignes_vente lv
    left join (select lr.produit_id, sum(lr.quantite) as deja from public.lignes_retour lr join public.retours rt on rt.id = lr.retour_id
                where rt.vente_id = v.id group by lr.produit_id) r on r.produit_id = lv.produit_id
   where lv.vente_id = v.id and lv.quantite - coalesce(r.deja, 0) > 0;

  if v.montant_credit > 0 then
    insert into public.mouvements_credit (client_id, boutique_id, nature, montant, vente_id, mode, auteur_id)
    select v.client_id, v.boutique_id, 'annulation', greatest(v.montant_credit - coalesce((select sum(montant) from public.mouvements_credit
             where vente_id = v.id and nature = 'annulation'), 0), 0), v.id, 'retour', (select auth.uid())
     where v.montant_credit - coalesce((select sum(montant) from public.mouvements_credit where vente_id = v.id and nature = 'annulation'), 0) > 0;
  end if;
  if v.montant_avoir > 0 and v.avoir_retour_id is not null then
    update public.retours set avoir_restant = avoir_restant + v.montant_avoir where id = v.avoir_retour_id;
  end if;
  if v.client_id is not null then
    select coalesce(sum(points), 0) into v_pts from public.mouvements_points where vente_id = v.id;
    if v_pts > 0 then
      insert into public.mouvements_points (client_id, points, vente_id, motif, auteur_id)
      values (v.client_id, -v_pts, v.id, 'Vente annulée', (select auth.uid()));
    end if;
  end if;
end $$;
