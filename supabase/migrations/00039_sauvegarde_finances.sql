-- =====================================================================
-- 00039 Sauvegarde complète : finances, ressources humaines, transferts, droits
-- =====================================================================
-- La sauvegarde contient désormais aussi : comptes et mouvements de trésorerie,
-- factures, dépenses, budgets, employés, présences, congés, avances, bulletins,
-- routes et étapes des transferts, droits retirés aux comptes.
-- La restauration les remet sans doublon (une ligne déjà présente est gardée),
-- dans l'ordre des dépendances. Les lots restent reconstruits par le rejeu des
-- mouvements de stock ; une perte qui visait un lot disparu garde sa trace sans lot.
-- Les comptes de connexion, la messagerie, les notifications et le journal
-- n'en font pas partie : le journal reste sur le serveur.
-- =====================================================================

alter function public.contenu_sauvegarde() rename to contenu_sauvegarde_coeur;
revoke execute on function public.contenu_sauvegarde_coeur() from public, anon, authenticated;

create function public.contenu_sauvegarde() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.contenu_sauvegarde_coeur() || jsonb_build_object(
    'routes_transfert',      coalesce((select jsonb_agg(to_jsonb(t)) from public.routes_transfert t), '[]'),
    'etapes_transfert',      coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.etapes_transfert t), '[]'),
    'droits_retires',        coalesce((select jsonb_agg(to_jsonb(t)) from public.droits_retires t), '[]'),
    'comptes_tresorerie',    coalesce((select jsonb_agg(to_jsonb(t)) from public.comptes_tresorerie t), '[]'),
    'factures',              coalesce((select jsonb_agg(to_jsonb(t)) from public.factures t), '[]'),
    'depenses',              coalesce((select jsonb_agg(to_jsonb(t) order by t.numero) from public.depenses t), '[]'),
    'mouvements_tresorerie', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_tresorerie t), '[]'),
    'budgets',               coalesce((select jsonb_agg(to_jsonb(t)) from public.budgets t), '[]'),
    'employes',              coalesce((select jsonb_agg(to_jsonb(t)) from public.employes t), '[]'),
    'presences',             coalesce((select jsonb_agg(to_jsonb(t)) from public.presences t), '[]'),
    'conges',                coalesce((select jsonb_agg(to_jsonb(t)) from public.conges t), '[]'),
    'bulletins',             coalesce((select jsonb_agg(to_jsonb(t) - 'net') from public.bulletins t), '[]'),
    'avances',               coalesce((select jsonb_agg(to_jsonb(t)) from public.avances t), '[]'))
$$;
revoke execute on function public.contenu_sauvegarde() from public, anon, authenticated;

create or replace function public.restaurer_sauvegarde(p_doc jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b jsonb; n int; t jsonb;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut restaurer la base.' using errcode = '42501';
  end if;
  if p_doc ? 'empreinte' and md5((p_doc->'tables')::text) is distinct from p_doc->>'empreinte' then
    raise exception 'Sauvegarde altérée : son empreinte ne correspond pas à son contenu.' using errcode = '22023';
  end if;
  perform set_config('maxi.restauration', 'oui', true);
  b := public.restaurer_sauvegarde_brut(p_doc);
  t := coalesce(p_doc->'tables', '{}');

  -- Pertes : un lot reconstruit porte un nouvel identifiant ; la perte garde sa trace sans lot.
  insert into public.pertes overriding system value
    select (jsonb_populate_record(null::public.pertes, e || jsonb_build_object('lot_id',
              case when exists (select 1 from public.lots l where l.id = (e->>'lot_id')::uuid) then e->'lot_id' else 'null'::jsonb end))).*
      from jsonb_array_elements(coalesce(t->'pertes', '[]')) e
    on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('pertes', n);
  perform setval(pg_get_serial_sequence('public.pertes', 'numero'), greatest((select max(numero) from public.pertes), 1));

  -- Transferts : routes autorisées et historique des étapes.
  insert into public.routes_transfert select * from jsonb_populate_recordset(null::public.routes_transfert, coalesce(t->'routes_transfert', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('routes_transfert', n);
  insert into public.etapes_transfert overriding system value
    select s.* from jsonb_populate_recordset(null::public.etapes_transfert, coalesce(t->'etapes_transfert', '[]')) s
     where exists (select 1 from public.transferts x where x.id = s.transfert_id) order by s.id on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('etapes_transfert', n);
  perform setval(pg_get_serial_sequence('public.etapes_transfert', 'id'), greatest((select max(id) from public.etapes_transfert), 1));

  -- Droits retirés : seulement pour les comptes qui existent encore.
  insert into public.droits_retires (profil_id, droit, retire_par, retire_le, boutique_id)
    select s.profil_id, s.droit, s.retire_par, s.retire_le, s.boutique_id
      from jsonb_populate_recordset(null::public.droits_retires, coalesce(t->'droits_retires', '[]')) s
     where exists (select 1 from public.profils p where p.id = s.profil_id and p.role <> 'super_admin')
       and (s.boutique_id is null or exists (select 1 from public.boutiques x where x.id = s.boutique_id))
    on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('droits_retires', n);

  -- Finances, dans l'ordre des dépendances.
  insert into public.comptes_tresorerie select * from jsonb_populate_recordset(null::public.comptes_tresorerie, coalesce(t->'comptes_tresorerie', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('comptes_tresorerie', n);
  insert into public.factures select * from jsonb_populate_recordset(null::public.factures, coalesce(t->'factures', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('factures', n);
  insert into public.depenses overriding system value
    select * from jsonb_populate_recordset(null::public.depenses, coalesce(t->'depenses', '[]')) s order by s.numero on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('depenses', n);
  perform setval(pg_get_serial_sequence('public.depenses', 'numero'), greatest((select max(numero) from public.depenses), 1));
  insert into public.mouvements_tresorerie overriding system value
    select * from jsonb_populate_recordset(null::public.mouvements_tresorerie, coalesce(t->'mouvements_tresorerie', '[]')) s order by s.id on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('mouvements_tresorerie', n);
  perform setval(pg_get_serial_sequence('public.mouvements_tresorerie', 'id'), greatest((select max(id) from public.mouvements_tresorerie), 1));
  insert into public.budgets select * from jsonb_populate_recordset(null::public.budgets, coalesce(t->'budgets', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('budgets', n);

  -- Ressources humaines : le lien vers un compte disparu est retiré.
  insert into public.employes
    select (jsonb_populate_record(null::public.employes, e || jsonb_build_object('profil_id',
              case when exists (select 1 from public.profils p where p.id = (e->>'profil_id')::uuid) then e->'profil_id' else 'null'::jsonb end))).*
      from jsonb_array_elements(coalesce(t->'employes', '[]')) e
    on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('employes', n);
  insert into public.presences select * from jsonb_populate_recordset(null::public.presences, coalesce(t->'presences', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('presences', n);
  insert into public.conges select * from jsonb_populate_recordset(null::public.conges, coalesce(t->'conges', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('conges', n);
  insert into public.bulletins (id, employe_id, mois, salaire_base, primes, retenues, avances, jours_absence, note, statut, compte_id, paye_le, paye_par, cree_le)
    select s.id, s.employe_id, s.mois, s.salaire_base, s.primes, s.retenues, s.avances, s.jours_absence, s.note, s.statut, s.compte_id, s.paye_le, s.paye_par, s.cree_le
      from jsonb_populate_recordset(null::public.bulletins, coalesce(t->'bulletins', '[]')) s on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('bulletins', n);
  insert into public.avances select * from jsonb_populate_recordset(null::public.avances, coalesce(t->'avances', '[]')) on conflict do nothing;
  get diagnostics n = row_count; b := b || jsonb_build_object('avances', n);

  perform set_config('maxi.restauration', '', true);
  return b;
end $$;
revoke execute on function public.restaurer_sauvegarde(jsonb) from public, anon;
grant execute on function public.restaurer_sauvegarde(jsonb) to authenticated;
