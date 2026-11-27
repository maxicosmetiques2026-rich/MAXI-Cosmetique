-- =====================================================================
-- 00031 Robustesse : droits par compte, déconnexion automatique,
--                    sauvegarde (empreinte, automatique), alerte de péremption
-- =====================================================================
-- 1. Droits : la Directrice peut retirer à un compte précis un droit que son
--    rôle lui donne (remises, annulations, retours, prix, entrées de stock,
--    inventaires, clôture de caisse, dépenses, rapports, bénéfices, exports,
--    consultation du stock, ajout de produits). Le refus est vérifié en base
--    par des déclencheurs : aucun chemin ne le contourne.
-- 2. Déconnexion automatique après une durée d'inactivité réglable.
-- 3. Sauvegarde : une empreinte (MD5 du contenu) accompagne chaque export et
--    est vérifiée avant toute restauration ; une sauvegarde automatique
--    quotidienne garde les 7 dernières copies.
-- 4. Alerte quotidienne des lots bientôt périmés ou périmés.

-- ---------------------------------------------------------------------
-- 1. Droits retirés à un compte
-- ---------------------------------------------------------------------
create table public.droits_retires (
  profil_id   uuid not null references public.profils(id),
  droit       text not null check (droit in ('ajout_produits', 'modification_prix', 'entrees_stock', 'remises', 'annulations', 'retours',
                                              'inventaires', 'benefices', 'depenses', 'cloture_caisse', 'rapports', 'exports', 'consultation_stock')),
  retire_par  uuid references public.profils(id),
  retire_le   timestamptz not null default now(),
  primary key (profil_id, droit)
);
alter table public.droits_retires enable row level security;
create policy droits_lecture on public.droits_retires for select to authenticated
  using (profil_id = (select auth.uid()) or public.est_super_admin());
grant select on public.droits_retires to authenticated;
create trigger audit after insert or update or delete on public.droits_retires for each row execute function public.journaliser();

create function public.a_le_droit(p_droit text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is null
      or not exists (select 1 from public.droits_retires where profil_id = (select auth.uid()) and droit = p_droit)
$$;

create function public.definir_droit(p_profil uuid, p_droit text, p_autorise boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then raise exception 'Seule la Directrice règle les droits des comptes' using errcode = '42501'; end if;
  if exists (select 1 from public.profils where id = p_profil and role = 'super_admin') then
    raise exception 'Les droits d''une Directrice ne se retirent pas';
  end if;
  if p_autorise then
    delete from public.droits_retires where profil_id = p_profil and droit = p_droit;
  else
    insert into public.droits_retires (profil_id, droit, retire_par) values (p_profil, p_droit, (select auth.uid()))
    on conflict (profil_id, droit) do nothing;
  end if;
end $$;

-- Un seul déclencheur pour toutes les tables concernées.
create function public.verifier_droits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_droit text;
begin
  if tg_table_name = 'ventes' then
    if tg_op = 'INSERT' and new.remise - coalesce(new.remise_fidelite, 0) > 0 then v_droit := 'remises';
    elsif tg_op = 'UPDATE' and old.statut = 'validee' and new.statut = 'annulee' then v_droit := 'annulations'; end if;
  elsif tg_table_name = 'retours' then v_droit := 'retours';
  elsif tg_table_name = 'receptions' then v_droit := 'entrees_stock';
  elsif tg_table_name = 'inventaires' then
    if tg_op = 'INSERT' or (old.statut = 'en_cours' and new.statut = 'valide') then v_droit := 'inventaires'; end if;
  elsif tg_table_name = 'clotures_caisse' then
    if tg_op = 'INSERT' then v_droit := 'cloture_caisse'; end if;
  elsif tg_table_name = 'produits' then
    if tg_op = 'INSERT' then v_droit := 'ajout_produits';
    elsif new.prix_vente is distinct from old.prix_vente then v_droit := 'modification_prix'; end if;
  elsif tg_table_name = 'produits_boutique' then
    if tg_op = 'INSERT' and (new.prix_vente is not null or new.prix_promo is not null) then v_droit := 'modification_prix';
    elsif tg_op = 'UPDATE' and (new.prix_vente is distinct from old.prix_vente or new.prix_promo is distinct from old.prix_promo) then v_droit := 'modification_prix'; end if;
  elsif tg_table_name = 'depenses' then
    if tg_op = 'INSERT' then v_droit := 'depenses'; end if;
  end if;
  if v_droit is not null and not public.a_le_droit(v_droit) then
    raise exception 'Ce droit vous a été retiré (%) : voyez la Directrice', replace(v_droit, '_', ' ') using errcode = '42501';
  end if;
  return new;
end $$;
create trigger droits before insert or update on public.ventes for each row execute function public.verifier_droits();
create trigger droits before insert on public.retours for each row execute function public.verifier_droits();
create trigger droits before insert on public.receptions for each row execute function public.verifier_droits();
create trigger droits before insert or update on public.inventaires for each row execute function public.verifier_droits();
create trigger droits before insert on public.clotures_caisse for each row execute function public.verifier_droits();
create trigger droits before insert or update on public.produits for each row execute function public.verifier_droits();
create trigger droits before insert or update on public.produits_boutique for each row execute function public.verifier_droits();
create trigger droits before insert on public.depenses for each row execute function public.verifier_droits();

-- Dépenses : un compte privé de ce droit ne les lit plus (règle restrictive, s'ajoute aux autres).
create policy depenses_droit on public.depenses as restrictive for select to authenticated using (public.a_le_droit('depenses'));
-- Historique détaillé du stock et lots : masqués à un compte privé de la consultation du stock.
create policy mouvements_droit on public.mouvements_stock as restrictive for select to authenticated using (public.a_le_droit('consultation_stock'));
create policy lots_droit on public.lots as restrictive for select to authenticated using (public.a_le_droit('consultation_stock'));

-- Rapports et tableau de bord : droit « rapports », et marges masquées sans le droit « bénéfices ».
alter function public.rapport(text, uuid, timestamptz, timestamptz) rename to rapport_brut;
revoke execute on function public.rapport_brut(text, uuid, timestamptz, timestamptz) from authenticated;
create function public.rapport(p_type text, p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not public.a_le_droit('rapports') then raise exception 'Le droit de consulter les rapports vous a été retiré' using errcode = '42501'; end if;
  if p_type = 'benefices' and not public.a_le_droit('benefices') then
    raise exception 'Le droit de consulter les bénéfices vous a été retiré' using errcode = '42501';
  end if;
  r := public.rapport_brut(p_type, p_boutique, p_debut, p_fin);
  if not public.a_le_droit('benefices') then
    select coalesce(jsonb_agg(e - array['marge', 'marge_pct', 'cout_achat', 'benefice_estime']), '[]') into r from jsonb_array_elements(r) e;
  end if;
  return r;
end $$;

alter function public.tableau_bord(uuid, timestamptz, timestamptz) rename to tableau_bord_brut;
revoke execute on function public.tableau_bord_brut(uuid, timestamptz, timestamptz) from authenticated;
create function public.tableau_bord(p_boutique uuid, p_debut timestamptz, p_fin timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  r := public.tableau_bord_brut(p_boutique, p_debut, p_fin);
  if (r->>'finances')::boolean and not public.a_le_droit('benefices') then
    r := r #- '{periode,benefice}' #- '{precedente,benefice}';
    r := jsonb_set(r, '{top}', coalesce((select jsonb_agg(e - 'marge') from jsonb_array_elements(r->'top') e), '[]'));
    r := r || jsonb_build_object('sans_benefices', true);
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- 2. Déconnexion automatique
-- ---------------------------------------------------------------------
insert into public.parametres (cle, valeur) values ('deconnexion_inactivite_min', '30') on conflict (cle) do nothing;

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
  elsif p_cle like 'fidelite_%' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 10000 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'Un nombre entier de 0 à 10 000' using errcode = '22023';
    end if;
  elsif p_cle = 'deconnexion_inactivite_min' then
    if jsonb_typeof(p_valeur) <> 'number' then
      raise exception 'Valeur attendue : un nombre de minutes' using errcode = '22023';
    end if;
    v_nb := (p_valeur #>> '{}')::numeric;
    if v_nb < 0 or v_nb > 1440 or (p_valeur #>> '{}')::numeric <> v_nb then
      raise exception 'De 0 (jamais) à 1 440 minutes' using errcode = '22023';
    end if;
  end if;
  update public.parametres set valeur = p_valeur, maj_le = now() where cle = p_cle;
end $$;

-- ---------------------------------------------------------------------
-- 3. Sauvegarde : contenu, empreinte, automatique
-- ---------------------------------------------------------------------
create function public.contenu_sauvegarde() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'enseignes',          coalesce((select jsonb_agg(to_jsonb(t)) from public.enseignes t), '[]'),
    'boutiques',          coalesce((select jsonb_agg(to_jsonb(t)) from public.boutiques t), '[]'),
    'parametres',         coalesce((select jsonb_agg(to_jsonb(t)) from public.parametres t), '[]'),
    'fournisseurs',       coalesce((select jsonb_agg(to_jsonb(t)) from public.fournisseurs t), '[]'),
    'categories',         coalesce((select jsonb_agg(to_jsonb(t) order by t.parent_id nulls first) from public.categories t), '[]'),
    'produits',           coalesce((select jsonb_agg(to_jsonb(t)) from public.produits t), '[]'),
    'produits_boutique',  coalesce((select jsonb_agg(to_jsonb(t)) from public.produits_boutique t), '[]'),
    'affectations',       coalesce((select jsonb_agg(to_jsonb(t)) from public.affectations t), '[]'),
    'clients',            coalesce((select jsonb_agg(to_jsonb(t)) from public.clients t), '[]'),
    'retours',            coalesce((select jsonb_agg(to_jsonb(t)) from public.retours t), '[]'),
    'lignes_retour',      coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_retour t), '[]'),
    'mouvements_credit',  coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_credit t), '[]'),
    'mouvements_points',  coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_points t), '[]'),
    'stocks',             coalesce((select jsonb_agg(to_jsonb(t)) from public.stocks t), '[]'),
    'ventes',             coalesce((select jsonb_agg(to_jsonb(t)) from public.ventes t), '[]'),
    'lignes_vente',       coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_vente t), '[]'),
    'clotures_caisse',    coalesce((select jsonb_agg(to_jsonb(t)) from public.clotures_caisse t), '[]'),
    'sessions_caisse',    coalesce((select jsonb_agg(to_jsonb(t)) from public.sessions_caisse t), '[]'),
    'mouvements_caisse',  coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_caisse t), '[]'),
    'transferts',         coalesce((select jsonb_agg(to_jsonb(t)) from public.transferts t), '[]'),
    'lignes_transfert',   coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_transfert t), '[]'),
    'receptions',         coalesce((select jsonb_agg(to_jsonb(t)) from public.receptions t), '[]'),
    'inventaires',        coalesce((select jsonb_agg(to_jsonb(t)) from public.inventaires t), '[]'),
    'lignes_inventaire',  coalesce((select jsonb_agg(to_jsonb(t)) from public.lignes_inventaire t), '[]'),
    'mouvements_stock',   coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.mouvements_stock t), '[]'))
$$;

create or replace function public.exporter_sauvegarde() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t jsonb;
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut exporter la base.' using errcode = '42501';
  end if;
  t := public.contenu_sauvegarde();
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values (auth.uid(), 'EXPORT', 'sauvegarde', null, null, jsonb_build_object('empreinte', md5(t::text), 'taille', length(t::text)));
  return jsonb_build_object('format', 'maxi-sauvegarde', 'version', 2, 'cree_le', now(), 'empreinte', md5(t::text), 'tables', t);
end $$;

-- La restauration vérifie l'empreinte : un fichier modifié ou abîmé est refusé.
alter function public.restaurer_sauvegarde(jsonb) rename to restaurer_sauvegarde_brut;
revoke execute on function public.restaurer_sauvegarde_brut(jsonb) from authenticated;
create function public.restaurer_sauvegarde(p_doc jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then
    raise exception 'Seule la Directrice peut restaurer la base.' using errcode = '42501';
  end if;
  if p_doc ? 'empreinte' and md5((p_doc->'tables')::text) is distinct from p_doc->>'empreinte' then
    raise exception 'Sauvegarde altérée : son empreinte ne correspond pas à son contenu.' using errcode = '22023';
  end if;
  return public.restaurer_sauvegarde_brut(p_doc);
end $$;

-- Vérifier un fichier sans rien restaurer.
create function public.verifier_sauvegarde(p_doc jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k text; comptes jsonb := '{}';
begin
  if not public.est_super_admin() then raise exception 'Réservé à la Directrice.' using errcode = '42501'; end if;
  if p_doc is null or p_doc->>'format' is distinct from 'maxi-sauvegarde' or jsonb_typeof(p_doc->'tables') <> 'object' then
    return jsonb_build_object('valide', false, 'raison', 'Ce fichier n’est pas une sauvegarde MAXI.');
  end if;
  for k in select jsonb_object_keys(p_doc->'tables') loop
    comptes := comptes || jsonb_build_object(k, jsonb_array_length(p_doc->'tables'->k));
  end loop;
  return jsonb_build_object('valide', not (p_doc ? 'empreinte') or md5((p_doc->'tables')::text) = p_doc->>'empreinte',
    'avec_empreinte', p_doc ? 'empreinte', 'cree_le', p_doc->>'cree_le', 'comptes', comptes,
    'raison', case when p_doc ? 'empreinte' and md5((p_doc->'tables')::text) <> p_doc->>'empreinte' then 'Empreinte différente : le fichier a été modifié ou abîmé.' end);
end $$;

create table public.sauvegardes_auto (
  id         bigint generated always as identity primary key,
  cree_le    timestamptz not null default now(),
  empreinte  text not null,
  taille     int not null,
  comptes    jsonb not null,
  doc        jsonb not null
);
alter table public.sauvegardes_auto enable row level security;
create policy sauvegardes_lecture on public.sauvegardes_auto for select to authenticated using (public.est_super_admin());
grant select on public.sauvegardes_auto to authenticated;

-- Appelée chaque nuit par le planificateur ; garde les 7 dernières copies.
create function public.sauvegarde_automatique() returns void
language plpgsql security definer set search_path = '' as $$
declare t jsonb; k text; comptes jsonb := '{}';
begin
  t := public.contenu_sauvegarde();
  for k in select jsonb_object_keys(t) loop comptes := comptes || jsonb_build_object(k, jsonb_array_length(t->k)); end loop;
  insert into public.sauvegardes_auto (empreinte, taille, comptes, doc)
  values (md5(t::text), length(t::text), comptes,
          jsonb_build_object('format', 'maxi-sauvegarde', 'version', 2, 'cree_le', now(), 'empreinte', md5(t::text), 'tables', t));
  delete from public.sauvegardes_auto where id not in (select id from public.sauvegardes_auto order by cree_le desc limit 7);
  insert into public.journal (acteur_id, action, table_nom, cible_id, avant, apres)
  values (null, 'SAUVEGARDE', 'sauvegarde', null, null, jsonb_build_object('empreinte', md5(t::text), 'taille', length(t::text)));
end $$;

-- La Directrice peut aussi lancer une sauvegarde automatique à la main.
create function public.sauvegarder_maintenant() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.est_super_admin() then raise exception 'Réservé à la Directrice.' using errcode = '42501'; end if;
  perform public.sauvegarde_automatique();
end $$;

-- ---------------------------------------------------------------------
-- 4. Alerte de péremption (chaque matin)
-- ---------------------------------------------------------------------
create function public.alerter_peremptions(p_jours int default 30) returns int
language plpgsql security definer set search_path = '' as $$
declare b record; v_total int := 0;
begin
  for b in
    select lo.boutique_id, bo.nom,
           count(*) filter (where lo.peremption < current_date) as perimes,
           count(*) filter (where lo.peremption >= current_date) as bientot
      from public.lots lo join public.boutiques bo on bo.id = lo.boutique_id and bo.supprimee_le is null
     where lo.quantite_restante > 0 and lo.peremption is not null and lo.peremption <= current_date + p_jours
     group by lo.boutique_id, bo.nom
  loop
    v_total := v_total + public.notifier(public.responsables_boutique(b.boutique_id), 'stock',
      case when b.perimes > 0 then 'urgent' else 'important' end::public.niveau_notification,
      case when b.perimes > 0 then 'Produits périmés à retirer' else 'Péremptions proches' end,
      b.nom || ' : ' || concat_ws(', ', case when b.perimes > 0 then b.perimes || ' lot(s) périmé(s)' end,
                                        case when b.bientot > 0 then b.bientot || ' lot(s) périment d''ici ' || p_jours || ' jours' end),
      '/boutique/' || b.boutique_id || '/stock', 'peremption:' || b.boutique_id || ':' || current_date);
  end loop;
  return v_total;
end $$;

revoke execute on function public.a_le_droit(text), public.definir_droit(uuid, text, boolean), public.verifier_droits(),
  public.rapport(text, uuid, timestamptz, timestamptz), public.tableau_bord(uuid, timestamptz, timestamptz),
  public.contenu_sauvegarde(), public.restaurer_sauvegarde(jsonb), public.verifier_sauvegarde(jsonb),
  public.sauvegarde_automatique(), public.sauvegarder_maintenant(), public.alerter_peremptions(int) from public, anon;
grant execute on function public.a_le_droit(text), public.definir_droit(uuid, text, boolean),
  public.rapport(text, uuid, timestamptz, timestamptz), public.tableau_bord(uuid, timestamptz, timestamptz),
  public.restaurer_sauvegarde(jsonb), public.verifier_sauvegarde(jsonb), public.sauvegarder_maintenant() to authenticated;
revoke execute on function public.sauvegarde_automatique(), public.alerter_peremptions(int), public.contenu_sauvegarde() from authenticated;
