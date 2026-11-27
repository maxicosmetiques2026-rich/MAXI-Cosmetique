-- =====================================================================
-- 00040 Hors connexion : opérations rejouées sans doublon, copie de caisse
-- =====================================================================
-- 1. Une opération faite sans réseau (réception, comptage d'inventaire,
--    déclaration de perte, remboursement de crédit) part plus tard avec son
--    identifiant définitif. La base l'exécute une seule fois : un envoi rejoué
--    ne compte rien en double. Chaque opération garde ses propres contrôles
--    (lieu, rôle, droits par lieu, stock, dette du client).
-- 2. Copie des clients pour la caisse : soldes de crédit, crédit échu,
--    points et avoirs ouverts du lieu, pour vendre à crédit, utiliser des
--    points ou un avoir sans réseau. La base revérifie tout à l'envoi.
-- =====================================================================

create table public.operations_rejouees (
  id         uuid primary key,
  profil_id  uuid not null references public.profils(id),
  nature     text not null check (nature in ('reception', 'comptage', 'perte', 'remboursement')),
  faite_le   timestamptz,
  recue_le   timestamptz not null default now()
);
alter table public.operations_rejouees enable row level security;   -- aucune lecture directe
create index on public.operations_rejouees (recue_le);

-- p_args : les paramètres de l'opération, comme pour l'appel direct.
create function public.executer_operation(p_id uuid, p_nature text, p_args jsonb, p_faite_le timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_proprio uuid; v_resultat jsonb;
begin
  if not public.est_actif() then raise exception 'Compte inactif' using errcode = '42501'; end if;
  if p_id is null or p_nature is null or jsonb_typeof(p_args) <> 'object' then raise exception 'Opération invalide' using errcode = '22023'; end if;
  insert into public.operations_rejouees (id, profil_id, nature, faite_le)
  values (p_id, (select auth.uid()), p_nature, least(coalesce(p_faite_le, now()), now()))
  on conflict (id) do nothing;
  if not found then
    select profil_id into v_proprio from public.operations_rejouees where id = p_id;
    if v_proprio is distinct from (select auth.uid()) then raise exception 'Identifiant d''opération déjà utilisé' using errcode = '42501'; end if;
    return jsonb_build_object('deja', true);
  end if;
  -- L'opération et sa trace sont dans la même transaction : un refus n'enregistre rien.
  if p_nature = 'reception' then
    v_resultat := to_jsonb(public.enregistrer_reception(p_args || jsonb_build_object('id', p_id)));
  elsif p_nature = 'comptage' then
    perform public.compter_inventaire((p_args->>'inventaire')::uuid, p_args->'lignes');
  elsif p_nature = 'perte' then
    v_resultat := to_jsonb(public.declarer_perte_detaillee(p_args - 'photo'));
  elsif p_nature = 'remboursement' then
    perform public.rembourser_credit((p_args->>'client')::uuid, (p_args->>'boutique')::uuid, (p_args->>'montant')::int,
                                     p_args->>'mode', nullif(p_args->>'reference', ''));
  else
    raise exception 'Opération inconnue : %', p_nature using errcode = '22023';
  end if;
  return jsonb_build_object('deja', false, 'resultat', v_resultat);
end $$;

-- Copie des clients pour la caisse d'un lieu.
create function public.copie_clients_caisse(p_boutique uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.peut_vendre(p_boutique) then raise exception 'Vous ne vendez pas dans ce lieu' using errcode = '42501'; end if;
  return jsonb_build_object(
    'clients', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'nom', c.nom, 'prenom', c.prenom, 'telephone', c.telephone, 'note', null,
               'plafond_credit', c.plafond_credit, 'actif', c.actif, 'cree_le', c.cree_le,
               'solde_credit', coalesce(m.solde, 0), 'credit_echu', case when m.solde > 0 then public.credit_echu(c.id) else 0 end,
               'points', coalesce(pt.points, 0)) order by c.nom)
        from public.clients c
        left join (select client_id, sum(case when nature = 'credit' then montant else -montant end)::int as solde
                     from public.mouvements_credit group by client_id) m on m.client_id = c.id
        left join (select client_id, sum(points)::int as points from public.mouvements_points group by client_id) pt on pt.client_id = c.id
       where c.actif), '[]'),
    'avoirs', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'numero', r.numero, 'restant', r.avoir_restant))
                          from public.retours r where r.boutique_id = p_boutique and r.mode = 'avoir' and r.avoir_restant > 0), '[]'),
    'valeur_point', public.regle_fidelite('fidelite_valeur_point'),
    'bloquer_si_echu', coalesce((select (valeur #>> '{}')::boolean from public.parametres where cle = 'credit_bloquer_si_echu'), true),
    'ventes_credit', public.a_le_droit('ventes_credit', p_boutique),
    'copie_le', now());
end $$;

revoke execute on function public.executer_operation(uuid, text, jsonb, timestamptz), public.copie_clients_caisse(uuid) from public, anon;
grant execute on function public.executer_operation(uuid, text, jsonb, timestamptz), public.copie_clients_caisse(uuid) to authenticated;

-- Le registre ne se lit ni ne s'écrit directement.
revoke all on table public.operations_rejouees from anon, authenticated;
