-- =====================================================================
-- 00059 Fidélité au passage
-- =====================================================================
-- Le client gagne des points à chaque passage en boutique (chaque vente où il
-- est indiqué), et non plus par tranche de 1 000 F. Par défaut : 1 point par
-- passage, 1 point = 10 F. Dès que ses points valent au moins le seuil
-- (100 F par défaut, soit 10 passages), la caisse le signale et propose
-- d'appliquer la remise d'un clic.
-- Une vente annulée retire le point de son passage.

insert into public.parametres (cle, valeur) values
  ('fidelite_points_par_passage', '1'),
  ('fidelite_seuil_remise', '100')
on conflict (cle) do nothing;
-- Plus de points par tranche de 1 000 F : le passage les remplace.
update public.parametres set valeur = '0' where cle = 'fidelite_points_par_1000';

-- Un passage = une vente validée avec le client indiqué.
create function public.points_passage() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_pts int;
begin
  if current_setting('maxi.restauration', true) = 'oui' then return new; end if;
  if tg_op = 'INSERT' then
    if new.client_id is null or new.statut <> 'validee' then return new; end if;
    v_pts := public.regle_fidelite('fidelite_points_par_passage');
    if v_pts > 0 then
      insert into public.mouvements_points (client_id, points, vente_id, motif, auteur_id)
      values (new.client_id, v_pts, new.id, 'Passage en boutique', new.vendeur_id);
    end if;
  elsif new.statut = 'annulee' and old.statut = 'validee' and new.client_id is not null then
    -- Vente annulée : le point de ce passage est retiré (sans passer sous zéro).
    select least(coalesce(sum(points), 0), greatest(public.solde_points(new.client_id), 0)) into v_pts
      from public.mouvements_points where vente_id = new.id and motif = 'Passage en boutique';
    if v_pts > 0 then
      insert into public.mouvements_points (client_id, points, vente_id, motif, auteur_id)
      values (new.client_id, -v_pts, new.id, 'Passage annulé', (select auth.uid()));
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.points_passage() from public, anon, authenticated;
create trigger points_passage after insert or update of statut on public.ventes for each row execute function public.points_passage();
