-- =====================================================================
-- 00050 Prix d'achat : saisi par la directrice et l'assistante seulement
-- =====================================================================
-- Le prix d'achat se renseigne à tout moment, même après la création du produit
-- ou sa réception. Seuls les comptes de direction du groupe (directrice et
-- assistante de direction) peuvent le saisir ou le changer. Quand quelqu'un
-- d'autre enregistre un produit ou une réception, le prix d'achat existant est
-- conservé tel quel (le coût saisi sur une réception reste noté sur la réception).
-- Le coût d'un pack reste calculé automatiquement à partir de ses composants.

create function public.proteger_prix_achat() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('maxi.restauration', true) = 'oui' or (select auth.uid()) is null
     or public.est_super_admin() or new.est_pack then
    return new;
  end if;
  if tg_op = 'INSERT' then new.prix_achat := null;
  else new.prix_achat := old.prix_achat; end if;
  return new;
end $$;
create trigger proteger_prix_achat before insert or update on public.produits
  for each row execute function public.proteger_prix_achat();

create function public.definir_prix_achat(p_produit uuid, p_prix int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then
    raise exception 'Seules la directrice et l’assistante renseignent le prix d’achat' using errcode = '42501';
  end if;
  if p_prix is not null and (p_prix < 0 or p_prix > 100000000) then
    raise exception 'Prix d’achat invalide' using errcode = '22023';
  end if;
  update public.produits set prix_achat = p_prix where id = p_produit and actif and not est_pack;
  if not found then raise exception 'Produit introuvable (le coût d’un pack se calcule tout seul)' using errcode = '22023'; end if;
end $$;

-- Qui peut saisir le prix d'achat (pour l'affichage des champs).
create function public.peut_saisir_prix_achat() returns boolean
language sql stable security definer set search_path = '' as $$ select public.est_super_admin() $$;

revoke execute on function public.proteger_prix_achat() from public, anon, authenticated;
revoke execute on function public.definir_prix_achat(uuid, int), public.peut_saisir_prix_achat() from public, anon;
grant execute on function public.definir_prix_achat(uuid, int), public.peut_saisir_prix_achat() to authenticated;
