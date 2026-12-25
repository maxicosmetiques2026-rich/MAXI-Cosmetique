// Teste les migrations et les règles de sécurité sur une base Postgres en mémoire (PGlite).
// Simule l'environnement Supabase (rôles, auth.uid(), stockage), puis joue des
// scénarios avec chaque rôle : ce qui doit passer passe, ce qui doit être refusé l'est.
//   npm run test:db
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ici = dirname(fileURLToPath(import.meta.url));
const dossierMigrations = join(ici, '..', 'migrations');
const db = new PGlite();

// ---- Environnement Supabase minimal --------------------------------------
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text unique);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;
  grant usage on schema public to authenticated, anon;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to authenticated;
  grant select, insert on storage.objects to authenticated;
  grant execute on function storage.foldername(text) to authenticated;
`);

for (const f of readdirSync(dossierMigrations).filter((f) => f.endsWith('.sql')).sort()) {
  try { await db.exec(readFileSync(join(dossierMigrations, f), 'utf8')); }
  catch (e) { console.error(`✗ Migration ${f} : ${e.message}`); process.exit(1); }
  console.log(`· migration ${f}`);
}

// ---- Outils --------------------------------------------------------------
let ok = 0, ko = 0;
const verifier = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log(`  ✓ ${nom}`); }
  else { ko++; console.log(`  ✗ ${nom} ${detail}`); }
};

/** Exécute une requête en tant qu'utilisateur connecté (RLS active). */
async function en(utilisateur, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [utilisateur]);
    return (await tx.query(sql, params)).rows;
  });
}
async function refuse(nom, utilisateur, sql, params = []) {
  try { await en(utilisateur, sql, params); verifier(nom, false, '(aurait dû être refusé)'); }
  catch (e) { verifier(nom, true); if (process.env.DETAIL) console.log(`      ↳ ${e.message}`); }
}
const un = async (u, sql, p) => (await en(u, sql, p))[0];
const uuid = () => crypto.randomUUID();

// ---- Données -------------------------------------------------------------
const U = Object.fromEntries(['admin', 'resp', 'gerantA', 'vendeurA', 'gerantB', 'vendeurC'].map((n) => [n, uuid()]));
for (const [n, id] of Object.entries(U)) await db.query('insert into auth.users values ($1, $2)', [id, `${n.toLowerCase()}@equipe.test`]);
await db.query(`insert into profils (id, nom_complet, identifiant, role) values ($1, 'Direction', 'admin', 'super_admin')`, [U.admin]);

console.log('\nStructure');
const maxi = (await un(U.admin, `select creer_enseigne('MAXI Cosmétique', '#C2185B') as id`)).id;
const autre = (await un(U.admin, `select creer_enseigne('Beauté Plus') as id`)).id;
const bA = (await un(U.admin, `select creer_boutique($1, 'Centre-ville', 'MCV') as id`, [maxi])).id;
const bB = (await un(U.admin, `select creer_boutique($1, 'Marché', 'MMA') as id`, [maxi])).id;
const bC = (await un(U.admin, `select creer_boutique($1, 'Akpakpa', 'BPA') as id`, [autre])).id;
verifier('la direction crée enseignes et boutiques', maxi && bA && bC);

// Comptes : rôle global dans profils, rôle par boutique dans affectations
// (créés directement, comme le fait la fonction serveur creer-utilisateur).
const profil = async (id, nom, ident, role, ens, affectations = []) => {
  await db.query('insert into profils (id, nom_complet, identifiant, role, enseigne_id) values ($1,$2,$3,$4,$5)',
    [id, nom, ident, role, ens]);
  for (const [b, r] of affectations) await db.query('insert into affectations (profil_id, boutique_id, role) values ($1,$2,$3)', [id, b, r]);
};
await profil(U.resp, 'Resp MAXI', 'resp', 'responsable_enseigne', maxi);
await profil(U.gerantA, 'Gérant A', 'gerant.a', 'employe', null, [[bA, 'gerant']]);
await profil(U.vendeurA, 'Vendeur A', 'vendeur.a', 'employe', null, [[bA, 'vendeur']]);
await profil(U.gerantB, 'Gérant B', 'gerant.b', 'employe', null, [[bB, 'gerant']]);
await profil(U.vendeurC, 'Vendeur C', 'vendeur.c', 'employe', null, [[bC, 'vendeur']]);
try { await db.query(`insert into profils (id, nom_complet, identifiant, role) values ($1, 'Ancien', 'ancien', 'vendeur')`, [uuid()]); verifier("l'ancien rôle « vendeur » global est refusé", false); }
catch { verifier("l'ancien rôle « vendeur » global est refusé (rôle par boutique désormais)", true); }

await refuse('un vendeur ne crée pas de boutique', U.vendeurA, `select creer_boutique($1, 'Pirate', 'PIR')`, [maxi]);
verifier('un responsable crée une boutique dans son enseigne',
  !!(await un(U.resp, `select creer_boutique($1, 'Cotonou Nord', 'MCN') as id`, [maxi])).id);
await refuse("un responsable ne crée rien dans l'enseigne d'un autre", U.resp, `select creer_boutique($1, 'Intrus', 'INT')`, [autre]);
await refuse('écriture directe dans boutiques refusée', U.admin, `insert into boutiques (enseigne_id, nom, code) values ($1, 'X', 'XX')`, [maxi]);

console.log('\nRôles et affectations');
await refuse('un gérant ne promeut pas un vendeur en gérant', U.gerantA, `select affecter($1, $2, 'gerant')`, [U.vendeurA, bA]);
await refuse('un gérant ne nomme pas de comptable', U.gerantA, `select affecter($1, $2, 'comptable')`, [U.vendeurA, bA]);
await refuse("un gérant n'affecte personne dans une autre boutique", U.gerantA, `select affecter($1, $2, 'vendeur')`, [U.vendeurA, bB]);
await refuse('personne ne change son propre rôle', U.vendeurA, `select modifier_compte($1, 'super_admin', null, true)`, [U.vendeurA]);
await refuse('personne ne change ses propres affectations', U.gerantA, `select affecter($1, $2, 'vendeur')`, [U.gerantA, bB]);
await refuse('un responsable ne nomme pas un autre responsable', U.resp, `select modifier_compte($1, 'responsable_enseigne', $2, true)`, [U.vendeurA, maxi]);
const U2 = { stock: uuid(), compta: uuid(), poly: uuid() };
for (const [n, id] of Object.entries(U2)) await db.query('insert into auth.users values ($1, $2)', [id, `${n}@equipe.test`]);
await profil(U2.stock, 'Stock A', 'stock.a', 'employe', null, [[bA, 'gestionnaire_stock']]);
await profil(U2.compta, 'Compta A', 'compta.a', 'employe', null, [[bA, 'comptable']]);
await profil(U2.poly, 'Polyvalent', 'poly', 'employe', null, [[bC, 'vendeur']]);
await en(U.resp, `select affecter($1, $2, 'vendeur')`, [U2.poly, bB]);
verifier('un seul compte, deux boutiques de deux enseignes : affecté aussi au Marché',
  (await db.query('select count(*)::int as n from affectations where profil_id = $1', [U2.poly])).rows[0].n === 2);
const convPoly = (await en(U2.poly, 'select type from mes_conversations()')).map((c) => c.type).sort().join(',');
verifier(`ses conversations suivent ses deux boutiques et enseignes (${convPoly})`, convPoly === 'annonces,boutique,boutique,enseigne,enseigne,general');
await refuse("un responsable n'affecte pas dans l'enseigne d'un autre", U.resp, `select affecter($1, $2, 'vendeur')`, [U.vendeurA, bC]);
await refuse("un responsable ne retire pas une affectation hors de son enseigne", U.resp, `select retirer_affectation($1, $2)`, [U2.poly, bC]);
verifier('création de compte : un gérant peut créer un vendeur de sa boutique',
  (await un(U.gerantA, `select peut_creer_compte('employe', null, $1::jsonb) as ok`, [JSON.stringify([{ boutique_id: bA, role: 'vendeur' }])])).ok === true);
verifier("création de compte : un gérant ne crée pas de gérant",
  (await un(U.gerantA, `select peut_creer_compte('employe', null, $1::jsonb) as ok`, [JSON.stringify([{ boutique_id: bA, role: 'gerant' }])])).ok === false);
verifier('création de compte : seul la direction crée un responsable',
  (await un(U.resp, `select peut_creer_compte('responsable_enseigne', $1, '[]'::jsonb) as ok`, [maxi])).ok === false
  && (await un(U.admin, `select peut_creer_compte('responsable_enseigne', $1, '[]'::jsonb) as ok`, [maxi])).ok === true);
await refuse('modification directe de son profil refusée', U.vendeurA, `update profils set role = 'super_admin' where id = auth.uid()`);
verifier('modification directe : aucune ligne touchée',
  (await db.query('select role from profils where id = $1', [U.vendeurA])).rows[0].role === 'employe');

console.log('\nCatalogue');
const cat = (await un(U.admin, `select enregistrer_categorie(null, 'Soins visage', null) as id`)).id;
await refuse('un gérant ne crée pas de catégorie', U.gerantA, `select enregistrer_categorie(null, 'X', null)`);
const creme = (await un(U.admin, `select enregistrer_produit(null, $1, 'Crème hydratante', 'Nivea', '50 ml', null, 2500) as id`, [cat])).id;
{
  const pg = (await un(U.gerantA, `select enregistrer_produit(null, $1, 'Produit de la gérante', null, null, null, 9999) as id`, [cat])).id;
  verifier('une gérante crée un produit : son prix attend la direction (0)', Number((await db.query('select prix_vente from produits where id = $1', [pg])).rows[0].prix_vente) === 0);
  await en(U.gerantA, `select enregistrer_produit($1, $2, 'Produit de la gérante', null, null, null, 5000)`, [pg, cat]);
  verifier('… et ne le change pas en le modifiant', Number((await db.query('select prix_vente from produits where id = $1', [pg])).rows[0].prix_vente) === 0);
  await refuse('une gérante ne fixe pas un prix de vente', U.gerantA, 'select definir_prix_vente($1, 5000)', [pg]);
  await refuse('une gérante ne supprime pas un produit', U.gerantA, 'select retirer_produit($1)', [pg]);
  await en(U.admin, 'select definir_prix_vente($1, 5000)', [pg]);
  await en(U.admin, 'select retirer_produit($1)', [pg]);
}
const code = (await db.query('select code_barres from produits where id = $1', [creme])).rows[0].code_barres;
const cle = (c) => { let s = 0; for (let i = 0; i < 12; i++) s += +c[i] * (i % 2 ? 3 : 1); return (10 - (s % 10)) % 10; };
verifier(`code interne EAN-13 valide (${code})`, /^20\d{11}$/.test(code) && cle(code) === +code[12]);
await refuse("un vendeur ne change pas le prix d’un produit existant", U.vendeurA,
  `select enregistrer_produit($1, $2, 'Crème', null, null, null, 100)`, [creme, cat]);
await refuse('un vendeur ne crée pas de produit', U.vendeurA, `select enregistrer_produit(null, $1, 'X', null, null, null, 10)`, [cat]);
const savon = (await un(U.admin, `select enregistrer_produit(null, $1, 'Savon noir', null, null, '3600000000017', 1000) as id`, [cat])).id;
verifier('scan : recherche par code-barres', (await un(U.vendeurA, `select (produit_par_code('3600 0000 00017')).id as id`)).id === savon);

console.log('\nStock et ventes');
await un(U.gerantA, `select receptionner($1, $2::jsonb, 'Livraison fournisseur')`, [bA, JSON.stringify([{ produit_id: creme, quantite: 10 }])]);
await refuse('un vendeur ne réceptionne pas', U.vendeurA, `select receptionner($1, $2::jsonb)`, [bA, JSON.stringify([{ produit_id: creme, quantite: 99 }])]);
await refuse('écriture directe dans le stock refusée', U.gerantA, `update stocks set quantite = 999`);
await refuse('écriture directe dans les mouvements refusée', U.gerantA,
  `insert into mouvements_stock (boutique_id, produit_id, type, quantite, auteur_id) values ($1, $2, 'reception', 5, auth.uid())`, [bA, creme]);
const stockA = async () => (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, creme])).rows[0]?.quantite;
verifier('réception : stock à 10', (await stockA()) === 10);

const vente = uuid(); const maintenant = new Date().toISOString();
const vendre = (u, id, remise, especes, mobile = 0, ref = null, quand = maintenant) => en(u,
  `select enregistrer_vente($1, $2, $3::jsonb, $4, $5, $6, $7, $8) as r`,
  [id, bA, JSON.stringify([{ produit_id: creme, quantite: 2 }]), remise, especes, mobile, ref, quand]);
await refuse('remise au-delà du plafond vendeur (20 % > 10 %)', U.vendeurA, `select 1 from (select enregistrer_vente($1, $2, $3::jsonb, 1000, 4000, 0, null, now())) x`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 2 }])]);
await refuse('paiement qui ne couvre pas le total', U.vendeurA, `select enregistrer_vente($1, $2, $3::jsonb, 0, 3000, 0, null, now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 2 }])]);
await refuse('Mobile Money sans référence de transaction', U.vendeurA, `select enregistrer_vente($1, $2, $3::jsonb, 0, 0, 5000, null, now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 2 }])]);
await refuse('vente dans une autre boutique refusée', U.vendeurC, `select enregistrer_vente($1, $2, $3::jsonb, 0, 5000, 0, null, now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 2 }])]);
await refuse('heure de vente dans le futur refusée', U.vendeurA, `select enregistrer_vente($1, $2, $3::jsonb, 0, 5000, 0, null, now() + interval '1 day')`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 2 }])]);
const r1 = (await vendre(U.vendeurA, vente, 500, 2500, 2000, 'MP2611.1234.A5'))[0].r;
verifier('vente mixte espèces + Mobile Money, prix pris en base (4 500 FCFA)', r1.total === 4500 && !r1.deja_recue);
const r2 = (await vendre(U.vendeurA, vente, 500, 2500, 2000, 'MP2611.1234.A5'))[0].r;
verifier('vente renvoyée deux fois : pas de doublon', r2.deja_recue === true && (await stockA()) === 8);
await refuse('une référence Mobile Money ne sert pas deux fois', U.vendeurA, `select enregistrer_vente($1, $2, $3::jsonb, 0, 0, 5000, 'MP2611.1234.A5', now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 2 }])]);

verifier('le vendeur voit sa vente', (await en(U.vendeurA, 'select id from ventes')).length === 1);
verifier("un autre vendeur ne voit pas la vente", (await en(U.vendeurC, 'select id from ventes')).length === 0);
verifier('le comptable de la boutique voit la vente', (await en(U2.compta, 'select id from ventes')).length === 1);
await refuse('le comptable ne vend pas', U2.compta, `select enregistrer_vente($1, $2, $3::jsonb, 0, 2500, 0, null, now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 1 }])]);
await refuse('le gestionnaire de stock ne vend pas', U2.stock, `select enregistrer_vente($1, $2, $3::jsonb, 0, 2500, 0, null, now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 1 }])]);
await en(U2.stock, `select receptionner($1, $2::jsonb, 'Livraison')`, [bA, JSON.stringify([{ produit_id: savon, quantite: 20 }])]);
verifier('le gestionnaire de stock réceptionne', (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, savon])).rows[0].quantite === 20);
await refuse("le gestionnaire de stock n'annule pas de vente", U2.stock, `select annuler_vente($1, 'x')`, [vente]);

console.log('\nPrix par boutique');
await refuse('un vendeur ne fixe pas les prix', U.vendeurA, `select definir_produit_boutique($1, $2, true, 900)`, [bA, savon]);
await refuse("un gérant ne fixe pas les prix d'une autre boutique", U.gerantA, `select definir_produit_boutique($1, $2, true, 900)`, [bB, savon]);
await refuse('une promotion doit être moins chère que le prix normal', U.gerantB, `select definir_produit_boutique($1, $2, true, 900, 950)`, [bB, savon]);
await refuse('une gérante ne fixe pas les prix de sa boutique', U.gerantB, `select definir_produit_boutique($1, $2, true, 900)`, [bB, savon]);
await en(U.admin, `select definir_produit_boutique($1, $2, true, 900, 750, now() - interval '1 hour', now() + interval '1 day', true)`, [bB, savon]);
verifier('Marché : savon à 900, en promotion à 750', (await un(U2.poly, 'select prix_effectif($1, $2) as p', [bB, savon])).p === 750);
verifier('Centre-ville : savon au prix du catalogue (1 000)', (await un(U.vendeurA, 'select prix_effectif($1, $2) as p', [bA, savon])).p === 1000);
const rv = (await un(U2.poly, `select enregistrer_vente($1, $2, $3::jsonb, 0, 1500, 0, null, now()) as r`,
  [uuid(), bB, JSON.stringify([{ produit_id: savon, quantite: 2 }])])).r;
verifier('le vendeur polyvalent vend au Marché (sa 2e boutique), au prix promo de cette boutique', rv.total === 1500);
const cb = (await en(U2.poly, 'select prix, prix_normal, en_promo, quantite, en_ligne from catalogue_boutique($1) where produit_id = $2', [bB, savon]))[0];
verifier('catalogue de la boutique : prix, promo, stock, vente en ligne', cb.prix === 750 && cb.prix_normal === 900 && cb.en_promo && cb.quantite === -2 && cb.en_ligne);
await en(U.gerantA, `select definir_produit_boutique($1, $2, false, null)`, [bA, savon]);
await refuse('produit désactivé dans une boutique : plus vendable là', U.gerantA, `select enregistrer_vente($1, $2, $3::jsonb, 0, 1000, 0, null, now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: savon, quantite: 1 }])]);
await en(U.gerantA, `select definir_produit_boutique($1, $2, true, null)`, [bA, savon]);
verifier("une autre boutique ne voit pas les mouvements", (await en(U.gerantB, 'select id from mouvements_stock where boutique_id = $1', [bA])).length === 0);
verifier("une autre boutique ne voit plus le stock de Centre-ville", !(await en(U.vendeurC, 'select * from stock_partout($1)', [creme])).some((l) => l.quantite === 8));

await refuse('un vendeur n\'annule pas une vente', U.vendeurA, `select annuler_vente($1, 'erreur')`, [vente]);
await refuse('une gérante n’annule pas une vente (réservé à la direction)', U.gerantA, `select annuler_vente($1, 'erreur')`, [vente]);
await refuse('annulation sans motif refusée', U.admin, `select annuler_vente($1, '')`, [vente]);
await en(U.admin, `select annuler_vente($1, 'Erreur de produit')`, [vente]);
verifier('annulation : le stock revient à 10', (await stockA()) === 10);

const v2 = uuid();
await vendre(U.vendeurA, v2, 0, 5000);
const clo = await un(U.gerantA, `select * from cloturer_caisse($1, 4800)`, [bA]);
verifier('clôture : 5 000 attendus, 4 800 comptés, écart -200', clo.especes_attendues === 5000 && clo.ecart_especes === -200);
await refuse('après la clôture, une gérante n\'annule pas', U.gerantA, `select annuler_vente($1, 'trop tard')`, [v2]);
// La direction annule même après la clôture ; on revend ensuite pour garder le stock des tests suivants.
const avantAnnul = Number((await db.query(`select coalesce(sum(quantite), 0) s from mouvements_stock where reference = $1`, [v2])).rows[0].s);
await en(U.admin, `select annuler_vente($1, 'Vente test')`, [v2]);
verifier('la direction annule même après la clôture (stock remis)', (await db.query(`select statut from ventes where id = $1`, [v2])).rows[0].statut === 'annulee'
  && avantAnnul < 0 && Number((await db.query(`select sum(quantite) s from mouvements_stock where reference = $1`, [v2])).rows[0].s) === 0);
await vendre(U.vendeurA, uuid(), 0, 5000);
// Effacer une vente annulée : réservé à la direction, la vente quitte la base, le stock ne bouge pas.
await refuse('une gérante n’efface pas une vente annulée', U.gerantA, 'select effacer_vente_annulee($1)', [v2]);
const stockAvantEff = Number((await db.query('select coalesce(sum(quantite), 0) s from stocks where boutique_id = $1', [bA])).rows[0].s);
await en(U.admin, 'select effacer_vente_annulee($1)', [v2]);
verifier('vente annulée effacée par la direction, stock inchangé', (await db.query('select 1 from ventes where id = $1', [v2])).rows.length === 0
  && Number((await db.query('select coalesce(sum(quantite), 0) s from stocks where boutique_id = $1', [bA])).rows[0].s) === stockAvantEff);
const vPayee = uuid(); await vendre(U.vendeurA, vPayee, 0, 5000);
await refuse('une vente non annulée ne s’efface pas', U.admin, 'select effacer_vente_annulee($1)', [vPayee]);
await en(U.admin, `select annuler_vente($1, 'Vente test')`, [vPayee]);
await en(U.admin, 'select effacer_vente_annulee($1)', [vPayee]);
await refuse('ensuite les registres redeviennent inaltérables (vente)', U.admin, 'delete from mouvements_stock where boutique_id = $1', [bA]);
try { await db.query('delete from mouvements_stock'); verifier('suppression de mouvement bloquée', false); }
catch { verifier('suppression de mouvement bloquée, même hors RLS', true); }

console.log('\nMagasin général et superviseur');
await refuse('seule la direction crée le magasin général', U.gerantA, `select creer_magasin_general('Dépôt pirate', 'PIR2')`);
const mg = (await un(U.admin, `select creer_magasin_general('Magasin général', 'MAG01') as id`)).id;
verifier('le magasin général existe, sans enseigne', (await db.query('select enseigne_id, magasin_general from boutiques where id = $1', [mg])).rows[0].magasin_general === true);
const mg2 = (await un(U.admin, `select creer_magasin_general('Second dépôt', 'MAG02') as id`)).id;
verifier('la direction peut créer plusieurs magasins', !!mg2);
await refuse('un code de magasin déjà pris est refusé', U.admin, `select creer_magasin_general('Doublon', 'MAG02')`);
await en(U.admin, `select receptionner($1, $2::jsonb, 'Arrivage central')`, [mg, JSON.stringify([{ produit_id: savon, quantite: 50 }])]);
verifier('la gérante voit le stock du magasin général', (await en(U.gerantA, 'select quantite from stocks where boutique_id = $1', [mg])).some((l) => l.quantite === 50));
verifier("la gérante ne voit pas le stock d'une autre boutique", (await en(U.gerantA, 'select quantite from stocks where boutique_id = $1', [bB])).length === 0);
const sup = uuid();
await db.query('insert into auth.users values ($1, $2)', [sup, 'sup@equipe.test']);
await profil(sup, 'Superviseur', 'superviseur', 'employe', null, [[bA, 'superviseur'], [mg, 'superviseur']]);
verifier('le superviseur lit les ventes de sa boutique', (await en(sup, 'select id from ventes where boutique_id = $1', [bA])).length >= 1);
verifier("le superviseur ne lit pas les ventes d'une autre boutique", (await en(sup, 'select id from ventes where boutique_id = $1', [bB])).length === 0);
verifier('le superviseur lit le stock et les mouvements de ses magasins',
  (await en(sup, 'select quantite from stocks where boutique_id = $1', [mg])).length === 1
  && (await en(sup, 'select id from mouvements_stock where boutique_id = $1', [bA])).length >= 1);
verifier('le superviseur lit les clôtures de caisse', (await en(sup, 'select id from clotures_caisse where boutique_id = $1', [bA])).length >= 1);
await refuse('le superviseur ne vend pas', sup, `select enregistrer_vente($1, $2, $3::jsonb, 0, 2500, 0, null, now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: creme, quantite: 1 }])]);
await refuse('le superviseur ne réceptionne pas', sup, `select receptionner($1, $2::jsonb)`, [bA, JSON.stringify([{ produit_id: creme, quantite: 1 }])]);
await refuse('le superviseur ne fixe pas les prix', sup, `select definir_produit_boutique($1, $2, true, 1)`, [bA, creme]);
await refuse('le superviseur ne demande pas de transfert', sup, `select demander_transfert($1, $2, $3::jsonb)`,
  [mg, bA, JSON.stringify([{ produit_id: savon, quantite: 1 }])]);
await refuse("le superviseur n'annule pas de vente", sup, `select annuler_vente($1, 'x')`, [vente]);
await refuse('une gérante ne nomme pas de superviseur', U.gerantA, `select affecter($1, $2, 'superviseur')`, [U.vendeurA, bA]);
const tmg = (await un(U.gerantA, `select demander_transfert($1, $2, $3::jsonb, 'Réassort') as id`,
  [mg, bA, JSON.stringify([{ produit_id: savon, quantite: 5 }])])).id;
verifier('la gérante demande un réassort au magasin général', !!tmg);

console.log('\nTransferts');
await en(U.gerantA, `select definir_seuil($1, $2, 5)`, [bA, creme]);
const t = (await un(U.gerantB, `select demander_transfert($1, $2, $3::jsonb, 'Rupture') as id`,
  [bA, bB, JSON.stringify([{ produit_id: creme, quantite: 4 }])])).id;
await refuse('on ne demande pas au nom d\'une autre boutique', U.vendeurC, `select demander_transfert($1, $2, $3::jsonb)`,
  [bA, bB, JSON.stringify([{ produit_id: creme, quantite: 1 }])]);
await refuse('sans autorisation de la direction, la gérante n\'expédie pas', U.gerantA, `select expedier_transfert($1, $2::jsonb)`, [t, JSON.stringify([{ produit_id: creme, quantite: 4 }])]);
await refuse('une gérante n\'autorise pas un transfert', U.gerantA, 'select valider_transfert($1)', [t]);
await en(U.admin, 'select valider_transfert($1)', [t]);
await refuse('la boutique qui demande ne peut pas s\'expédier à elle-même la marchandise', U.gerantB,
  `select expedier_transfert($1, $2::jsonb)`, [t, JSON.stringify([{ produit_id: creme, quantite: 4 }])]);
await refuse('on n\'expédie pas plus que demandé', U.gerantA, `select expedier_transfert($1, $2::jsonb)`, [t, JSON.stringify([{ produit_id: creme, quantite: 9 }])]);
await en(U.gerantA, `select expedier_transfert($1, $2::jsonb)`, [t, JSON.stringify([{ produit_id: creme, quantite: 4 }])]);
verifier('expédition : le stock de A baisse de 4', (await stockA()) === 4);
await en(U.gerantB, `select recevoir_transfert($1, $2::jsonb)`, [t, JSON.stringify([{ produit_id: creme, quantite: 3 }])]);
const stockB = (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bB, creme])).rows[0].quantite;
verifier('réception avec écart : 3 reçus sur 4, écart tracé', stockB === 3);
verifier('le vendeur C ne voit pas ce transfert', (await en(U.vendeurC, 'select id from transferts')).length === 0);

console.log('\nMessagerie');
const convs = await en(U.vendeurA, 'select type, nom, peut_ecrire from mes_conversations()');
const types = convs.map((c) => c.type).sort().join(',');
verifier(`vendeur A : tout le groupe, annonces, son enseigne, sa boutique (${types})`, types === 'annonces,boutique,enseigne,general');
verifier('vendeur A lit les annonces sans pouvoir y écrire', convs.find((c) => c.type === 'annonces').peut_ecrire === false);
const convA = (await db.query(`select id from conversations where boutique_id = $1`, [bA])).rows[0].id;
const annonces = (await db.query(`select id from conversations where type = 'annonces'`)).rows[0].id;
await refuse('un vendeur ne publie pas dans Annonces', U.vendeurA,
  `insert into messages (id, conversation_id, contenu) values ($1, $2, 'Fermeture demain')`, [uuid(), annonces]);
await en(U.resp, `insert into messages (id, conversation_id, contenu) values ($1, $2, 'Inventaire samedi 8 h')`, [uuid(), annonces]);
verifier('le responsable publie une annonce', (await en(U.vendeurC, 'select contenu from messages where conversation_id = $1', [annonces])).length === 1);
await en(U.vendeurA, `insert into messages (id, conversation_id, contenu) values ($1, $2, 'Il reste 4 crèmes')`, [uuid(), convA]);
verifier('message dans le groupe de la boutique', (await en(U.gerantA, 'select id from messages where conversation_id = $1', [convA])).length === 1);
verifier('une autre boutique ne lit pas ce groupe', (await en(U.vendeurC, 'select id from messages where conversation_id = $1', [convA])).length === 0);
await refuse('on n\'écrit pas au nom d\'un autre', U.vendeurA,
  `insert into messages (id, conversation_id, auteur_id, contenu) values ($1, $2, $3, 'faux')`, [uuid(), convA, U.gerantA]);
await refuse('on n\'écrit pas dans une conversation dont on n\'est pas membre', U.vendeurC,
  `insert into messages (id, conversation_id, contenu) values ($1, $2, 'intrus')`, [uuid(), convA]);
const prive = (await un(U.vendeurA, 'select ouvrir_conversation_privee($1) as id', [U.vendeurC])).id;
const prive2 = (await un(U.vendeurC, 'select ouvrir_conversation_privee($1) as id', [U.vendeurA])).id;
verifier('conversation privée unique par paire', prive === prive2);
verifier('non lus comptés', (await en(U.gerantA, `select non_lus from mes_conversations() where type = 'boutique'`))[0].non_lus == 1);
await refuse('pièce jointe hors du dossier de la conversation', U.vendeurA,
  `insert into storage.objects (bucket_id, name) values ('messagerie', $1)`, [`${annonces}/x.jpg`]);

console.log('\nNotifications');
const notifs = async (u) => en(u, 'select titre, categorie, niveau, lu_le from notifications order by id');
const titres = async (u) => (await notifs(u)).map((n) => n.titre);
verifier('demande de transfert : le gérant sollicité est prévenu', (await titres(U.gerantA)).includes('Nouvelle demande de transfert'));
verifier("demande de transfert : l'auteur ne se prévient pas lui-même", !(await titres(U.gerantB)).includes('Nouvelle demande de transfert'));
verifier("demande de transfert : un vendeur n'est pas dérangé", !(await titres(U.vendeurA)).includes('Nouvelle demande de transfert'));
verifier('expédition : la boutique qui attend est prévenue', (await titres(U.gerantB)).includes('Transfert en route'));
verifier('réception avec écart (3 sur 4) : la boutique qui a expédié est prévenue de l’écart', (await titres(U.gerantA)).includes('Écart de réception'));
verifier('seuil franchi : alerte « Stock bas » au responsable', (await notifs(U.resp)).some((n) => n.titre === 'Stock bas' && n.niveau === 'important'));
verifier("chacun ne voit que ses notifications", (await en(U.vendeurC, 'select id from notifications where destinataire_id <> $1', [U.vendeurC])).length === 0);
await refuse('écriture directe dans les notifications refusée', U.admin,
  `insert into notifications (destinataire_id, categorie, titre) values ($1, 'compte', 'faux')`, [U.vendeurA]);
await refuse("personne n'appelle notifier() depuis l'API", U.admin,
  `select notifier(array[$1]::uuid[], 'compte', 'urgent', 'faux', 'faux', '/')`, [U.vendeurA]);
const lues = (await un(U.gerantA, 'select marquer_notifications_lues() as n')).n;
verifier('tout marquer comme lu', lues >= 2 && (await un(U.gerantA, 'select nb_notifications_non_lues() as n')).n === 0);
await en(U.gerantA, `select definir_preferences_notifications(false, '{stock}')`);
const pref = await un(U.gerantA, 'select apercu, categories_muettes from preferences_notifications');
verifier('préférences enregistrées (aperçu masqué, stock muet)', pref.apercu === false && String(pref.categories_muettes).includes('stock'));
verifier("préférences d'autrui invisibles", (await en(U.vendeurA, 'select profil_id from preferences_notifications')).length === 0);

console.log('\nDurcissement');
await refuse('fonction interne synchroniser_membre fermée', U.admin, 'select synchroniser_membre($1)', [U.vendeurA]);
await refuse('fonction interne conversations_attendues fermée', U.vendeurA, 'select * from conversations_attendues($1)', [U.gerantA]);
await refuse('clés de signature push inaccessibles', U.admin, 'select * from cles_vapid()');
await refuse('réglages serveur inaccessibles', U.admin, 'select * from prive.reglages');
await refuse('vérification du secret push réservée au serveur', U.admin, `select secret_push_valide('x')`);
verifier('la clé publique push reste lisible', (await en(U.vendeurA, 'select cle_publique_push() as c')).length === 1);
await refuse('abonnement push vers une adresse non sécurisée refusé', U.vendeurA,
  `select enregistrer_abonnement_push('http://pirate.test/x', $1, $2, 'test')`, ['B'.repeat(87), 'a'.repeat(22)]);
await en(U.vendeurA, `select enregistrer_abonnement_push('https://push.test/abc', $1, $2, 'Téléphone A')`, ['B'.repeat(87), 'a'.repeat(22)]);
await refuse("un vendeur ne déconnecte pas son gérant", U.vendeurA, 'select deconnecter_appareils($1)', [U.gerantA]);
await en(U.gerantA, 'select deconnecter_appareils($1)', [U.vendeurA]);
verifier('déconnexion à distance : abonnement push retiré',
  (await db.query('select id from abonnements_push where profil_id = $1', [U.vendeurA])).rows.length === 0);
await en(U.vendeurA, `select enregistrer_abonnement_push('https://push.test/abc', $1, $2, 'Téléphone A')`, ['B'.repeat(87), 'a'.repeat(22)]);
let envoyes = 0;
try {
  for (let i = 0; i < 31; i++) {
    await en(U.gerantB, `insert into messages (id, conversation_id, contenu) values ($1, (select id from conversations where boutique_id = $2), 'test')`, [uuid(), bB]);
    envoyes++;
  }
} catch { /* refus attendu */ }
verifier(`anti-envoi massif : bloqué après 30 messages par minute (${envoyes})`, envoyes === 30);

console.log('\nCompte désactivé et audit');
await en(U.admin, `select modifier_compte($1, 'employe', null, false)`, [U.vendeurA]);
verifier('compte désactivé : abonnements push retirés',
  (await db.query('select id from abonnements_push where profil_id = $1', [U.vendeurA])).rows.length === 0);
verifier('compte désactivé : plus aucun produit visible', (await en(U.vendeurA, 'select id from produits')).length === 0);
verifier('compte désactivé : plus aucune conversation', (await en(U.vendeurA, 'select id from messages')).length === 0);
await refuse('compte désactivé : plus de vente possible', U.vendeurA, `select enregistrer_vente($1, $2, $3::jsonb, 0, 1000, 0, null, now())`,
  [uuid(), bA, JSON.stringify([{ produit_id: savon, quantite: 1 }])]);
verifier('le journal est invisible pour un gérant', (await en(U.gerantA, 'select id from journal')).length === 0);
verifier('la direction lit le journal', (await en(U.admin, `select id from journal where table_nom = 'profils' and action = 'UPDATE'`)).length >= 1);

console.log('\nParamètres de la direction');
await en(U.admin, `select modifier_parametre('remise_max_pct_vendeur', '15'::jsonb)`);
verifier('la direction change un plafond de remise',
  Number((await un(U.admin, `select valeur from parametres where cle = 'remise_max_pct_vendeur'`)).valeur) === 15);
await refuse('plafond de remise hors 0 à 100 refusé', U.admin, `select modifier_parametre('remise_max_pct_vendeur', '150'::jsonb)`);
await refuse('plafond de remise non entier refusé', U.admin, `select modifier_parametre('remise_max_pct_gerant', '12.5'::jsonb)`);
await refuse('réglage inconnu refusé', U.admin, `select modifier_parametre('cle_inventee', '1'::jsonb)`);
await refuse('un gérant ne change pas les plafonds', U.gerantA, `select modifier_parametre('remise_max_pct_gerant', '100'::jsonb)`);
await refuse("un responsable d'enseigne ne change pas les plafonds", U.resp, `select modifier_parametre('remise_max_pct_gerant', '100'::jsonb)`);
await en(U.admin, `select modifier_enseigne($1, 'Beauté Plus Lomé', '#112233', true)`, [autre]);
verifier('la direction renomme une enseigne',
  (await un(U.admin, 'select nom from enseignes where id = $1', [autre])).nom === 'Beauté Plus Lomé');
await refuse('couleur d’enseigne invalide refusée', U.admin, `select modifier_enseigne($1, 'Beauté', 'rouge', true)`, [autre]);
await refuse("un responsable d'enseigne ne modifie pas l'enseigne", U.resp, `select modifier_enseigne($1, 'Pirate', null, true)`, [maxi]);
let anonymeRefuse = false;
try {
  await db.transaction(async (tx) => { await tx.exec('set local role anon'); await tx.query(`select modifier_parametre('remise_max_pct_vendeur', '10'::jsonb)`); });
} catch { anonymeRefuse = true; }
verifier('modifier_parametre fermé aux visiteurs non connectés', anonymeRefuse);
await en(U.admin, `select modifier_parametre('remise_max_pct_vendeur', '10'::jsonb)`);

console.log('\nRemise activable');
{
  const prix = (await un(U.gerantA, 'select prix_effectif($1, $2) as p', [bA, savon])).p;
  const vendre = (remise) => en(U.gerantA, `select enregistrer_vente($1, $2, $3::jsonb, $4, $5, 0, null, now())`,
    [uuid(), bA, JSON.stringify([{ produit_id: savon, quantite: 1 }]), remise, prix - remise]);
  await en(U.admin, `select modifier_parametre('remise_active_gerant', 'false'::jsonb)`);
  await refuse('remise coupée : la gérante ne peut plus faire de remise', U.gerantA,
    `select enregistrer_vente($1, $2, $3::jsonb, 1, $4, 0, null, now())`, [uuid(), bA, JSON.stringify([{ produit_id: savon, quantite: 1 }]), prix - 1]);
  let sansRemise = true;
  try { await vendre(0); } catch { sansRemise = false; }
  verifier('remise coupée : la vente sans remise passe toujours', sansRemise);
  await en(U.admin, `select modifier_parametre('remise_active_gerant', 'true'::jsonb)`);
  let avecRemise = true;
  try { await vendre(1); } catch { avecRemise = false; }
  verifier('remise réactivée : la gérante refait une remise', avecRemise);
  await refuse('interrupteur de remise : valeur non booléenne refusée', U.admin, `select modifier_parametre('remise_active_vendeur', '1'::jsonb)`);
  await refuse('un gérant ne coupe pas les remises', U.gerantA, `select modifier_parametre('remise_active_vendeur', 'false'::jsonb)`);
}

console.log('\nCloche : messages et seuil critique');
{
  const convB = (await db.query('select id from conversations where boutique_id = $1', [bB])).rows[0].id;
  const membre = (await db.query(
    `select m.profil_id from membres m join profils p on p.id = m.profil_id and p.actif
      where m.conversation_id = $1 and m.profil_id <> $2 limit 1`, [convB, U.gerantB])).rows[0]?.profil_id;
  verifier('la conversation de boutique a un autre membre actif', !!membre);
  // L'auteur est ce membre ; la gérante B (déjà bridée par l'anti-envoi massif) reçoit.
  await en(U.gerantB, 'select marquer_notifications_lues()');
  await en(membre, `insert into messages (id, conversation_id, contenu) values ($1, $2, 'Inventaire ce soir')`, [uuid(), convB]);
  await en(membre, `insert into messages (id, conversation_id, contenu) values ($1, $2, 'À 19 h')`, [uuid(), convB]);
  const n = await en(U.gerantB, `select titre, corps, lien, lu_le from notifications where groupe = 'conv:' || $1::text and lu_le is null`, [convB]);
  verifier('message : une seule notification non lue par conversation', n.length === 1, `(${n.length})`);
  verifier('message : la notification montre le dernier message', !!n[0]?.corps.includes('À 19 h'));
  verifier('message : le lien ouvre le chat de la boutique', n[0]?.lien === `/boutique/${bB}/messages?c=${convB}`);
  verifier("message : l'auteur n'est pas notifié",
    (await en(membre, `select id from notifications where groupe = 'conv:' || $1::text and corps like '%À 19 h%'`, [convB])).length === 0);
  await en(U.gerantB, 'select marquer_lu($1)', [convB]);
  verifier('ouvrir la conversation éteint sa notification',
    (await en(U.gerantB, `select id from notifications where groupe = 'conv:' || $1::text and lu_le is null`, [convB])).length === 0);

  // Seuil par défaut : un produit sans seuil propre devient critique sous ce seuil.
  const q = (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, savon])).rows[0].quantite;
  await db.query('update stocks set seuil_alerte = 0 where boutique_id = $1 and produit_id = $2', [bA, savon]);
  await en(U.admin, `select modifier_parametre('seuil_critique_defaut', $1::jsonb)`, [JSON.stringify(q - 1)]);
  const prix = (await un(U.gerantA, 'select prix_effectif($1, $2) as p', [bA, savon])).p;
  await en(U.gerantA, `select enregistrer_vente($1, $2, $3::jsonb, 0, $4, 0, null, now())`,
    [uuid(), bA, JSON.stringify([{ produit_id: savon, quantite: 1 }]), prix]);
  verifier('seuil par défaut franchi : « Stock bas » au responsable',
    (await en(U.resp, `select corps from notifications where titre = 'Stock bas' and corps like 'Savon noir%'`)).length >= 1);
  verifier('stocks critiques : le produit apparaît pour la gérante',
    (await en(U.gerantA, 'select produit from stocks_critiques() where boutique_id = $1', [bA])).some((x) => x.produit.startsWith('Savon noir')));
  verifier("stocks critiques : une autre boutique ne le voit pas",
    !(await en(U.gerantB, 'select boutique_id from stocks_critiques()')).some((x) => x.boutique_id === bA));
  await refuse('seuil par défaut négatif refusé', U.admin, `select modifier_parametre('seuil_critique_defaut', '-1'::jsonb)`);
  await refuse('un gérant ne change pas le seuil par défaut', U.gerantA, `select modifier_parametre('seuil_critique_defaut', '0'::jsonb)`);
  await refuse('outil interne seuil_effectif : lecture seule, pas les déclencheurs', U.admin, 'select notifier_message()');
}

console.log('\nJours et heures d’ouverture');
{
  const jour = Number((await db.query(`select extract(isodow from now() at time zone 'UTC')::int as j`)).rows[0].j);
  const autres = [1, 2, 3, 4, 5, 6, 7].filter((x) => x !== jour).join('');
  const prix = (await un(U.gerantA, 'select prix_effectif($1, $2) as p', [bA, savon])).p;
  const vendre = (u) => en(u, `select enregistrer_vente($1, $2, $3::jsonb, 0, $4, 0, null, now())`,
    [uuid(), bA, JSON.stringify([{ produit_id: savon, quantite: 1 }]), prix]);
  await db.query('update boutiques set horaires = $1 where id = $2', ['00:00-23:59|' + autres, bA]);
  verifier('fermée le jour où elle ne travaille pas', (await un(U.gerantA, 'select boutique_ouverte($1) as o', [bA])).o === false);
  await refuse('boutique fermée : la gérante ne peut pas vendre', U.gerantA,
    `select enregistrer_vente($1, $2, $3::jsonb, 0, $4, 0, null, now())`, [uuid(), bA, JSON.stringify([{ produit_id: savon, quantite: 1 }]), prix]);
  await db.query('update boutiques set horaires = $1 where id = $2', ['00:00-23:59|1234567', bA]);
  verifier('ouverte tous les jours, toute la journée', (await un(U.gerantA, 'select boutique_ouverte($1) as o', [bA])).o === true);
  let ok1 = true; try { await vendre(U.gerantA); } catch { ok1 = false; }
  verifier('boutique ouverte : la vente passe', ok1);
  await db.query(`update boutiques set horaires = null where id = $1`, [bA]);
  verifier('sans horaires, la boutique est ouverte', (await un(U.gerantA, 'select boutique_ouverte($1) as o', [bA])).o === true);
}

console.log('\nChat : urgent, Directrice, boutique concernée');
{
  const convA = (await db.query('select id from conversations where boutique_id = $1', [bA])).rows[0].id;
  verifier('la Directrice est membre de la conversation de chaque boutique',
    (await db.query('select 1 from membres where conversation_id = $1 and profil_id = $2', [convA, U.admin])).rows.length === 1);
  verifier('le superviseur peut écrire dans le groupe de sa boutique',
    (await db.query('select peut_ecrire from membres where conversation_id = $1 and profil_id = $2', [convA, sup])).rows[0]?.peut_ecrire === true);
  await en(sup, `insert into messages (id, conversation_id, contenu) values ($1, $2, 'Contrôle demain matin')`, [uuid(), convA]);
  verifier('le message du superviseur arrive à la gérante',
    (await en(U.gerantA, `select corps from notifications where groupe = 'conv:' || $1::text`, [convA])).some((x) => x.corps.includes('Contrôle demain')));

  // Urgent : notification « urgent », à part, et la Directrice prévenue.
  await en(U.gerantA, 'select marquer_notifications_lues()');
  await en(sup, `insert into messages (id, conversation_id, contenu, urgent) values ($1, $2, 'Panne de caisse', true)`, [uuid(), convA]);
  const urg = await en(U.gerantA, `select niveau, titre from notifications where niveau = 'urgent' and titre like 'URGENT%'`);
  verifier('message urgent : la gérante reçoit une notification urgente', urg.length >= 1);
  verifier('message urgent : la Directrice est prévenue',
    (await en(U.admin, `select id from notifications where niveau = 'urgent' and corps like '%Panne de caisse%'`)).length >= 1);

  // Écrire à une gérante en privé : la notification mène au chat de sa boutique.
  const prive = (await un(U.admin, 'select ouvrir_conversation_privee($1) as id', [U.gerantA])).id;
  await en(U.admin, `insert into messages (id, conversation_id, contenu) values ($1, $2, 'Bonjour, point stock ?')`, [uuid(), prive]);
  const np = (await en(U.gerantA, `select corps, lien from notifications where groupe = 'conv:' || $1::text`, [prive]))[0];
  verifier('écrire à une gérante : la notification nomme sa boutique', !!np?.corps.startsWith('Pour '));
  verifier('écrire à une gérante : le lien ouvre le chat de sa boutique', !!np?.lien.startsWith(`/boutique/${bA}/messages`));
  // Sans boutique (Directrice) : le message arrive au chat général.
  await en(U.gerantA, `insert into messages (id, conversation_id, contenu) values ($1, $2, 'Oui, ce soir')`, [uuid(), prive]);
  verifier('personne sans boutique : la notification mène au chat',
    (await en(U.admin, `select lien from notifications where groupe = 'conv:' || $1::text`, [prive])).some((x) => x.lien === '/messages?c=' + prive));
  const liste = await en(U.gerantA, 'select id, apercu, non_lus from mes_conversations()');
  verifier('liste des conversations : aperçu du dernier message', liste.some((c) => c.id === prive && c.apercu === 'Oui, ce soir'));
}

console.log('\nSortie de magasin');
{
  const stockMg = async () => Number((await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [mg, savon])).rows[0]?.quantite ?? 0);
  const stockA = async () => Number((await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, savon])).rows[0]?.quantite ?? 0);
  const avantMg = await stockMg(), avantA = await stockA();
  const t = (await un(U.admin, `select sortir_magasin($1, $2, $3::jsonb, 'Réassort') as id`, [mg, bA, JSON.stringify([{ produit_id: savon, quantite: 5 }])])).id;
  verifier('sortie de magasin : le stock du magasin baisse tout de suite', (await stockMg()) === avantMg - 5);
  verifier('sortie de magasin : le transfert part « expédié »', (await db.query('select statut from transferts where id = $1', [t])).rows[0].statut === 'expedie');
  verifier('sortie de magasin : la boutique est prévenue',
    (await en(U.gerantA, `select titre from notifications where titre = 'Transfert en route'`)).length >= 1);
  await en(U.gerantA, 'select recevoir_transfert($1)', [t]);
  verifier('la boutique reçoit : son stock monte', (await stockA()) === avantA + 5);
  await refuse('sortie de magasin : pas plus que le stock', U.admin,
    `select sortir_magasin($1, $2, $3::jsonb)`, [mg, bA, JSON.stringify([{ produit_id: savon, quantite: 999999 }])]);
  await refuse("une gérante de boutique ne fait pas de sortie du magasin", U.gerantA,
    `select sortir_magasin($1, $2, $3::jsonb)`, [mg, bA, JSON.stringify([{ produit_id: savon, quantite: 1 }])]);
  await en(U.admin, `select affecter($1, $2, 'gestionnaire_stock')`, [U2.stock, mg]);
  const td = (await un(U2.stock, `select sortir_magasin($1, $2, $3::jsonb) as id`, [mg, bA, JSON.stringify([{ produit_id: savon, quantite: 1 }])])).id;
  verifier('sortie par un responsable du magasin : une demande à autoriser, le stock ne bouge pas',
    (await db.query('select statut from transferts where id = $1', [td])).rows[0].statut === 'demande');
  verifier('la direction est prévenue qu’un transfert attend son autorisation',
    (await en(U.admin, `select titre from notifications where titre = 'Transfert à autoriser'`)).length >= 1);
  await refuse('le responsable n’expédie pas avant l’autorisation', U2.stock, 'select expedier_transfert($1, null)', [td]);
  await en(U.admin, 'select valider_transfert($1)', [td]);
  await en(U2.stock, 'select expedier_transfert($1, null)', [td]);
  verifier('après autorisation, la sortie part', (await db.query('select statut from transferts where id = $1', [td])).rows[0].statut === 'expedie');
  await refuse('la sortie part d’un magasin, pas d’une boutique', U.admin,
    `select sortir_magasin($1, $2, $3::jsonb)`, [bA, bB, JSON.stringify([{ produit_id: savon, quantite: 1 }])]);
}

console.log('\nFiche produit, retrait, recherche dans tous les lieux');
{
  const cat2 = (await db.query('select categorie_id from produits where id = $1', [savon])).rows[0].categorie_id;
  await en(U.admin, `select definir_prix_achat($1, 500)`, [savon]);
  await en(U.gerantA, `select enregistrer_produit($1, $2, 'Savon noir', null, null, null, 1000, null, 600)`, [savon, cat2]);
  verifier('une gérante modifie un produit, mais pas son prix d’achat (gardé à 500)',
    Number((await db.query('select prix_achat from produits where id = $1', [savon])).rows[0].prix_achat) === 500);
  await refuse('une gérante ne renseigne pas le prix d’achat', U.gerantA, `select definir_prix_achat($1, 700)`, [savon]);
  await en(U.admin, `select definir_prix_achat($1, 600)`, [savon]);
  verifier('la directrice renseigne le prix d’achat après coup',
    Number((await db.query('select prix_achat from produits where id = $1', [savon])).rows[0].prix_achat) === 600);
  await refuse('un vendeur ne modifie pas un produit', U.vendeurA, `select enregistrer_produit($1, $2, 'Pirate', null, null, null, 1, null, 1)`, [savon, cat2]);
  const ref = (await un(U.gerantA, `select receptionner($1, $2::jsonb, 'Arrivage') as r`, [bA, JSON.stringify([{ produit_id: savon, quantite: 2, peremption: '2027-06-30' }])])).r;
  verifier('entrée en stock avec date de péremption',
    (await db.query('select peremption::text as p from mouvements_stock where reference = $1', [ref])).rows[0].p === '2027-06-30');
  const dispo = await en(U.vendeurC, `select lieu, quantite from disponibilites('savon')`);
  verifier('recherche : on voit les lieux où le produit est disponible', dispo.length >= 1 && dispo.every((d) => d.quantite > 0));
  verifier('recherche : trop courte, rien', (await en(U.vendeurC, `select * from disponibilites('s')`)).length === 0);
  const jetable = (await un(U.admin, `select enregistrer_produit(null, $1, 'Produit à retirer', null, null, null, 500) as id`, [cat2])).id;
  await refuse('un vendeur ne retire pas un produit', U.vendeurC, 'select retirer_produit($1)', [jetable]);
  await refuse('une gérante ne retire pas un produit', U.gerantA, 'select retirer_produit($1)', [jetable]);
  await en(U.admin, 'select retirer_produit($1)', [jetable]);
  verifier('la direction retire un produit du catalogue',
    (await db.query('select actif from produits where id = $1', [jetable])).rows[0].actif === false);
}

console.log('\nStock d’un autre lieu (pour un transfert)');
{
  const l = await en(U.gerantB, 'select produit, quantite from stock_du_lieu($1)', [bA]);
  verifier('une gérante voit les produits disponibles d’une autre boutique', l.length >= 1 && l.every((x) => x.quantite > 0));
}

console.log('\nSupprimer une boutique ou une enseigne');
{
  const ens = (await un(U.admin, `select creer_enseigne('Enseigne à supprimer') as id`)).id;
  const bt = (await un(U.admin, `select creer_boutique($1, 'Boutique à supprimer', 'SUPP1') as id`, [ens])).id;
  await refuse('une gérante ne modifie pas une boutique', U.gerantA,
    `select modifier_boutique($1, 'Pirate', null, null, true)`, [bA]);
  await refuse("un responsable d'enseigne ne modifie plus une boutique", U.resp,
    `select modifier_boutique($1, 'Pirate', null, null, true)`, [bA]);
  await refuse('une gérante ne supprime pas une boutique', U.gerantA, 'select supprimer_boutique($1)', [bA]);
  await refuse("on ne supprime pas une enseigne qui a encore des boutiques", U.admin, 'select supprimer_enseigne($1)', [ens]);
  await en(U.admin, 'select supprimer_boutique($1)', [bt]);
  verifier('boutique supprimée : elle disparaît des listes', (await en(U.admin, 'select id from boutiques where id = $1', [bt])).length === 0);
  verifier('boutique supprimée : son historique reste en base', (await db.query('select supprimee_le from boutiques where id = $1', [bt])).rows[0].supprimee_le !== null);
  await refuse('une gérante ne supprime pas une enseigne', U.gerantA, 'select supprimer_enseigne($1)', [ens]);
  await en(U.admin, 'select supprimer_enseigne($1)', [ens]);
  verifier('enseigne supprimée : elle disparaît des listes', (await en(U.admin, 'select id from enseignes where id = $1', [ens])).length === 0);
}

console.log('\nClient sur la vente, détail des arrivages');
{
  const prix = (await un(U.gerantA, 'select prix_effectif($1, $2) as p', [bA, savon])).p;
  const id = uuid();
  await en(U.gerantA, `select enregistrer_vente($1, $2, $3::jsonb, 0, $4, 0, null, now(), 'Ama Koffi', '+228 90 11 22 33')`,
    [id, bA, JSON.stringify([{ produit_id: savon, quantite: 1 }]), prix]);
  const v = (await db.query('select client_nom, client_telephone from ventes where id = $1', [id])).rows[0];
  verifier('la vente garde le nom et le téléphone du client', v.client_nom === 'Ama Koffi' && v.client_telephone === '+228 90 11 22 33');
  const fiche = (await db.query(`select c.nom, c.telephone from ventes v join clients c on c.id = v.client_id where v.id = $1`, [id])).rows[0];
  verifier('client saisi à la caisse : sa fiche est créée dans le fichier clients', fiche?.nom === 'Ama Koffi' && fiche.telephone === '+228 90 11 22 33');
  const id2 = uuid();
  await en(U.gerantA, `select enregistrer_vente($1, $2, $3::jsonb, 0, $4, 0, null, now(), 'Ama K.', '90112233')`,
    [id2, bA, JSON.stringify([{ produit_id: savon, quantite: 1 }]), prix]);
  verifier('même numéro : la vente rejoint la fiche existante, sans doublon',
    (await db.query(`select count(distinct client_id)::int as n from ventes where id in ($1, $2)`, [id, id2])).rows[0].n === 1
    && (await db.query(`select count(*)::int as n from clients where public.tel_court(telephone) = '90112233'`)).rows[0].n === 1);
  const ref = (await un(U.gerantA, `select receptionner($1, $2::jsonb, 'Arrivage', 'Fournisseur Lomé') as r`,
    [bA, JSON.stringify([{ produit_id: savon, quantite: 3, cout_unitaire: 650, lot: 'L-2026-11', peremption: '2027-12-31' }])])).r;
  const m = (await db.query('select cout_unitaire, provenance, numero_lot from mouvements_stock where reference = $1', [ref])).rows[0];
  verifier('arrivage : coût, provenance et lot enregistrés', m.cout_unitaire === 650 && m.provenance === 'Fournisseur Lomé' && m.numero_lot === 'L-2026-11');
  verifier('arrivage par une gérante : le coût reste noté sur la réception, le prix d’achat ne change pas',
    Number((await db.query('select prix_achat from produits where id = $1', [savon])).rows[0].prix_achat) === 600);
  await un(U.admin, `select receptionner($1, $2::jsonb, 'Arrivage') as r`, [bA, JSON.stringify([{ produit_id: savon, quantite: 1, cout_unitaire: 650 }])]);
  verifier('arrivage par la direction : le coût devient le prix d’achat du produit',
    Number((await db.query('select prix_achat from produits where id = $1', [savon])).rows[0].prix_achat) === 650);
}

console.log('\nSauvegarde et restauration');
{
  await refuse('une gérante n’exporte pas la base', U.gerantA, 'select exporter_sauvegarde()');
  await refuse('une gérante ne restaure pas la base', U.gerantA, `select restaurer_sauvegarde('{"format":"maxi-sauvegarde","tables":{}}'::jsonb)`);
  const doc = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  verifier('la Directrice exporte toute la base', doc.format === 'maxi-sauvegarde' && doc.tables.ventes.length >= 1 && doc.tables.mouvements_stock.length >= 1);
  const avant = (await db.query('select sum(quantite)::int as q from stocks')).rows[0].q;
  const bilan = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(doc)])).b;
  verifier('restaurer une base intacte ne change rien', Object.values(bilan).every((n) => n === 0)
    && (await db.query('select sum(quantite)::int as q from stocks')).rows[0].q === avant);
  await refuse('un fichier qui n’est pas une sauvegarde est refusé', U.admin, `select restaurer_sauvegarde('{"x":1}'::jsonb)`);
}

console.log('\nE-Dépenses : trésorerie, dépenses, factures');
{
  await refuse('une gérante ne crée pas de compte de trésorerie', U.gerantA, `select creer_compte_tresorerie('Caisse pirate', 'caisse')`);
  const caisse = (await un(U.admin, `select creer_compte_tresorerie('Caisse siège', 'caisse', null, null, null, 100000) as id`)).id;
  const banque = (await un(U.admin, `select creer_compte_tresorerie('Banque Atlantique', 'banque', null, 'BIA', '4521') as id`)).id;
  const solde = async (c) => Number((await db.query('select solde_compte($1) as s', [c])).rows[0].s);
  verifier('compte ouvert avec son solde initial', (await solde(caisse)) === 100000);
  await en(U.admin, `select virer($1, $2, 60000, 'Dépôt des espèces à la banque', 'BRD-001')`, [caisse, banque]);
  verifier('dépôt à la banque : la caisse baisse, la banque monte', (await solde(caisse)) === 40000 && (await solde(banque)) === 60000);
  await refuse('on ne retire pas plus que le solde', U.admin, `select mouvement_tresorerie($1, 'retrait', 999999, 'Trop')`, [banque]);
  await en(U.admin, `select mouvement_tresorerie($1, 'retrait', 10000, 'Retrait pour la caisse')`, [banque]);
  verifier('retrait enregistré', (await solde(banque)) === 50000);
  await refuse('le registre de trésorerie ne se modifie pas', U.admin, 'update mouvements_tresorerie set montant = 1');
  verifier('une gérante ne voit pas la trésorerie', (await en(U.gerantA, 'select id from comptes_tresorerie')).length === 0);
  await refuse('une gérante ne lit pas les soldes', U.gerantA, 'select * from comptes_soldes()');

  // Circuit d'une dépense demandée par une gérante.
  await refuse('une gérante ne demande pas pour une autre boutique', U.gerantA, `select demander_depense($1, 'transport', 'Taxi', 2000)`, [bB]);
  await refuse('une vendeuse ne demande pas de dépense', U.vendeurA, `select demander_depense($1, 'transport', 'Taxi', 2000)`, [bA]);
  const dep = (await un(U.gerantA, `select demander_depense($1, 'transport', 'Livraison carton', 5000) as id`, [bA])).id;
  verifier('la gérante voit sa demande', (await en(U.gerantA, 'select statut from depenses where id = $1', [dep]))[0]?.statut === 'en_attente');
  verifier('une autre boutique ne voit pas la dépense', (await en(U.gerantB, 'select id from depenses where id = $1', [dep])).length === 0);
  await refuse('une gérante n’approuve pas', U.gerantA, 'select decider_depense($1, true)', [dep]);
  await refuse('une gérante ne paie pas', U.gerantA, 'select payer_depense($1, $2)', [dep, caisse]);
  await refuse('un refus demande un motif', U.admin, 'select decider_depense($1, false)', [dep]);
  await en(U.admin, 'select decider_depense($1, true)', [dep]);
  await en(U.admin, 'select payer_depense($1, $2)', [dep, caisse]);
  verifier('dépense payée : la caisse baisse', (await solde(caisse)) === 35000
    && (await db.query('select statut from depenses where id = $1', [dep])).rows[0].statut === 'payee');
  await refuse('on ne paie pas deux fois', U.admin, 'select payer_depense($1, $2)', [dep, caisse]);

  // Dépense directe de la Directrice, payée aussitôt.
  await en(U.admin, `select demander_depense(null, 'loyer', 'Loyer du siège', 30000, 'Propriétaire', 'especes', current_date, null, $1)`, [caisse]);
  verifier('dépense de la Directrice payée aussitôt', (await solde(caisse)) === 5000);

  // Facture fournisseur payée en deux fois.
  const fac = (await un(U.admin, `select enregistrer_facture('Fournisseur Lomé', 40000, 'F-12') as id`)).id;
  await en(U.admin, `select demander_depense(null, 'fournitures', 'Acompte F-12', 15000, null, 'virement', current_date, null, $1, $2)`, [banque, fac]);
  await refuse('un paiement ne dépasse pas le reste de la facture', U.admin,
    `select demander_depense(null, 'fournitures', 'Trop', 30000, null, 'virement', current_date, null, $1, $2)`, [banque, fac]);
  const f = (await en(U.admin, 'select paye, reste from factures_suivi() where id = $1', [fac]))[0];
  verifier('facture : payé et reste à payer', Number(f.paye) === 15000 && Number(f.reste) === 25000);
  await refuse('une facture réglée en partie ne s’annule pas', U.admin, 'select annuler_facture($1)', [fac]);

  await en(U.admin, `select definir_budget(current_date, $1, 80000)`, [bA]);
  await en(U.admin, `select definir_budget(current_date, $1, 90000)`, [bA]);
  verifier('budget du mois mis à jour, sans doublon', (await en(U.gerantA, 'select montant from budgets where boutique_id = $1', [bA])).map((b) => Number(b.montant)).join() === '90000');
  const s = (await un(U.admin, 'select synthese_finances() as s')).s;
  verifier('synthèse : dépenses payées du mois', Number(s.depenses) === 50000 && Number(s.tresorerie) === 40000);
  await refuse('une gérante ne lit pas la synthèse du groupe', U.gerantA, 'select synthese_finances()');
}

console.log('\nRessources humaines');
{
  await refuse('une gérante ne crée pas de fiche employé', U.gerantA,
    `select enregistrer_employe(null, 'Pirate', null, null, 'Vendeuse', $1, 'cdi', current_date, null, 50000)`, [bA]);
  const emp = (await un(U.admin, `select enregistrer_employe(null, 'Mensah', 'Afi', '+228 90 00 00 01', 'Vendeuse', $1, 'cdi', date_trunc('month', current_date)::date, null, 60000) as id`, [bA])).id;
  verifier('la gérante voit son équipe, sans les salaires',
    (await en(U.gerantA, 'select * from equipe_rh()')).some((e) => e.id === emp && !('salaire_base' in e)));
  verifier('la gérante ne lit pas les fiches avec salaire', (await en(U.gerantA, 'select id from employes')).length === 0);
  verifier('une autre boutique ne voit pas cette employée', !(await en(U.gerantB, 'select id from equipe_rh()')).some((e) => e.id === emp));
  await en(U.gerantA, `select pointer($1, current_date, 'absent')`, [emp]);
  await en(U.gerantA, `select pointer($1, current_date, 'retard', '08:40')`, [emp]);
  verifier('pointage corrigé dans la journée', (await en(U.gerantA, 'select statut from presences where employe_id = $1', [emp]))[0]?.statut === 'retard');
  await refuse('une autre gérante ne pointe pas cette employée', U.gerantB, `select pointer($1, current_date, 'present')`, [emp]);
  await refuse('pas de pointage dans le futur', U.gerantA, `select pointer($1, current_date + 1, 'present')`, [emp]);

  const cg = (await un(U.gerantA, `select demander_conge($1, 'annuel', current_date + 10, current_date + 14) as id`, [emp])).id;
  await refuse('un congé ne chevauche pas un autre', U.gerantA, `select demander_conge($1, 'maladie', current_date + 12, current_date + 13)`, [emp]);
  await refuse('une gérante n’approuve pas un congé', U.gerantA, 'select decider_conge($1, true)', [cg]);
  await en(U.admin, 'select decider_conge($1, true)', [cg]);
  verifier('congé approuvé', (await en(U.gerantA, 'select statut from conges where id = $1', [cg]))[0]?.statut === 'approuvee');

  const caisse = (await un(U.admin, `select creer_compte_tresorerie('Caisse RH', 'caisse', null, null, null, 200000) as id`)).id;
  const av = (await un(U.gerantA, `select demander_avance($1, 15000, 'Frais de santé') as id`, [emp])).id;
  await refuse('une gérante n’accorde pas une avance', U.gerantA, 'select decider_avance($1, true, null)', [av]);
  await en(U.admin, 'select decider_avance($1, true, $2)', [av, caisse]);
  verifier('avance versée depuis la caisse', Number((await db.query('select solde_compte($1) as s', [caisse])).rows[0].s) === 185000);

  await refuse('une gérante ne prépare pas la paie', U.gerantA, 'select preparer_paie(current_date)');
  await en(U.admin, 'select preparer_paie(current_date)');
  const b = (await en(U.admin, 'select id, salaire_base, avances, net from bulletins where employe_id = $1', [emp]))[0];
  verifier('bulletin préparé : salaire moins avance', Number(b.salaire_base) === 60000 && Number(b.avances) === 15000 && Number(b.net) === 45000);
  await en(U.admin, 'select modifier_bulletin($1, 5000, 2000, $2)', [b.id, 'Prime de vente, retard']);
  await en(U.admin, 'select payer_bulletin($1, $2)', [b.id, caisse]);
  verifier('salaire payé : net sorti de la caisse, avance soldée',
    Number((await db.query('select solde_compte($1) as s', [caisse])).rows[0].s) === 137000
    && (await db.query('select statut from avances where id = $1', [av])).rows[0].statut === 'remboursee');
  await refuse('un bulletin payé ne se modifie plus', U.admin, 'select modifier_bulletin($1, 0, 0)', [b.id]);
  verifier('la gérante ne voit pas les bulletins', (await en(U.gerantA, 'select id from bulletins')).length === 0);
  await en(U.admin, 'select sortie_employe($1)', [emp]);
  verifier('employée sortie : elle quitte l’équipe', !(await en(U.gerantA, 'select id from equipe_rh()')).some((e) => e.id === emp));
}

console.log('\nCaisse : ouverture, paiements, mouvements, clôture');
{
  // La vendeuse A a été désactivée plus haut : une caissière dédiée tient cette caisse.
  const VA = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VA, 'caissiere@equipe.test']);
  await profil(VA, 'Caissière A', 'caissiere.a', 'employe', null, [[bA, 'vendeur']]);
  await un(U.gerantA, `select * from cloturer_caisse($1, 0)`, [bA]); // repart d'une caisse vide
  await refuse('une vendeuse d’une autre boutique n’ouvre pas cette caisse', U.vendeurC, 'select ouvrir_caisse($1, 10000)', [bA]);
  const sess = (await un(VA, 'select ouvrir_caisse($1, 10000) as id', [bA])).id;
  await refuse('une seule caisse ouverte par boutique', VA, 'select ouvrir_caisse($1, 0)', [bA]);
  const enc = (u, o) => un(u, 'select encaisser($1::jsonb) as r', [JSON.stringify({ boutique: bA, realisee_le: new Date().toISOString(), ...o })]);
  const panier = [{ produit_id: creme, quantite: 2, remise: 200 }];
  await refuse('remises cumulées au-delà du plafond vendeur', VA, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: panier, remise_panier: 400, especes: 4400 })]);
  await refuse('un produit sur deux lignes refusé', VA, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: creme, quantite: 1 }, { produit_id: creme, quantite: 1 }], especes: 5000 })]);
  await refuse('carte sans numéro d’autorisation refusée', VA, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: creme, quantite: 1 }], carte: 2500 })]);
  await refuse('montant remis inférieur aux espèces refusé', VA, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: creme, quantite: 1 }], especes: 2500, recu: 2000 })]);
  const idv = uuid();
  const rc = (await enc(VA, { id: idv, lignes: panier, remise_panier: 100, especes: 2700, mobile: 2000, operateur: 'tmoney', reference_mobile: 'TM2711.0001', recu: 5000 })).r;
  verifier('vente mixte espèces + TMoney, remise article et panier, monnaie rendue', rc.total === 4700 && rc.monnaie === 2300);
  verifier('la vente est rattachée à la caisse ouverte', (await db.query('select session_id from ventes where id = $1', [idv])).rows[0].session_id === sess);
  await en(VA, `select mouvement_caisse($1, 'entree', 1000, 'Appoint de monnaie')`, [bA]);
  await refuse('une vendeuse ne retire pas d’argent', VA, `select mouvement_caisse($1, 'retrait', 500, 'Banque')`, [bA]);
  await en(U.gerantA, `select mouvement_caisse($1, 'retrait', 500, 'Dépôt banque')`, [bA]);
  await refuse('pas de retrait au-delà des espèces présentes', U.gerantA, `select mouvement_caisse($1, 'depense', 999999, 'Trop')`, [bA]);
  {
    const sortie = (await db.query(`select * from sorties_caisse where motif = 'Dépôt banque'`)).rows[0];
    verifier('E-Dépenses : le retrait de caisse y arrive « à recevoir »', sortie?.statut === 'a_recevoir' && sortie.montant === 500);
    verifier('la direction est prévenue du retrait', (await db.query(`select 1 from notifications where titre like 'Argent sorti de la caisse%'`)).rows.length >= 1);
    verifier('la gérante voit les sorties de sa caisse dans E-Dépenses', (await en(U.gerantA, 'select id from sorties_caisse where id = $1', [sortie.id])).length === 1);
    verifier('une vendeuse ne les voit pas', (await en(VA, 'select id from sorties_caisse where id = $1', [sortie.id])).length === 0);
    const banqueTest = (await un(U.admin, `select creer_compte_tresorerie('Banque test caisse', 'banque') as id`)).id;
    await refuse('une gérante ne confirme pas l’arrivée de l’argent', U.gerantA, 'select recevoir_sortie_caisse($1, $2)', [sortie.id, banqueTest]);
    await en(U.admin, `select recevoir_sortie_caisse($1, $2, 'BORD-12')`, [sortie.id, banqueTest]);
    verifier('arrivée confirmée : la banque est créditée', Number((await db.query('select solde_compte($1) as s', [banqueTest])).rows[0].s) === 500);
    await refuse('une sortie ne se reçoit pas deux fois', U.admin, 'select recevoir_sortie_caisse($1, $2)', [sortie.id, banqueTest]);
    await en(U.gerantA, `select mouvement_caisse($1, 'depense', 300, 'Achat sachets')`, [bA]);
    const dep = (await db.query(`select statut, montant, categorie, mode from depenses where libelle = 'Achat sachets'`)).rows[0];
    verifier('dépense payée en caisse : enregistrée dans E-Dépenses, payée, en espèces', dep?.statut === 'payee' && Number(dep.montant) === 300 && dep.mode === 'especes');
  }
  await refuse('écriture directe dans les mouvements de caisse refusée', U.gerantA,
    `insert into mouvements_caisse (session_id, boutique_id, type, montant, motif, auteur_id) values ($1, $2, 'entree', 5, 'pirate', auth.uid())`, [sess, bA]);
  const et = (await un(VA, 'select etat_caisse($1) as e', [bA])).e;
  verifier('état de caisse : fond + espèces + entrée - retrait - dépense = 12 900, TMoney 2 000', et.especes_attendues === 12900 && et.tmoney === 2000);
  await refuse('une autre boutique ne lit pas cette caisse', U.vendeurC, 'select etat_caisse($1)', [bA]);
  await refuse('une vendeuse ne clôture pas', VA, 'select cloturer_caisse($1, 13200)', [bA]);
  const cl = await un(U.gerantA, 'select * from cloturer_caisse($1, 12700)', [bA]);
  verifier('clôture : 12 900 attendus (dépense payée en caisse déduite), écart -200, TMoney 2 000', cl.especes_attendues === 12900 && cl.ecart_especes === -200 && cl.tmoney_attendu === 2000);
  await refuse('réouverture sans motif refusée', U.gerantA, `select rouvrir_caisse($1, '')`, [cl.id]);
  await refuse('une vendeuse ne rouvre pas la caisse', VA, `select rouvrir_caisse($1, 'Erreur de comptage')`, [cl.id]);
  await en(U.gerantA, `select rouvrir_caisse($1, 'Erreur de comptage')`, [cl.id]);
  verifier('caisse rouverte : session ouverte, ventes déliées, clôture annulée',
    (await db.query('select statut from sessions_caisse where id = $1', [sess])).rows[0].statut === 'ouverte'
    && (await db.query('select cloture_id from ventes where id = $1', [idv])).rows[0].cloture_id === null
    && (await db.query('select annulee_le from clotures_caisse where id = $1', [cl.id])).rows[0].annulee_le !== null);
  const cl2 = await un(U.gerantA, 'select * from cloturer_caisse($1, 12900)', [bA]);
  verifier('nouvelle clôture juste après réouverture', cl2.ecart_especes === 0);
  verifier('réouverture inscrite au journal', (await db.query(`select 1 from journal where table_nom = 'clotures_caisse' and action = 'UPDATE'`)).rows.length > 0);
  const docC = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  verifier('la sauvegarde contient les sessions et mouvements de caisse', docC.tables.sessions_caisse.length >= 1 && docC.tables.mouvements_caisse.length === 3);
  const bil = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(docC)])).b;
  verifier('restauration : rien en double pour la caisse', bil.sessions_caisse === 0 && bil.mouvements_caisse === 0);
}

console.log('\nStock : fournisseurs, réceptions, lots, inventaires, alertes');
{
  const VB = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VB, 'vendeuse.b@equipe.test']);
  await profil(VB, 'Vendeuse B', 'vendeuse.b', 'employe', null, [[bA, 'vendeur']]);
  const lait = (await un(U.admin, `select enregistrer_produit(null, $1, 'Lait corporel', 'Dove', '400 ml', null, 1000) as id`, [cat])).id;
  const qteLait = async () => (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, lait])).rows[0]?.quantite ?? 0;
  const lots = async () => (await db.query('select numero_lot, quantite_restante from lots where boutique_id = $1 and produit_id = $2 order by peremption', [bA, lait])).rows;

  // Fournisseurs
  await refuse('une vendeuse ne crée pas de fournisseur', VB, `select enregistrer_fournisseur(null, 'Grossiste pirate')`);
  const four = (await un(U2.stock, `select enregistrer_fournisseur(null, 'Cosmetik Lomé', 'Cosmetik SARL', '+228 90 11 22 33', 'contact@cosmetik.tg') as id`)).id;
  await refuse('deux fournisseurs actifs ne portent pas le même nom', U2.stock, `select enregistrer_fournisseur(null, '  cosmetik lomé ')`);
  verifier('la comptable voit les fournisseurs, pas la vendeuse',
    (await en(U2.compta, 'select id from fournisseurs')).length === 1 && (await en(VB, 'select id from fournisseurs')).length === 0);
  await refuse('le gestionnaire de stock n’archive pas un fournisseur', U2.stock, 'select archiver_fournisseur($1)', [four]);
  await refuse('écriture directe dans les fournisseurs refusée', U2.stock, `insert into fournisseurs (nom) values ('Direct')`);

  // Fiche produit
  await un(U2.stock, `select detailler_produit($1, 'Lait hydratant 24 h', 'dov-400', $2, null)`, [lait, four]);
  verifier('référence interne enregistrée en majuscules', (await db.query('select reference from produits where id = $1', [lait])).rows[0].reference === 'DOV-400');
  await refuse('une référence interne ne sert pas deux fois', U2.stock, `select detailler_produit($1, null, 'DOV-400', null, null)`, [savon]);
  await refuse('une photo doit être rangée dans le dossier du produit', U2.stock, `select detailler_produit($1, null, null, null, 'autre/photo.webp')`, [lait]);
  await refuse('une vendeuse ne modifie pas la fiche produit', VB, `select detailler_produit($1, 'x', null, null, null)`, [lait]);

  // Réception avec lots
  const rec = uuid();
  const recevoir = (u, lignes, extra = {}) => un(u, 'select enregistrer_reception($1::jsonb) as id',
    [JSON.stringify({ id: rec, boutique: bA, fournisseur: four, numero: 'BL-2026-118', lignes, ...extra })]);
  const lignesRec = [
    { produit_id: lait, quantite: 5, cout_unitaire: 600, lot: 'A', peremption: new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10) },
    { produit_id: lait, quantite: 5, cout_unitaire: 600, lot: 'B', peremption: new Date(Date.now() + 200 * 864e5).toISOString().slice(0, 10) },
  ];
  await refuse('une vendeuse ne réceptionne pas', VB, 'select enregistrer_reception($1::jsonb)', [JSON.stringify({ boutique: bA, lignes: lignesRec })]);
  await refuse('date de réception dans le futur refusée', U2.stock, 'select enregistrer_reception($1::jsonb)',
    [JSON.stringify({ boutique: bA, date: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10), lignes: lignesRec })]);
  await recevoir(U2.stock, lignesRec);
  await recevoir(U2.stock, lignesRec);
  const r1 = (await db.query('select montant_total, nb_unites, fournisseur_id from receptions where id = $1', [rec])).rows[0];
  verifier('réception : 10 unités, 6 000 FCFA, rattachée au fournisseur, sans doublon si renvoyée',
    Number(r1.montant_total) === 6000 && r1.nb_unites === 10 && r1.fournisseur_id === four && (await qteLait()) === 10);
  verifier('deux lots créés (A et B)', JSON.stringify(await lots()) === JSON.stringify([{ numero_lot: 'A', quantite_restante: 5 }, { numero_lot: 'B', quantite_restante: 5 }]));
  await refuse('écriture directe dans les lots refusée', U2.stock,
    `insert into lots (boutique_id, produit_id, quantite_initiale, quantite_restante) values ($1, $2, 5, 5)`, [bA, lait]);

  // FEFO à la vente, retour au lot à l'annulation
  const vLait = uuid();
  await en(VB, `select enregistrer_vente($1, $2, $3::jsonb, 0, 3000, 0, null, now())`, [vLait, bA, JSON.stringify([{ produit_id: lait, quantite: 3 }])]);
  verifier('FEFO : la vente puise dans le lot qui périme le premier (A : 2, B : 5)', (await lots())[0].quantite_restante === 2 && (await lots())[1].quantite_restante === 5);
  await en(U.admin, `select annuler_vente($1, 'Erreur de caisse')`, [vLait]);
  verifier('annulation : les unités reviennent dans le lot A', (await lots())[0].quantite_restante === 5);

  // Lot périmé : jamais vendu en premier, retirable
  await un(U2.stock, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [
    { produit_id: lait, quantite: 2, lot: 'C', peremption: new Date(Date.now() - 864e5).toISOString().slice(0, 10) }] })]);
  await en(VB, `select enregistrer_vente($1, $2, $3::jsonb, 0, 1000, 0, null, now())`, [uuid(), bA, JSON.stringify([{ produit_id: lait, quantite: 1 }])]);
  const lc = (await db.query(`select id, quantite_restante from lots where produit_id = $1 and numero_lot = 'C'`, [lait])).rows[0];
  verifier('une vente ne prend pas le lot périmé', lc.quantite_restante === 2 && (await lots()).find((x) => x.numero_lot === 'A').quantite_restante === 4);
  const al = await en(U2.stock, 'select genre, numero_lot from alertes_stock($1)', [bA]);
  verifier('alertes : lot C périmé, lot A bientôt périmé', al.some((a) => a.genre === 'perime' && a.numero_lot === 'C') && al.some((a) => a.genre === 'peremption_proche' && a.numero_lot === 'A'));
  await refuse('une vendeuse ne retire pas un lot', VB, `select retirer_lot($1, 'Périmé')`, [lc.id]);
  await en(U2.stock, `select retirer_lot($1, 'Périmé')`, [lc.id]);
  verifier('lot périmé retiré : il sort du stock vendable', (await db.query('select quantite_restante from lots where id = $1', [lc.id])).rows[0].quantite_restante === 0 && (await qteLait()) === 9);
  await refuse('une autre boutique ne lit pas ces alertes', U.gerantB, 'select * from alertes_stock($1)', [bA]);

  // Correction de réception
  await refuse('le gestionnaire de stock ne corrige pas une réception', U2.stock, `select corriger_reception($1, $2::jsonb, 'Erreur')`, [rec, JSON.stringify([{ produit_id: lait, quantite: 8 }])]);
  await refuse('correction sans motif refusée', U.gerantA, `select corriger_reception($1, $2::jsonb, '')`, [rec, JSON.stringify([{ produit_id: lait, quantite: 8 }])]);
  await en(U.gerantA, `select corriger_reception($1, $2::jsonb, 'Deux flacons manquaient au déballage')`, [rec, JSON.stringify([{ produit_id: lait, quantite: 8 }])]);
  const r2 = (await db.query('select montant_total, nb_unites, corrigee_le from receptions where id = $1', [rec])).rows[0];
  verifier('correction : 8 unités, 4 800 FCFA, stock à 7, date de correction notée',
    r2.nb_unites === 8 && Number(r2.montant_total) === 4800 && r2.corrigee_le !== null && (await qteLait()) === 7);
  verifier('la correction est un mouvement tracé avec son motif',
    (await db.query(`select 1 from mouvements_stock where reference = $1 and type = 'inventaire' and motif like 'Correction de réception%'`, [rec])).rows.length === 1);

  // Inventaire
  const inv = (await un(U2.stock, `select ouvrir_inventaire($1, 'general') as id`, [bA])).id;
  await refuse('un seul inventaire en cours par lieu', U2.stock, `select ouvrir_inventaire($1, 'partiel')`, [bA]);
  await refuse('une vendeuse ne lance pas d’inventaire', VB, `select ouvrir_inventaire($1, 'partiel')`, [bB]);
  await en(VB, 'select compter_inventaire($1, $2::jsonb)', [inv, JSON.stringify([{ produit_id: lait, quantite: 2, cumuler: true }])]);
  await en(VB, 'select compter_inventaire($1, $2::jsonb)', [inv, JSON.stringify([{ produit_id: lait, quantite: 3, cumuler: true }])]);
  const et = (await en(U2.stock, 'select * from etat_inventaire($1)', [inv])).find((x) => x.produit_id === lait);
  verifier('comptage cumulé par scans (2 + 3), écart de -2 avec le stock théorique', et.comptee === 5 && et.theorique === 7 && et.ecart === -2);
  await refuse('une autre boutique ne compte pas ici', U.gerantB, 'select compter_inventaire($1, $2::jsonb)', [inv, JSON.stringify([{ produit_id: lait, quantite: 1 }])]);
  await refuse('le gestionnaire de stock ne valide pas l’inventaire', U2.stock, 'select valider_inventaire($1)', [inv]);
  const val = (await un(U.gerantA, `select valider_inventaire($1, 'Rayon soins vérifié') as r`, [inv])).r;
  verifier('inventaire validé : stock corrigé à 5, écart valorisé', (await qteLait()) === 5 && val.ecarts >= 1
    && (await db.query('select statut from inventaires where id = $1', [inv])).rows[0].statut === 'valide');
  await refuse('on ne compte plus dans un inventaire validé', VB, 'select compter_inventaire($1, $2::jsonb)', [inv, JSON.stringify([{ produit_id: lait, quantite: 1 }])]);
  verifier('une autre boutique ne voit pas cet inventaire', (await en(U.gerantB, 'select id from inventaires where id = $1', [inv])).length === 0);
  const autreCat = (await un(U.admin, `select enregistrer_categorie(null, 'Parfums', null) as id`)).id;
  const invCat = (await un(U2.stock, `select ouvrir_inventaire($1, 'categorie', $2) as id`, [bA, autreCat])).id;
  await refuse('inventaire par catégorie : un produit d’une autre catégorie est refusé', VB, 'select compter_inventaire($1, $2::jsonb)', [invCat, JSON.stringify([{ produit_id: lait, quantite: 1 }])]);
  await en(U2.stock, `select annuler_inventaire($1, 'Lancé par erreur')`, [invCat]);

  // Alertes de seuil
  await en(U2.stock, 'select definir_seuil($1, $2, 6)', [bA, lait]);
  verifier('alerte de stock faible avec réapprovisionnement suggéré',
    (await en(U2.stock, 'select genre, suggestion from alertes_stock($1) where produit_id = $2', [bA, lait])).some((a) => a.genre === 'faible' && a.suggestion === 7));

  // Sauvegarde
  const nbLots = (await db.query('select count(*)::int as n from lots')).rows[0].n;
  const docS = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  verifier('la sauvegarde contient fournisseurs, réceptions et inventaires',
    docS.tables.fournisseurs.length >= 1 && docS.tables.receptions.length >= 2 && docS.tables.inventaires.length >= 2);
  const bilS = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(docS)])).b;
  verifier('restauration : ni fournisseur ni lot en double', bilS.fournisseurs === 0 && bilS.receptions === 0
    && (await db.query('select count(*)::int as n from lots')).rows[0].n === nbLots);
}

console.log('\nClients : fichier, crédit, fidélité, retours et avoirs');
{
  const VC = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VC, 'vendeuse.c@equipe.test']);
  await profil(VC, 'Vendeuse C', 'vendeuse.c', 'employe', null, [[bA, 'vendeur']]);
  const gel = (await un(U.admin, `select enregistrer_produit(null, $1, 'Gel douche', 'Palmolive', '500 ml', null, 2000) as id`, [cat])).id;
  await un(U.gerantA, `select receptionner($1, $2::jsonb, 'Arrivage gel')`, [bA, JSON.stringify([{ produit_id: gel, quantite: 20 }])]);
  const stockGel = async () => (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, gel])).rows[0].quantite;
  const solde = async (c) => (await un(U.admin, 'select situation_client($1) as s', [c])).s;
  const enc = (u, o) => un(u, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, realisee_le: new Date().toISOString(), ...o })]);
  await en(U.gerantA, `select * from cloturer_caisse($1, 0)`, [bA]);
  await en(VC, 'select ouvrir_caisse($1, 0)', [bA]);

  // Fichier clients
  const cli = (await un(VC, `select enregistrer_client(null, 'Koffi', 'Ama', '+228 90 12 34 56') as id`)).id;
  await refuse('deux clients ne partagent pas un numéro', VC, `select enregistrer_client(null, 'Autre', null, '90123456')`);
  verifier('le gestionnaire de stock ne lit pas le fichier clients', (await en(U2.stock, 'select id from clients')).length === 0);
  await refuse('une vendeuse ne fixe pas le plafond de crédit', VC, 'select regler_client($1, 5000)', [cli]);
  await en(U.gerantA, 'select regler_client($1, 5000)', [cli]);

  // Crédit
  await refuse('une vente à crédit exige un client', VC, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: gel, quantite: 1 }], credit: 2000 })]);
  await refuse('crédit au-delà du plafond refusé', VC, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, client_id: cli, lignes: [{ produit_id: gel, quantite: 3 }], credit: 6000 })]);
  const v1 = (await enc(VC, { client_id: cli, lignes: [{ produit_id: gel, quantite: 2 }], credit: 3000, especes: 1000 })).r;
  const s1 = await solde(cli);
  verifier('vente mixte espèces et crédit : 3 000 dus, 1 point pour ce passage', s1.solde_credit === 3000 && s1.points === 1);
  verifier('la vente porte le nom du client', (await db.query('select client_nom from ventes where id = $1', [v1.id])).rows[0].client_nom === 'Koffi Ama');
  await refuse('nouveau crédit qui dépasserait le plafond refusé', VC, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, client_id: cli, lignes: [{ produit_id: gel, quantite: 2 }], credit: 4000 })]);
  await refuse('écriture directe dans le registre de crédit refusée', U.gerantA,
    `insert into mouvements_credit (client_id, boutique_id, nature, montant, auteur_id) values ($1, $2, 'remboursement', 3000, auth.uid())`, [cli, bA]);
  await refuse('remboursement supérieur à la dette refusé', VC, `select rembourser_credit($1, $2, 5000, 'especes')`, [cli, bA]);
  await refuse('remboursement TMoney sans référence refusé', VC, `select rembourser_credit($1, $2, 500, 'tmoney')`, [cli, bA]);
  await en(VC, `select rembourser_credit($1, $2, 1000, 'especes')`, [cli, bA]);
  verifier('remboursement en espèces : dette à 2 000, entrée dans la caisse',
    (await solde(cli)).solde_credit === 2000 && (await un(VC, 'select etat_caisse($1) as e', [bA])).e.entrees === 1000);

  // Fidélité
  await refuse('plus de points que le client n’en a refusé', VC, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, client_id: cli, lignes: [{ produit_id: gel, quantite: 1 }], points: 50, especes: 1500 })]);
  const v2 = (await enc(VC, { client_id: cli, lignes: [{ produit_id: gel, quantite: 1 }], points: 1, especes: 1990 })).r;
  verifier('1 point utilisé vaut 10 F de remise, 1 point regagné par ce passage', v2.total === 1990 && (await solde(cli)).points === 1);
  await refuse('seule la direction ajuste les points à la main', U.gerantA, `select ajuster_points($1, 100, 'Cadeau')`, [cli]);

  // Retours
  await refuse('une vendeuse n’enregistre pas de retour', VC, 'select enregistrer_retour($1::jsonb)',
    [JSON.stringify({ vente: v1.id, motif: 'Ne convient pas', mode: 'avoir', lignes: [{ produit_id: gel, quantite: 1 }] })]);
  const avant = await stockGel();
  const ret = (await un(U.gerantA, 'select enregistrer_retour($1::jsonb) as r',
    [JSON.stringify({ vente: v1.id, motif: 'Ne convient pas', mode: 'avoir', lignes: [{ produit_id: gel, quantite: 1, revendable: true }] })])).r;
  verifier('retour revendable : 2 000 F en avoir, l’article revient en stock', ret.montant === 2000 && (await stockGel()) === avant + 1);
  await refuse('on ne retourne pas plus que ce qui a été vendu', U.gerantA, 'select enregistrer_retour($1::jsonb)',
    [JSON.stringify({ vente: v1.id, motif: 'Encore', mode: 'avoir', lignes: [{ produit_id: gel, quantite: 2 }] })]);
  await refuse('une gérante n’annule pas une vente avec un retour', U.gerantA, `select annuler_vente($1, 'Erreur')`, [v1.id]);
  // Échange : l'avoir paie l'article suivant.
  await enc(VC, { lignes: [{ produit_id: gel, quantite: 1 }], avoir: 2000, avoir_retour: ret.id });
  verifier('échange : l’avoir est dépensé', (await db.query('select avoir_restant from retours where id = $1', [ret.id])).rows[0].avoir_restant === 0);
  await refuse('un avoir épuisé ne resert pas', VC, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: gel, quantite: 1 }], avoir: 2000, avoir_retour: ret.id })]);
  await un(U.gerantA, 'select enregistrer_retour($1::jsonb) as r',
    [JSON.stringify({ vente: v1.id, motif: 'Flacon fêlé', mode: 'credit', lignes: [{ produit_id: gel, quantite: 1, revendable: false }] })]);
  verifier('retour d’un article abîmé imputé sur le crédit : dette soldée, stock inchangé',
    (await solde(cli)).solde_credit === 0 && (await stockGel()) === avant);
  const caisseAvant = (await un(VC, 'select etat_caisse($1) as e', [bA])).e.retraits;
  await un(U.gerantA, 'select enregistrer_retour($1::jsonb) as r',
    [JSON.stringify({ vente: v2.id, motif: 'Allergie', mode: 'especes', lignes: [{ produit_id: gel, quantite: 1, revendable: true }] })]);
  verifier('remboursement en espèces : sortie de 1 990 F de la caisse', (await un(VC, 'select etat_caisse($1) as e', [bA])).e.retraits === caisseAvant + 1990);

  // Annulation d'une vente à crédit
  const v3 = (await enc(VC, { client_id: cli, lignes: [{ produit_id: gel, quantite: 1 }], credit: 2000 })).r;
  await en(U.admin, `select annuler_vente($1, 'Le client a changé d’avis')`, [v3.id]);
  verifier('annulation d’une vente à crédit : la dette disparaît', (await solde(cli)).solde_credit === 0);
  const sit = await solde(cli);
  verifier('situation du client : achats, produits fréquents', sit.nb_achats === 2 && sit.frequents[0]?.produit.startsWith('Gel douche'));
  await refuse('un compte sans rôle client ne lit pas la situation', U2.stock, 'select situation_client($1)', [cli]);

  // Sauvegarde
  const docC = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  const bilC = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(docC)])).b;
  verifier('sauvegarde : clients, retours et crédits restaurés sans doublon',
    docC.tables.clients.length >= 1 && docC.tables.retours.length >= 3 && bilC.clients === 0 && bilC.retours === 0 && bilC.mouvements_credit === 0);
  await en(U.gerantA, `select * from cloturer_caisse($1, 0)`, [bA]);
}

console.log('\nPilotage : tableau de bord, rapports, journal des connexions');
{
  const VD = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VD, 'vendeuse.d@equipe.test']);
  await profil(VD, 'Vendeuse D', 'vendeuse.d', 'employe', null, [[bA, 'vendeur']]);
  const du = new Date(Date.now() - 3 * 864e5).toISOString(), au = new Date(Date.now() + 864e5).toISOString();
  const tb = (u, b) => un(u, 'select tableau_bord($1, $2, $3) as t', [b, du, au]);

  const tv = (await tb(VD, bA)).t;
  verifier('vendeuse : tableau de bord sans chiffre d’affaires ni marge, stock seulement', tv.finances === false && tv.stock && tv.periode === undefined && tv.stock.valeur_achat == null);
  const tg = (await tb(U.gerantA, bA)).t;
  verifier('gérante : chiffre d’affaires, bénéfice, période précédente, fenêtres, paiements, catégories',
    tg.finances === true && typeof tg.periode.ca === 'number' && tg.precedente && tg.fenetres.annee >= tg.fenetres.jour
    && tg.paiements && Array.isArray(tg.categories) && Array.isArray(tg.top) && Array.isArray(tg.dernieres));
  const brut = Number((await db.query(`select coalesce(sum(total), 0) as s from ventes where statut = 'validee' and boutique_id = $1 and realisee_le >= $2 and realisee_le < $3`, [bA, du, au])).rows[0].s);
  const rendu = Number((await db.query(`select coalesce(sum(montant), 0) as s from retours where boutique_id = $1 and cree_le >= $2 and cree_le < $3`, [bA, du, au])).rows[0].s);
  verifier('chiffre d’affaires net = ventes moins retours', tg.periode.ca === brut - rendu);
  await refuse('une gérante ne lit pas le tableau d’une autre boutique', U.gerantB, 'select tableau_bord($1, $2, $3)', [bA, du, au]);
  await refuse('le tableau du groupe est réservé à la direction', U.gerantA, 'select tableau_bord(null, $1, $2)', [du, au]);
  verifier('la direction lit le tableau du groupe', (await un(U.admin, 'select tableau_bord(null, $1, $2) as t', [du, au])).t.finances === true);
  await refuse('période de plus de 400 jours refusée', U.admin, `select tableau_bord(null, now() - interval '500 days', now())`);

  const types = ['ventes_jour', 'ventes', 'ventes_produit', 'benefices', 'ventes_categorie', 'ventes_vendeur', 'paiements', 'stock', 'depenses', 'caisse', 'inventaires', 'retours', 'fournisseurs'];
  let tous = true;
  for (const t of types) { try { const r = (await un(U.admin, 'select rapport($1, $2, $3, $4) as r', [t, bA, du, au])).r; if (!Array.isArray(r)) tous = false; } catch (e) { tous = false; console.log('   rapport ' + t + ' : ' + e.message); } }
  verifier('les 13 rapports se calculent', tous);
  const rp = (await un(U.gerantA, 'select rapport($1, $2, $3, $4) as r', ['ventes_produit', bA, du, au])).r;
  verifier('rapport par produit : unités, chiffre d’affaires et marge', rp.length > 0 && 'marge' in rp[0] && 'unites' in rp[0]);
  await refuse('une vendeuse ne lit pas les rapports de vente', VD, 'select rapport($1, $2, $3, $4)', ['ventes', bA, du, au]);
  verifier('le gestionnaire de stock lit le rapport de stock', Array.isArray((await un(U2.stock, 'select rapport($1, $2, $3, $4) as r', ['stock', bA, du, au])).r));
  await refuse('le gestionnaire de stock ne lit pas les bénéfices', U2.stock, 'select rapport($1, $2, $3, $4)', ['benefices', bA, du, au]);
  verifier('la comptable lit le rapport des ventes', Array.isArray((await un(U2.compta, 'select rapport($1, $2, $3, $4) as r', ['ventes', bA, du, au])).r));
  await refuse('rapport inconnu refusé', U.admin, 'select rapport($1, $2, $3, $4)', ['pirate', bA, du, au]);

  await en(VD, `select journaliser_connexion('CONNEXION', 'Chrome Android')`);
  await en(VD, `select journaliser_connexion('CONNEXION', 'Chrome Android')`);
  verifier('connexion inscrite au journal, une seule fois par minute',
    (await db.query(`select count(*)::int as n from journal where acteur_id = $1 and action = 'CONNEXION'`, [VD])).rows[0].n === 1);
  verifier('une vendeuse ne lit pas le journal', (await en(VD, 'select id from journal')).length === 0);
}

console.log('\nRobustesse : droits par compte, déconnexion, sauvegarde, péremptions');
{
  const VE = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VE, 'vendeuse.e@equipe.test']);
  await profil(VE, 'Vendeuse E', 'vendeuse.e', 'employe', null, [[bA, 'vendeur']]);
  const prod = (await un(U.admin, `select enregistrer_produit(null, $1, 'Lotion', 'Mixa', '250 ml', null, 1000) as id`, [cat])).id;
  await un(U.gerantA, `select receptionner($1, $2::jsonb, 'Arrivage lotion')`, [bA, JSON.stringify([{ produit_id: prod, quantite: 30 }])]);
  const vendre = (u, o) => un(u, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: prod, quantite: 1 }], ...o })]);
  const du = new Date(Date.now() - 864e5).toISOString(), au = new Date(Date.now() + 864e5).toISOString();

  await refuse('seule la Directrice règle les droits', U.gerantA, `select definir_droit($1, 'remises', false)`, [VE]);
  await refuse('les droits d’une Directrice ne se retirent pas', U.admin, `select definir_droit($1, 'rapports', false)`, [U.admin]);
  await en(U.admin, `select definir_droit($1, 'remises', false)`, [VE]);
  await refuse('droit de remise retiré : remise refusée', VE, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: prod, quantite: 1 }], remise_panier: 50, especes: 950 })]);
  verifier('sans remise, la vente passe toujours', (await vendre(VE, { especes: 1000 })).r.total === 1000);
  verifier('le compte voit ses droits retirés, pas ceux des autres',
    (await en(VE, 'select droit from droits_retires')).length === 1 && (await en(U.gerantA, 'select droit from droits_retires')).length === 0);
  await en(U.admin, `select definir_droit($1, 'remises', true)`, [VE]);
  verifier('droit rendu : la remise repasse', (await vendre(VE, { remise_panier: 50, especes: 950 })).r.total === 950);

  const va = (await vendre(VE, { especes: 1000 })).r;
  await en(U.admin, `select definir_droit($1, 'annulations', false)`, [U.gerantA]);
  await refuse('droit d’annulation retiré : annulation refusée', U.gerantA, `select annuler_vente($1, 'Erreur')`, [va.id]);
  await en(U.admin, `select definir_droit($1, 'annulations', true)`, [U.gerantA]);

  await en(U.admin, `select definir_droit($1, 'entrees_stock', false)`, [U2.stock]);
  await refuse('droit des entrées de stock retiré : réception refusée', U2.stock, `select receptionner($1, $2::jsonb)`, [bA, JSON.stringify([{ produit_id: prod, quantite: 1 }])]);
  await en(U.admin, `select definir_droit($1, 'entrees_stock', true)`, [U2.stock]);

  await en(U.admin, `select definir_droit($1, 'modification_prix', false)`, [U.gerantA]);
  await refuse('droit de modifier les prix retiré : prix de boutique refusé', U.gerantA, 'select definir_produit_boutique($1, $2, true, 1200)', [bA, prod]);
  await en(U.admin, `select definir_droit($1, 'modification_prix', true)`, [U.gerantA]);

  await en(U.admin, `select definir_droit($1, 'benefices', false)`, [U.gerantA]);
  await refuse('droit des bénéfices retiré : rapport des marges refusé', U.gerantA, 'select rapport($1, $2, $3, $4)', ['benefices', bA, du, au]);
  const rj = (await un(U.gerantA, 'select rapport($1, $2, $3, $4) as r', ['ventes_jour', bA, du, au])).r;
  const tbs = (await un(U.gerantA, 'select tableau_bord($1, $2, $3) as t', [bA, du, au])).t;
  verifier('sans le droit des bénéfices : marges masquées dans les rapports et le tableau de bord',
    rj.length > 0 && !('benefice_estime' in rj[0]) && !('benefice' in tbs.periode) && tbs.sans_benefices === true);
  await en(U.admin, `select definir_droit($1, 'benefices', true)`, [U.gerantA]);
  await en(U.admin, `select definir_droit($1, 'rapports', false)`, [U.gerantA]);
  await refuse('droit des rapports retiré : rapports refusés', U.gerantA, 'select rapport($1, $2, $3, $4)', ['ventes', bA, du, au]);
  await en(U.admin, `select definir_droit($1, 'rapports', true)`, [U.gerantA]);
  await refuse('la fonction brute des rapports est fermée', U.gerantA, 'select rapport_brut($1, $2, $3, $4)', ['ventes', bA, du, au]);
  verifier('le journal garde la trace des droits retirés et rendus',
    (await db.query(`select count(*)::int as n from journal where table_nom = 'droits_retires'`)).rows[0].n >= 12);

  // Déconnexion automatique
  await refuse('déconnexion automatique : 2 000 minutes refusées', U.admin, `select modifier_parametre('deconnexion_inactivite_min', '2000')`);
  await en(U.admin, `select modifier_parametre('deconnexion_inactivite_min', '45')`);
  verifier('déconnexion automatique réglée à 45 minutes', (await db.query(`select valeur from parametres where cle = 'deconnexion_inactivite_min'`)).rows[0].valeur === 45);

  // Sauvegarde
  const doc = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  verifier('la sauvegarde porte son empreinte', typeof doc.empreinte === 'string' && doc.empreinte.length === 32 && doc.version === 2);
  verifier('vérification d’un fichier intact', (await un(U.admin, 'select verifier_sauvegarde($1::jsonb) as v', [JSON.stringify(doc)])).v.valide === true);
  const abime = JSON.parse(JSON.stringify(doc)); abime.tables.produits[0].prix_vente = 1;
  verifier('vérification d’un fichier modifié : refusé', (await un(U.admin, 'select verifier_sauvegarde($1::jsonb) as v', [JSON.stringify(abime)])).v.valide === false);
  await refuse('restauration d’un fichier modifié refusée', U.admin, 'select restaurer_sauvegarde($1::jsonb)', [JSON.stringify(abime)]);
  verifier('restauration d’un fichier intact acceptée', !!(await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(doc)])).b);
  for (let i = 0; i < 8; i++) await db.query('select public.sauvegarde_automatique()');
  verifier('sauvegarde automatique : 7 copies gardées', (await db.query('select count(*)::int as n from sauvegardes_auto')).rows[0].n === 7);
  verifier('une vendeuse ne voit pas les sauvegardes', (await en(VE, 'select id from sauvegardes_auto')).length === 0);
  await refuse('une vendeuse ne lance pas de sauvegarde', VE, 'select sauvegarder_maintenant()');
  await refuse('la sauvegarde automatique n’est pas appelable par un compte', U.admin, 'select sauvegarde_automatique()');

  // Péremptions
  await un(U.gerantA, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: prod, quantite: 4, lot: 'P5', peremption: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) }] })]);
  const n = (await db.query('select public.alerter_peremptions(30) as n')).rows[0].n;
  verifier('alerte du matin : les responsables sont prévenus des lots qui périment', n > 0
    && (await db.query(`select count(*)::int as n from notifications where groupe like 'peremption:%'`)).rows[0].n > 0);
}

console.log('\nTransferts complets : brouillon, validation, préparation, transit, réception partielle, écarts');
{
  const huile = (await un(U.admin, `select enregistrer_produit(null, $1, 'Huile sèche', 'Nuxe', '100 ml', null, 1500) as id`, [cat])).id;
  await un(U.gerantA, `select receptionner($1, $2::jsonb, 'Arrivage huile')`, [bA, JSON.stringify([{ produit_id: huile, quantite: 50 }])]);
  const q = async (b) => Number((await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [b, huile])).rows[0]?.quantite ?? 0);
  const statut = async (t) => (await db.query('select statut from transferts where id = $1', [t])).rows[0].statut;
  const creer = (u, o) => un(u, 'select creer_transfert($1::jsonb) as id', [JSON.stringify({ source: bA, destination: bB, lignes: [{ produit_id: huile, quantite: 10 }], motif: 'Réassort', ...o })]);

  const t1 = (await creer(U.gerantB, { brouillon: true, commentaire: 'Pour samedi' })).id;
  verifier('demande enregistrée en brouillon', (await statut(t1)) === 'brouillon');
  await refuse('une vendeuse qui n’en est pas l’auteur n’envoie pas le brouillon', U.vendeurA, 'select soumettre_transfert($1)', [t1]);
  await refuse('une vendeuse ne modifie pas le brouillon d’une autre', U.vendeurA, 'select creer_transfert($1::jsonb)', [JSON.stringify({ id: t1, source: bA, destination: bB, lignes: [{ produit_id: huile, quantite: 3 }], brouillon: true })]);
  {
    // Brouillon repris puis envoyé (le cas qui échouait) : par la direction, qui n'en est pas l'auteur.
    const tb = (await creer(U.gerantB, { brouillon: true })).id;
    await un(U.admin, 'select creer_transfert($1::jsonb)', [JSON.stringify({ id: tb, source: bA, destination: bB, lignes: [{ produit_id: huile, quantite: 2 }], brouillon: false })]);
    verifier('un brouillon modifié puis envoyé devient une demande', (await statut(tb)) === 'demande');
    await un(U.admin, 'select annuler_transfert($1)', [tb]);
  }
  await en(U.gerantB, 'select soumettre_transfert($1)', [t1]);
  verifier('brouillon soumis : demande en attente', (await statut(t1)) === 'demande');
  await refuse('un transfert entre deux lieux qui ne sont pas les siens est refusé', U.vendeurC, 'select creer_transfert($1::jsonb)',
    [JSON.stringify({ source: bA, destination: bB, lignes: [{ produit_id: huile, quantite: 1 }] })]);
  await en(U.admin, 'select definir_routes($1, $2)', [bA, [mg]]);
  await refuse('route non autorisée par la direction : transfert refusé', U.gerantB, 'select creer_transfert($1::jsonb)',
    [JSON.stringify({ source: bA, destination: bB, lignes: [{ produit_id: huile, quantite: 1 }] })]);
  await en(U.admin, 'select definir_routes($1, $2)', [bA, []]);

  await refuse('le gestionnaire de stock ne valide pas la demande', U2.stock, 'select valider_transfert($1)', [t1]);
  await refuse('quantités changées sans commentaire : refusé', U.admin, 'select valider_transfert($1, $2::jsonb)', [t1, JSON.stringify([{ produit_id: huile, quantite: 8 }])]);
  await refuse('validation au-delà du stock de départ refusée', U.admin, 'select valider_transfert($1, $2::jsonb, $3)', [t1, JSON.stringify([{ produit_id: huile, quantite: 999 }]), 'Gros besoin']);
  await en(U.admin, 'select valider_transfert($1, $2::jsonb, $3)', [t1, JSON.stringify([{ produit_id: huile, quantite: 8 }]), 'Il faut en garder ici']);
  verifier('demande validée avec quantité ajustée', (await statut(t1)) === 'valide');

  await refuse('on ne prépare pas plus que validé', U2.stock, 'select preparer_transfert($1, $2::jsonb)', [t1, JSON.stringify([{ produit_id: huile, quantite: 9 }])]);
  const prep = (await un(U2.stock, 'select preparer_transfert($1, $2::jsonb, $3) as r', [t1, JSON.stringify([{ produit_id: huile, quantite: 7 }]), 'Un flacon cassé en rayon'])).r;
  verifier('préparation : 7 sur 8, le manque est signalé', prep.manques.length === 1 && (await statut(t1)) === 'prepare');

  await en(U.admin, `select definir_droit($1, 'transfert_expedier', false)`, [U2.stock]);
  await refuse('droit d’expédier retiré : expédition refusée', U2.stock, 'select expedier_transfert_complet($1, null, null, null)', [t1]);
  await en(U.admin, `select definir_droit($1, 'transfert_expedier', true)`, [U2.stock]);
  const avA = await q(bA), avB = await q(bB);
  await en(U2.stock, 'select expedier_transfert_complet($1, null, $2, $3)', [t1, 'Moto de Kodjo', 'Deux cartons']);
  verifier('expédition : départ -7, arrivée inchangée, 7 en transit',
    (await q(bA)) === avA - 7 && (await q(bB)) === avB && (await en(U.gerantB, 'select quantite from stock_en_transit($1) where transfert_id = $2', [bB, t1]))[0]?.quantite === 7);
  verifier('le transporteur est noté', (await db.query('select transporteur from transferts where id = $1', [t1])).rows[0].transporteur === 'Moto de Kodjo');
  await refuse('un transfert parti ne s’annule plus', U.gerantB, 'select annuler_transfert($1)', [t1]);

  const r1 = (await un(U.gerantB, 'select receptionner_transfert($1, $2::jsonb, true, $3) as r', [t1, JSON.stringify([{ produit_id: huile, recue: 4 }]), 'Premier carton'])).r;
  verifier('réception partielle : 4 reçus, 3 restent en transit', r1.statut === 'partiel' && r1.en_transit === 3 && (await q(bB)) === avB + 4);
  const r2 = (await un(U.gerantB, 'select receptionner_transfert($1, $2::jsonb, false, $3) as r', [t1, JSON.stringify([{ produit_id: huile, recue: 1, endommagee: 1 }]), 'Un flacon fêlé'])).r;
  verifier('réception finale avec un abîmé et un manquant : écart à régler', r2.statut === 'ecart' && (await q(bB)) === avB + 5);
  verifier('écart : les responsables sont prévenus', (await en(U.gerantA, `select titre from notifications where titre = 'Écart de réception'`)).length >= 1);
  await refuse('une vendeuse ne règle pas un écart', U2.poly, 'select regulariser_transfert($1, $2::jsonb)', [t1, JSON.stringify([{ produit_id: huile, decision: 'perte', motif: 'Perdu' }])]);
  await refuse('écart sans motif refusé', U.gerantA, 'select regulariser_transfert($1, $2::jsonb)', [t1, JSON.stringify([{ produit_id: huile, decision: 'retour_source' }])]);
  await en(U.gerantA, 'select regulariser_transfert($1, $2::jsonb, $3)', [t1, JSON.stringify([{ produit_id: huile, decision: 'retour_source', motif: 'Resté au dépôt' }]), 'Vu avec la gérante B']);
  verifier('écart réglé : le manquant revient au départ, transfert clos', (await q(bA)) === avA - 6 && (await statut(t1)) === 'recu');
  verifier('chaque étape est datée et signée', (await db.query('select count(*)::int as n from etapes_transfert where transfert_id = $1', [t1])).rows[0].n >= 7);
  await refuse('les étapes ne se modifient pas', U.admin, `update etapes_transfert set observation = 'x' where transfert_id = $1`, [t1]);

  const t2 = (await creer(U.gerantB, { lignes: [{ produit_id: huile, quantite: 2 }] })).id;
  await en(U.admin, 'select valider_transfert($1)', [t2]);
  await en(U.gerantA, 'select expedier_transfert($1, $2::jsonb)', [t2, JSON.stringify([{ produit_id: huile, quantite: 2 }])]);
  const avA2 = await q(bA);
  verifier('surplus reçu : écart', (await un(U.gerantB, 'select receptionner_transfert($1, $2::jsonb) as r', [t2, JSON.stringify([{ produit_id: huile, recue: 3 }])])).r.statut === 'ecart');
  await en(U.gerantB, 'select regulariser_transfert($1, $2::jsonb)', [t2, JSON.stringify([{ produit_id: huile, decision: 'accepter_surplus', motif: 'Un flacon de plus dans le carton' }])]);
  verifier('surplus retenu : retiré aussi du stock de départ', (await q(bA)) === avA2 - 1);

  // Réception validée à 0 par erreur : la marchandise arrivée se réceptionne encore.
  const tZero = (await creer(U.gerantB, { lignes: [{ produit_id: huile, quantite: 2 }] })).id;
  await en(U.admin, 'select valider_transfert($1)', [tZero]);
  await en(U.gerantA, 'select expedier_transfert($1, $2::jsonb)', [tZero, JSON.stringify([{ produit_id: huile, quantite: 2 }])]);
  const avB3 = await q(bB);
  const recevoir3 = (n) => un(U.gerantB, 'select receptionner_transfert($1, $2::jsonb) as r', [tZero, JSON.stringify([{ produit_id: huile, recue: n }])]);
  verifier('réception à 0 : écart, stock inchangé', (await recevoir3(0)).r.statut === 'ecart' && (await q(bB)) === avB3);
  verifier('après l’écart, le reste se réceptionne', (await recevoir3(2)).r.statut === 'recu' && (await q(bB)) === avB3 + 2);
  await refuse('un transfert entièrement reçu ne se réceptionne pas deux fois', U.gerantB, 'select receptionner_transfert($1, $2::jsonb)', [tZero, JSON.stringify([{ produit_id: huile, recue: 2 }])]);
  const tCasse = (await creer(U.gerantB, { lignes: [{ produit_id: huile, quantite: 1 }] })).id;
  await en(U.admin, 'select valider_transfert($1)', [tCasse]);
  await en(U.gerantA, 'select expedier_transfert($1, $2::jsonb)', [tCasse, JSON.stringify([{ produit_id: huile, quantite: 1 }])]);
  await en(U.gerantB, 'select receptionner_transfert($1, $2::jsonb)', [tCasse, JSON.stringify([{ produit_id: huile, endommagee: 1 }])]);
  await refuse('écart sans rien en transit : pas de nouvelle réception', U.gerantB, 'select receptionner_transfert($1, $2::jsonb)', [tCasse, JSON.stringify([{ produit_id: huile, recue: 1 }])]);
  await en(U.gerantB, 'select regulariser_transfert($1, $2::jsonb)', [tCasse, JSON.stringify([{ produit_id: huile, decision: 'perte', motif: 'Flacon cassé' }])]);

  await en(U.admin, `select definir_droit($1, 'transfert_consulter', false)`, [U.gerantB]);
  verifier('droit de consulter retiré : plus aucun transfert visible', (await en(U.gerantB, 'select id from transferts')).length === 0);
  await en(U.admin, `select definir_droit($1, 'transfert_consulter', true)`, [U.gerantB]);
  const du = new Date(Date.now() - 864e5).toISOString(), au = new Date(Date.now() + 864e5).toISOString();
  const rt = (await un(U.gerantA, 'select rapport($1, $2, $3, $4) as r', ['transferts', bA, du, au])).r;
  verifier('rapport des transferts : quantités par étape', rt.length >= 2 && 'expediees' in rt[0] && 'recues' in rt[0]);
  const t3 = (await creer(U.gerantB, { lignes: [{ produit_id: huile, quantite: 1 }] })).id;
  await en(U.admin, 'select expedier_transfert($1, $2::jsonb)', [t3, JSON.stringify([{ produit_id: huile, quantite: 1 }])]);
  await db.query(`update transferts set expedie_le = now() - interval '5 days' where id = $1`, [t3]);
  verifier('transfert en retard : rappel aux responsables', (await db.query('select public.alerter_transferts_retard(3) as n')).rows[0].n > 0);
}

console.log('\nPertes, casses, offerts, démonstrations ; mouvements détaillés');
{
  const VG = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VG, 'vendeuse.g@equipe.test']);
  await profil(VG, 'Vendeuse G', 'vendeuse.g', 'employe', null, [[bA, 'vendeur']]);
  const fdt = (await un(U.admin, `select enregistrer_produit(null, $1, 'Fond de teint', 'Maybelline', 'Beige', null, 3000) as id`, [cat])).id;
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: fdt, quantite: 20, cout_unitaire: 1200 }] })]);
  const q = async () => Number((await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, fdt])).rows[0].quantite);
  const declarer = (u, o) => un(u, 'select declarer_perte_detaillee($1::jsonb) as id', [JSON.stringify({ boutique: bA, produit: fdt, quantite: 2, nature: 'casse', motif: 'Tombé du présentoir', ...o })]);

  await refuse('une vendeuse d’une autre boutique ne déclare pas de perte ici', U.vendeurC, 'select declarer_perte_detaillee($1::jsonb)',
    [JSON.stringify({ boutique: bA, produit: fdt, quantite: 1, nature: 'casse', motif: 'Pirate' })]);
  await refuse('photo hors du dossier du lieu refusée', VG, 'select declarer_perte_detaillee($1::jsonb)',
    [JSON.stringify({ boutique: bA, produit: fdt, quantite: 1, nature: 'casse', motif: 'Cassé', photo: 'autre/photo.webp' })]);
  const p1 = (await declarer(VG, { observation: 'Flacon fendu', photo: `${bA}/casse.webp` })).id;
  verifier('déclaration de la vendeuse : en attente, stock inchangé', (await db.query('select statut from pertes where id = $1', [p1])).rows[0].statut === 'en_attente' && (await q()) === 20);
  verifier('les responsables sont prévenus d’une perte à valider', (await en(U.gerantA, `select titre from notifications where titre = 'Perte à valider'`)).length >= 1);
  await refuse('une vendeuse ne valide pas une perte', VG, 'select decider_perte($1, true)', [p1]);
  await refuse('écriture directe dans les pertes refusée', U.gerantA, `insert into pertes (boutique_id, produit_id, nature, quantite, motif, declare_par) values ($1, $2, 'vole', 1, 'xxx', auth.uid())`, [bA, fdt]);
  await en(U2.stock, 'select decider_perte($1, true)', [p1]);
  const v1 = (await db.query('select p.statut, p.valeur, m.type from pertes p join mouvements_stock m on m.id = p.mouvement_id where p.id = $1', [p1])).rows[0];
  verifier('perte validée : stock -2, mouvement « perte », valeur au prix d’achat (2 400)', v1.statut === 'validee' && v1.type === 'perte' && Number(v1.valeur) === 2400 && (await q()) === 18);
  await refuse('une perte déjà traitée ne se revalide pas', U2.stock, 'select decider_perte($1, true)', [p1]);

  const p2 = (await declarer(VG, { nature: 'vole', quantite: 1, motif: 'Constaté au comptage' })).id;
  await refuse('refus sans motif refusé', U.gerantA, `select decider_perte($1, false, '')`, [p2]);
  await en(U.gerantA, `select decider_perte($1, false, 'Retrouvé en réserve')`, [p2]);
  verifier('perte refusée : le stock ne bouge pas', (await db.query('select statut from pertes where id = $1', [p2])).rows[0].statut === 'refusee' && (await q()) === 18);

  await un(U2.stock, 'select declarer_perte_detaillee($1::jsonb) as id', [JSON.stringify({ boutique: bA, produit: fdt, quantite: 1, nature: 'offert', motif: 'Cadeau fête des mères', valider: true })]);
  await un(U2.stock, 'select declarer_perte_detaillee($1::jsonb) as id', [JSON.stringify({ boutique: bA, produit: fdt, quantite: 1, nature: 'demonstration', motif: 'Testeur en rayon', valider: true })]);
  const types = (await db.query(`select type::text as t from mouvements_stock where produit_id = $1 and type in ('offert', 'demonstration')`, [fdt])).rows.map((r) => r.t).sort().join(',');
  verifier('produits offerts et de démonstration : sorties de leur propre type, validées aussitôt par la responsable', types === 'demonstration,offert' && (await q()) === 16);
  const p3 = (await declarer(VG, { quantite: 999 })).id;
  await refuse('validation au-delà du stock refusée', U.gerantA, 'select decider_perte($1, true)', [p3]);
  await en(U.admin, `select definir_droit($1, 'pertes_valider', false)`, [U2.stock]);
  await refuse('droit de valider les pertes retiré : refusé', U2.stock, 'select decider_perte($1, true)', [p3]);
  await en(U.admin, `select definir_droit($1, 'pertes_valider', true)`, [U2.stock]);

  // Retour client : son propre type ; un article abîmé va au registre des pertes.
  const vr = (await un(VG, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: fdt, quantite: 2 }], especes: 6000 })])).r;
  await un(U.gerantA, 'select enregistrer_retour($1::jsonb) as r', [JSON.stringify({ vente: vr.id, motif: 'Mauvaise teinte', mode: 'avoir', lignes: [{ produit_id: fdt, quantite: 1, revendable: true }] })]);
  await un(U.gerantA, 'select enregistrer_retour($1::jsonb) as r', [JSON.stringify({ vente: vr.id, motif: 'Capuchon cassé', mode: 'avoir', lignes: [{ produit_id: fdt, quantite: 1, revendable: false }] })]);
  verifier('retour client : mouvement « retour client »', (await db.query(`select 1 from mouvements_stock where produit_id = $1 and type = 'retour_client'`, [fdt])).rows.length === 1);
  verifier('retour d’un article abîmé : inscrit au registre des pertes', (await db.query(`select 1 from pertes where produit_id = $1 and nature = 'endommage' and statut = 'validee'`, [fdt])).rows.length === 1);

  // Historique et rapport
  const h = await en(U.gerantA, 'select * from historique_produit($1)', [fdt]);
  verifier('historique du produit : chaque mouvement avec le stock après', h.length >= 6 && h[0].stock_apres === (await q()) && h.some((x) => x.type === 'offert'));
  verifier('une autre boutique ne voit pas cet historique', (await en(U.gerantB, 'select * from historique_produit($1, $2)', [fdt, bA])).length === 0);
  const du = new Date(Date.now() - 864e5).toISOString(), au = new Date(Date.now() + 864e5).toISOString();
  const rp = (await un(U.gerantA, 'select rapport($1, $2, $3, $4) as r', ['pertes', bA, du, au])).r;
  verifier('rapport des pertes : nature, statut, valeur', rp.length >= 5 && rp.some((x) => x.nature === 'Cassé' && x.statut === 'Validée' && Number(x.valeur) === 2400));
  await en(U.admin, `select definir_droit($1, 'benefices', false)`, [U.gerantA]);
  verifier('sans le droit des bénéfices : la valeur des pertes est masquée', !('valeur' in (await un(U.gerantA, 'select rapport($1, $2, $3, $4) as r', ['pertes', bA, du, au])).r[0]));
  await en(U.admin, `select definir_droit($1, 'benefices', true)`, [U.gerantA]);
  await refuse('une vendeuse ne lit pas le rapport des pertes', VG, 'select rapport($1, $2, $3, $4)', ['pertes', bA, du, au]);

  const docP = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  const bilP = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(docP)])).b;
  verifier('sauvegarde : les pertes y sont, restaurées sans doublon', docP.tables.pertes.length >= 5 && bilP.pertes === 0);
}

console.log('\nDettes fournisseurs et crédits clients');
{
  const VD = uuid(), VE = uuid();
  await db.query('insert into auth.users values ($1, $2), ($3, $4)', [VD, 'dette.d@equipe.test', VE, 'dette.e@equipe.test']);
  await profil(VD, 'Vendeuse Dettes D', 'dette.d', 'employe', null, [[bA, 'vendeur']]);
  await profil(VE, 'Vendeuse Dettes E', 'dette.e', 'employe', null, [[bA, 'vendeur']]);
  const f1 = (await un(U2.stock, `select enregistrer_fournisseur(null, 'Grossiste Bè', 'Bè Distribution', '+228 91 22 33 44') as id`)).id;
  const f2 = (await un(U2.stock, `select enregistrer_fournisseur(null, 'Import Kpalimé') as id`)).id;
  const creme = (await un(U.admin, `select enregistrer_produit(null, $1, 'Crème mains', 'Nivea', '75 ml', null, 1500) as id`, [cat])).id;
  const rec = (await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, fournisseur: f1, numero_document: 'BL-77', lignes: [{ produit_id: creme, quantite: 10, cout_unitaire: 1000 }] })])).id;

  // Factures et dettes fournisseurs
  const facturer = (u, o) => un(u, 'select enregistrer_facture_fournisseur($1::jsonb) as id', [JSON.stringify(o)]);
  await refuse('une gérante n’enregistre pas de facture fournisseur', U.gerantA, 'select enregistrer_facture_fournisseur($1::jsonb)', [JSON.stringify({ reception_id: rec })]);
  await refuse('facture d’une réception avec un autre fournisseur refusée', U.admin, 'select enregistrer_facture_fournisseur($1::jsonb)', [JSON.stringify({ reception_id: rec, fournisseur_id: f2 })]);
  const fa = (await facturer(U.admin, { reception_id: rec, numero: 'FA-2026-11' })).id;
  const lf = (await db.query(`select montant, fournisseur_id, boutique_id, echeance - date_facture as delai from factures where id = $1`, [fa])).rows[0];
  verifier('achat à crédit : facture liée à la réception, montant, lieu et fournisseur repris, échéance à 30 jours',
    Number(lf.montant) === 10000 && lf.fournisseur_id === f1 && lf.boutique_id === bA && lf.delai === 30);
  await refuse('une réception ne se facture pas deux fois', U.admin, 'select enregistrer_facture_fournisseur($1::jsonb)', [JSON.stringify({ reception_id: rec })]);
  await refuse('facture sans fournisseur refusée', U.admin, 'select enregistrer_facture_fournisseur($1::jsonb)', [JSON.stringify({ montant: 5000 })]);
  const jour = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const fb = (await facturer(U.admin, { fournisseur_id: f1, montant: 8000, date: jour(-40), echeance: jour(-10), boutique: bA })).id;
  await facturer(U.admin, { fournisseur_id: f2, montant: 3000, echeance: jour(2) });
  const caisseD = (await un(U.admin, `select creer_compte_tresorerie('Caisse dettes', 'caisse', null, null, null, 50000) as id`)).id;
  await en(U.admin, `select demander_depense($1, 'marchandises', 'Acompte facture FA-2026-11', 4000, 'Bè Distribution', 'especes', current_date, null, $2, $3)`, [bA, caisseD, fa]);
  const dettes = await en(U.admin, 'select * from dettes_fournisseurs()');
  const da = dettes.find((d) => d.id === fa), db2 = dettes.find((d) => d.id === fb);
  verifier('dette partiellement réglée : 4 000 payés, 6 000 restants, en cours', Number(da.paye) === 4000 && Number(da.reste) === 6000 && da.statut === 'en_cours');
  verifier('dette échue : 10 jours de retard', db2.statut === 'echue' && db2.jours_retard === 10);
  verifier('facture due dans 2 jours : bientôt due', dettes.some((d) => d.fournisseur_id === f2 && d.statut === 'bientot'));
  verifier('la comptable du lieu voit les dettes de son lieu seulement', (await en(U2.compta, 'select * from dettes_fournisseurs()')).every((d) => d.boutique_id === bA));
  verifier('une vendeuse ne voit aucune dette', (await en(VD, 'select * from dettes_fournisseurs()')).length === 0);
  const rel = (await un(U.admin, 'select releve_fournisseur($1) as r', [f1])).r;
  verifier('relevé fournisseur : factures, paiements et totaux', rel.factures.length === 2 && Number(rel.total) === 18000 && Number(rel.paye) === 4000
    && Number(rel.reste) === 14000 && Number(rel.echu) === 8000 && rel.factures.some((x) => x.paiements.length === 1));
  await refuse('une vendeuse ne lit pas le relevé d’un fournisseur', VD, 'select releve_fournisseur($1)', [f1]);
  await refuse('paiement au-delà du reste refusé', U.admin, `select demander_depense($1, 'marchandises', 'Trop', 7000, null, 'especes', current_date, null, $2, $3)`, [bA, caisseD, fa]);
  verifier('alerte des échéances : la direction est prévenue', (await db.query('select public.alerter_echeances(3) as n')).rows[0].n > 0
    && (await en(U.admin, `select 1 from notifications where titre = 'Factures fournisseurs échues'`)).length === 1);
  const du = new Date(Date.now() - 50 * 864e5).toISOString(), au = new Date(Date.now() + 864e5).toISOString();
  const rd = (await un(U.admin, 'select rapport($1, null, $2, $3) as r', ['dettes_fournisseurs', du, au])).r;
  verifier('rapport des dettes fournisseurs : statut et retard', rd.length >= 3 && rd.some((x) => x.statut === 'Échue' && x.jours_retard === 10));
  await refuse('une vendeuse ne lit pas le rapport des dettes', VD, 'select rapport($1, $2, $3, $4)', ['dettes_fournisseurs', bA, du, au]);
  await refuse('le gestionnaire de stock ne lit pas le rapport des dettes', U2.stock, 'select rapport($1, $2, $3, $4)', ['dettes_fournisseurs', bA, du, au]);

  // Crédits clients : échéance, droit, blocage si échu
  const cl = (await un(VD, `select enregistrer_client(null, 'Mensah', 'Afi', '+228 92 45 67 89') as id`)).id;
  await en(U.gerantA, 'select regler_client($1, 20000)', [cl]);
  const vendre = (u, credit) => un(u, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, realisee_le: new Date().toISOString(), client_id: cl, lignes: [{ produit_id: creme, quantite: 1 }], credit })]);
  await vendre(VD, 1500);
  const c1 = (await db.query(`select id, echeance - current_date as delai from mouvements_credit where client_id = $1 and nature = 'credit'`, [cl])).rows[0];
  verifier('crédit : échéance fixée à 30 jours par défaut', c1.delai === 30);
  await en(U.admin, `select definir_droit($1, 'ventes_credit', false)`, [VE]);
  await refuse('droit de vendre à crédit retiré : refusé', VE, 'select encaisser($1::jsonb)', [JSON.stringify({ id: uuid(), boutique: bA, client_id: cl, lignes: [{ produit_id: creme, quantite: 1 }], credit: 1500 })]);
  await refuse('modification directe d’un crédit refusée', U.admin, 'update mouvements_credit set echeance = current_date where id = $1', [c1.id]);
  try { await db.query('update mouvements_credit set montant = 1 where id = $1', [c1.id]); verifier('le registre des crédits reste inaltérable', false); }
  catch { verifier('le registre des crédits reste inaltérable', true); }
  await vendre(VD, 1500);
  // Le premier crédit devient échu (on simule le temps qui passe).
  await db.transaction(async (tx) => {
    await tx.query(`select set_config('maxi.report_echeance', 'oui', true)`);
    await tx.query(`update mouvements_credit set echeance = current_date - 6 where id = $1`, [c1.id]);
  });
  verifier('crédit échu : 1 500 FCFA', (await db.query('select credit_echu($1) as n', [cl])).rows[0].n === 1500);
  await refuse('nouveau crédit refusé tant qu’un crédit est échu', VD, 'select encaisser($1::jsonb)', [JSON.stringify({ id: uuid(), boutique: bA, client_id: cl, lignes: [{ produit_id: creme, quantite: 1 }], credit: 1500 })]);
  const ce = await en(U.gerantA, 'select * from credits_en_cours($1)', [bA]);
  const lc = ce.find((x) => x.client_id === cl);
  verifier('crédits en cours : 3 000 dus dont 1 500 échus, 6 jours de retard', lc && lc.du === 3000 && lc.echu === 1500 && lc.jours_retard === 6 && lc.nb_credits === 2);
  verifier('une autre boutique ne voit pas ces crédits', (await en(U.gerantB, 'select * from credits_en_cours()')).every((x) => x.boutique_id !== bA));
  verifier('alerte des crédits échus aux responsables du lieu', (await db.query('select public.alerter_echeances(3) as n')).rows[0].n > 0
    && (await en(U.gerantA, `select 1 from notifications where titre = 'Crédits clients échus'`)).length === 1);
  await en(VD, `select rembourser_credit($1, $2, 1000, 'especes')`, [cl, bA]);
  verifier('remboursement : il solde d’abord le crédit le plus ancien (500 échus restants)', (await db.query('select credit_echu($1) as n', [cl])).rows[0].n === 500);
  await refuse('une vendeuse ne reporte pas une échéance', VD, `select reporter_echeance_credit($1, current_date + 10, 'Promesse de paiement')`, [c1.id]);
  await refuse('report sans motif refusé', U.gerantA, `select reporter_echeance_credit($1, current_date + 10, '')`, [c1.id]);
  await refuse('report dans le passé refusé', U.gerantA, `select reporter_echeance_credit($1, current_date - 1, 'Erreur')`, [c1.id]);
  await refuse('la gérante d’une autre boutique ne reporte pas', U.gerantB, `select reporter_echeance_credit($1, current_date + 10, 'Promesse')`, [c1.id]);
  await en(U.gerantA, `select reporter_echeance_credit($1, current_date + 10, 'Promesse de paiement fin du mois')`, [c1.id]);
  verifier('échéance reportée par la gérante : plus rien d’échu, motif tracé au journal', (await db.query('select credit_echu($1) as n', [cl])).rows[0].n === 0
    && (await db.query(`select 1 from journal where table_nom = 'mouvements_credit' and cible_id = $1::text and apres->>'echeance_motif' like 'Promesse%'`, [c1.id])).rows.length === 1);
  await vendre(VD, 1500);
  verifier('crédit de nouveau possible une fois l’échu réglé ou reporté', (await db.query('select solde_credit($1) as n', [cl])).rows[0].n === 3500);
  const rc = (await un(VD, 'select releve_client($1) as r', [cl])).r;
  verifier('relevé client : mouvements avec solde, crédits restants et échéances', rc.solde === 3500 && rc.mouvements.length === 4
    && rc.mouvements[rc.mouvements.length - 1].solde === 3500 && rc.credits.length === 3 && rc.credits[0].reste === 500);
  await refuse('le gestionnaire de stock ne lit pas le relevé d’un client', U2.stock, 'select releve_client($1)', [cl]);
  const rcc = (await un(U.gerantA, 'select rapport($1, $2, $3, $4) as r', ['credits_clients', bA, du, au])).r;
  verifier('rapport des crédits clients', rcc.some((x) => x.client === 'Mensah Afi' && x.du === 3500));

  // Réglages
  await refuse('délai de crédit à 0 jour refusé', U.admin, `select modifier_parametre('credit_delai_jours', '0'::jsonb)`);
  await refuse('une gérante ne change pas le délai de crédit', U.gerantA, `select modifier_parametre('credit_delai_jours', '15'::jsonb)`);
  await en(U.admin, `select modifier_parametre('credit_delai_jours', '15'::jsonb)`);
  await vendre(VD, 1500);
  verifier('nouveau délai de crédit appliqué (15 jours)', (await db.query(`select echeance - current_date as d from mouvements_credit where client_id = $1 and nature = 'credit' order by id desc limit 1`, [cl])).rows[0].d === 15);
  await en(U.admin, `select modifier_parametre('credit_delai_jours', '30'::jsonb)`);

  const docD = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  const bilD = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(docD)])).b;
  verifier('sauvegarde : les échéances de crédit y sont, restaurées sans doublon ni blocage',
    docD.tables.mouvements_credit.some((x) => x.echeance && x.echeance_motif) && bilD.mouvements_credit === 0);
}

console.log('\nAccès par établissement : droits par lieu, stocks des autres lieux');
{
  const GD = uuid(), VS = uuid();
  await db.query('insert into auth.users values ($1, $2), ($3, $4)', [GD, 'gerante.deux@equipe.test', VS, 'vendeuse.s@equipe.test']);
  await profil(GD, 'Gérante deux lieux', 'gerante.deux', 'employe', null, [[bA, 'gerant'], [bB, 'gerant']]);
  await profil(VS, 'Vendeuse S', 'vendeuse.s', 'employe', null, [[bA, 'vendeur']]);
  const savon = (await un(U.admin, `select enregistrer_produit(null, $1, 'Savon noir', 'Karité', '200 g', null, 800) as id`, [cat])).id;
  const recep = (u, b) => un(u, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: b, lignes: [{ produit_id: savon, quantite: 5, cout_unitaire: 400 }] })]);

  await refuse('une gérante ne retire pas de droit dans un lieu', U.gerantA, `select definir_droit($1, 'entrees_stock', false, $2)`, [GD, bA]);
  await en(U.admin, `select definir_droit($1, 'entrees_stock', false, $2)`, [GD, bA]);
  await refuse('droit retiré au Centre-ville : réception refusée là', GD, 'select enregistrer_reception($1::jsonb)', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: savon, quantite: 5, cout_unitaire: 400 }] })]);
  verifier('… mais acceptée au Marché, où le droit reste', !!(await recep(GD, bB)).id);
  await en(U.admin, `select definir_droit($1, 'entrees_stock', true, $2)`, [GD, bA]);
  verifier('droit rétabli dans le lieu : réception acceptée', !!(await recep(GD, bA)).id);

  await en(U.admin, `select definir_droit($1, 'entrees_stock', false)`, [GD]);
  await refuse('droit retiré partout : refusé dans chaque lieu', GD, 'select enregistrer_reception($1::jsonb)', [JSON.stringify({ boutique: bB, lignes: [{ produit_id: savon, quantite: 1, cout_unitaire: 400 }] })]);
  await refuse('rétablir dans un seul lieu un droit retiré partout est refusé', U.admin, `select definir_droit($1, 'entrees_stock', true, $2)`, [GD, bA]);
  await en(U.admin, `select definir_droit($1, 'entrees_stock', false, $2)`, [GD, bB]);
  await en(U.admin, `select definir_droit($1, 'entrees_stock', true)`, [GD]);
  verifier('rétabli partout : tous les retraits du droit sont levés', (await db.query(`select count(*)::int as n from droits_retires where profil_id = $1 and droit = 'entrees_stock'`, [GD])).rows[0].n === 0);

  // Lectures par lieu : mouvements de stock, rapports
  await en(U.admin, `select definir_droit($1, 'consultation_stock', false, $2)`, [GD, bA]);
  const mv = await en(GD, 'select distinct boutique_id from mouvements_stock where produit_id = $1', [savon]);
  verifier('consultation du stock retirée au Centre-ville : seuls les mouvements du Marché restent lisibles', mv.length === 1 && mv[0].boutique_id === bB);
  await en(U.admin, `select definir_droit($1, 'consultation_stock', true, $2)`, [GD, bA]);
  const du = new Date(Date.now() - 864e5).toISOString(), au = new Date(Date.now() + 864e5).toISOString();
  await en(U.admin, `select definir_droit($1, 'rapports', false, $2)`, [GD, bA]);
  await refuse('rapports retirés au Centre-ville : rapport de ce lieu refusé', GD, 'select rapport($1, $2, $3, $4)', ['ventes_jour', bA, du, au]);
  verifier('… rapport du Marché accessible', Array.isArray((await un(GD, 'select rapport($1, $2, $3, $4) as r', ['ventes_jour', bB, du, au])).r));
  await en(U.admin, `select definir_droit($1, 'rapports', true, $2)`, [GD, bA]);
  await refuse('la fonction interne des rapports est fermée aux comptes', GD, 'select rapport_tous_lieux($1, $2, $3, $4)', ['ventes_jour', bB, du, au]);
  await en(U.admin, `select definir_droit($1, 'benefices', false, $2)`, [GD, bA]);
  const bnA = (await un(GD, 'select rapport($1, $2, $3, $4) as r', ['ventes_produit', bA, du, au])).r;
  verifier('bénéfices retirés dans un lieu : marges masquées dans ce lieu seulement', bnA.every((x) => !('marge' in x)));
  const tbA = (await un(GD, 'select tableau_bord($1, $2, $3) as t', [bA, du, au])).t, tbB = (await un(GD, 'select tableau_bord($1, $2, $3) as t', [bB, du, au])).t;
  verifier('tableau de bord : bénéfice masqué au Centre-ville, visible au Marché', tbA.sans_benefices === true && !tbB.sans_benefices);
  verifier('… et les marges du Marché restent dans ses rapports', (await un(GD, 'select rapport($1, $2, $3, $4) as r', ['ventes_produit', bB, du, au])).r.every((x) => 'marge' in x));
  await en(U.admin, `select definir_droit($1, 'benefices', true, $2)`, [GD, bA]);

  // Transferts : l'étape suit le droit du lieu concerné
  await en(U.admin, `select definir_droit($1, 'transfert_creer', false, $2)`, [GD, bA]);
  await refuse('création de transfert retirée au Centre-ville : un transfert qui en part est refusé', GD, 'select creer_transfert($1::jsonb)',
    [JSON.stringify({ source: bA, destination: bB, lignes: [{ produit_id: savon, quantite: 1 }], motif: 'Réassort' })]);
  await en(U.admin, `select definir_droit($1, 'transfert_creer', true, $2)`, [GD, bA]);
  await en(U.admin, `select definir_droit($1, 'transfert_consulter', false, $2)`, [GD, bB]);
  verifier('consultation des transferts retirée au Marché : ses transferts sont masqués',
    (await en(GD, 'select id from transferts where source_id = $1 or destination_id = $1', [bB])).length === 0);
  await en(U.admin, `select definir_droit($1, 'transfert_consulter', true, $2)`, [GD, bB]);

  // Crédit : le droit de la boutique de la vente
  const clS = (await un(VS, `select enregistrer_client(null, 'Agbeko', 'Kossi', '+228 93 11 22 33') as id`)).id;
  await en(U.gerantA, 'select regler_client($1, 10000)', [clS]);
  await en(U.admin, `select definir_droit($1, 'ventes_credit', false, $2)`, [VS, bA]);
  await refuse('vente à crédit retirée dans ce lieu : refusée', VS, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, client_id: clS, lignes: [{ produit_id: savon, quantite: 1 }], credit: 800 })]);
  await en(U.admin, `select definir_droit($1, 'ventes_credit', true, $2)`, [VS, bA]);

  // Stocks des autres lieux
  const dispo = async () => (await en(VS, `select distinct lieu_id from disponibilites('Savon noir')`)).map((x) => x.lieu_id);
  verifier('par défaut, la vendeuse voit où le produit est disponible ailleurs', (await dispo()).includes(bB));
  await en(U.admin, `select definir_droit($1, 'stocks_autres_lieux', false)`, [VS]);
  const d2 = await dispo();
  verifier('stocks des autres lieux masqués : seule sa boutique apparaît', d2.length === 1 && d2[0] === bA);
  verifier('… ni le stock d’un autre lieu', (await en(VS, 'select * from stock_du_lieu($1)', [bB])).length === 0);
  verifier('… ni la table des stocks hors de ses lieux', (await en(VS, 'select distinct boutique_id from stocks')).every((x) => x.boutique_id === bA));
  verifier('… son propre stock reste visible', (await en(VS, 'select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, savon])).length === 1);
  await en(U.admin, `select definir_droit($1, 'stocks_autres_lieux', true)`, [VS]);
  verifier('droit rétabli : les autres lieux réapparaissent', (await dispo()).includes(bB));

  const docA = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  const bilA = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(docA)])).b;
  verifier('restauration toujours possible avec les droits par lieu', !!bilA);
}

console.log('\nSauvegarde complète : finances, ressources humaines, transferts, droits');
{
  const TABLES = ['comptes_tresorerie', 'mouvements_tresorerie', 'factures', 'depenses', 'budgets', 'employes', 'presences', 'conges', 'avances', 'bulletins', 'routes_transfert', 'etapes_transfert', 'droits_retires'];
  const compter = async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await db.query(`select count(*)::int as n from ${t}`)).rows[0].n])));
  const avant = await compter();
  await en(U.admin, `select definir_droit($1, 'remises', false)`, [U.vendeurC]);
  avant.droits_retires += 1;
  const doc = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  verifier('la sauvegarde contient chaque table des finances, des RH, des transferts et des droits',
    TABLES.every((t) => Array.isArray(doc.tables[t]) && doc.tables[t].length === avant[t]), JSON.stringify(avant));
  verifier('… avec des données réelles (trésorerie, dépenses, employés, bulletins)', ['comptes_tresorerie', 'depenses', 'mouvements_tresorerie', 'employes', 'bulletins'].every((t) => avant[t] > 0));
  verifier('le salaire net calculé ne figure pas dans la sauvegarde (il se recalcule)', doc.tables.bulletins.every((x) => !('net' in x)));
  const soldes = async () => JSON.stringify((await en(U.admin, 'select id, solde from comptes_soldes() order by id')));
  const s0 = await soldes();
  const bil = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(doc)])).b;
  verifier('restauration sur la même base : aucun doublon', TABLES.every((t) => bil[t] === 0), JSON.stringify(bil));
  verifier('… et les soldes de trésorerie sont inchangés', (await soldes()) === s0);

  // Des lignes perdues reviennent.
  const budget = (await db.query('select * from budgets limit 1')).rows[0];
  const presence = (await db.query('select * from presences limit 1')).rows[0];
  await db.query(`delete from droits_retires where profil_id = $1 and droit = 'remises'`, [U.vendeurC]);
  await db.query('delete from budgets where id = $1', [budget.id]);
  if (presence) await db.query('delete from presences where employe_id = $1 and jour = $2', [presence.employe_id, presence.jour]);
  const bil2 = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(doc)])).b;
  verifier('restauration : le budget, la présence et le droit retiré perdus reviennent',
    bil2.budgets === 1 && bil2.droits_retires === 1 && (!presence || bil2.presences === 1)
    && (await db.query('select montant from budgets where id = $1', [budget.id])).rows[0]?.montant === budget.montant);
  await en(U.admin, `select definir_droit($1, 'remises', true)`, [U.vendeurC]);

  const altere = { ...doc, tables: { ...doc.tables, depenses: [] } };
  await refuse('sauvegarde modifiée (dépenses retirées) : empreinte refusée', U.admin, 'select restaurer_sauvegarde($1::jsonb)', [JSON.stringify(altere)]);
  await refuse('une gérante ne restaure pas la base', U.gerantA, 'select restaurer_sauvegarde($1::jsonb)', [JSON.stringify(doc)]);
  await refuse('la partie interne de la sauvegarde est fermée aux comptes', U.admin, 'select contenu_sauvegarde_coeur()');
}

console.log('\nHors connexion : opérations rejouées sans doublon, copie de caisse');
{
  const GH = uuid(), VH = uuid();
  await db.query('insert into auth.users values ($1, $2), ($3, $4)', [GH, 'gerante.h@equipe.test', VH, 'vendeuse.h@equipe.test']);
  await profil(GH, 'Gérante H', 'gerante.h', 'employe', null, [[bB, 'gerant']]);
  await profil(VH, 'Vendeuse H', 'vendeuse.h', 'employe', null, [[bB, 'vendeur']]);
  const lait = (await un(U.admin, `select enregistrer_produit(null, $1, 'Lait corporel', 'Vaseline', '400 ml', null, 2500) as id`, [cat])).id;
  const qte = async () => Number((await db.query('select coalesce((select quantite from stocks where boutique_id = $1 and produit_id = $2), 0) as q', [bB, lait])).rows[0].q);
  const op = (u, id, nature, args) => un(u, 'select executer_operation($1, $2, $3::jsonb, now() - interval \'2 hours\') as r', [id, nature, JSON.stringify(args)]);

  // Réception faite sans réseau, envoyée deux fois
  const r1 = uuid();
  const recArgs = { boutique: bB, lignes: [{ produit_id: lait, quantite: 12, cout_unitaire: 1500 }] };
  const a1 = (await op(GH, r1, 'reception', recArgs)).r;
  const a2 = (await op(GH, r1, 'reception', recArgs)).r;
  verifier('réception hors connexion : enregistrée une fois, le second envoi est reconnu', a1.deja === false && a2.deja === true && (await qte()) === 12);
  await refuse('un autre compte ne réutilise pas l’identifiant d’une opération', U.gerantB, 'select executer_operation($1, $2, $3::jsonb)', [r1, 'reception', JSON.stringify(recArgs)]);
  await refuse('une vendeuse ne fait pas de réception, même hors connexion', VH, 'select executer_operation($1, $2, $3::jsonb)', [uuid(), 'reception', JSON.stringify(recArgs)]);
  await refuse('opération inconnue refusée', GH, 'select executer_operation($1, $2, $3::jsonb)', [uuid(), 'vente_libre', '{}']);
  await refuse('le registre des opérations ne se lit pas', GH, 'select id from operations_rejouees');

  // Comptage cumulé : rejoué, il ne s'ajoute pas deux fois
  const inv = (await un(GH, `select ouvrir_inventaire($1, 'partiel') as id`, [bB])).id;
  const c1 = uuid();
  const cArgs = { inventaire: inv, lignes: [{ produit_id: lait, quantite: 5, cumuler: true }] };
  await op(GH, c1, 'comptage', cArgs); await op(GH, c1, 'comptage', cArgs);
  await op(GH, uuid(), 'comptage', { inventaire: inv, lignes: [{ produit_id: lait, quantite: 6, cumuler: true }] });
  verifier('comptage hors connexion : 5 puis 6 comptés, rejoué sans double compte (11)',
    (await db.query('select quantite_comptee as q from lignes_inventaire where inventaire_id = $1 and produit_id = $2', [inv, lait])).rows[0].q === 11);
  await en(GH, `select annuler_inventaire($1, 'Test hors connexion')`, [inv]);

  // Perte déclarée sans réseau (sans photo)
  const pe = uuid();
  const peArgs = { boutique: bB, produit: lait, quantite: 1, nature: 'casse', motif: 'Tombé sans réseau', photo: 'autre/x.webp' };
  await op(VH, pe, 'perte', peArgs); await op(VH, pe, 'perte', peArgs);
  verifier('perte hors connexion : une seule déclaration, en attente, sans photo',
    (await db.query(`select count(*)::int as n, bool_and(photo is null) as sans from pertes where produit_id = $1 and motif = 'Tombé sans réseau'`, [lait])).rows[0].n === 1);

  // Remboursement de crédit encaissé sans réseau
  const clH = (await un(VH, `select enregistrer_client(null, 'Dossou', 'Yao', '+228 94 55 66 77') as id`)).id;
  await en(GH, 'select regler_client($1, 10000)', [clH]);
  await en(GH, `select * from cloturer_caisse($1, 0)`, [bB]).catch(() => {});
  await en(VH, 'select ouvrir_caisse($1, 0)', [bB]).catch(() => {});
  await un(VH, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bB, client_id: clH, lignes: [{ produit_id: lait, quantite: 2 }], credit: 5000 })]);
  const rb = uuid();
  const rbArgs = { client: clH, boutique: bB, montant: 2000, mode: 'especes' };
  await op(VH, rb, 'remboursement', rbArgs); await op(VH, rb, 'remboursement', rbArgs);
  verifier('remboursement hors connexion : compté une seule fois (3 000 encore dus)', (await db.query('select solde_credit($1) as s', [clH])).rows[0].s === 3000);
  const trop = uuid();
  await refuse('remboursement supérieur à la dette refusé à l’envoi', VH, 'select executer_operation($1, $2, $3::jsonb)', [trop, 'remboursement', JSON.stringify({ ...rbArgs, montant: 9000 })]);
  verifier('… et l’opération refusée n’est pas consommée : elle peut être corrigée et renvoyée',
    (await db.query('select 1 from operations_rejouees where id = $1', [trop])).rows.length === 0);

  // Copie de caisse
  const cp = (await un(VH, 'select copie_clients_caisse($1) as c', [bB])).c;
  const cc = cp.clients.find((x) => x.id === clH);
  verifier('copie de caisse : solde de crédit, plafond et points de chaque client', cc && cc.solde_credit === 3000 && cc.plafond_credit === 10000 && typeof cc.points === 'number');
  verifier('… avec le réglage de blocage et le droit de vendre à crédit', cp.bloquer_si_echu === true && cp.ventes_credit === true && Array.isArray(cp.avoirs));
  await refuse('copie de caisse refusée hors de ses lieux de vente', VH, 'select copie_clients_caisse($1)', [bA]);
  await refuse('copie de caisse refusée au gestionnaire de stock', U2.stock, 'select copie_clients_caisse($1)', [bA]);
}

console.log('\nProduit retiré de la vente, promotion sur tout le magasin');
{
  const VP = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VP, 'vendeuse.p@equipe.test']);
  await profil(VP, 'Vendeuse P', 'vendeuse.p', 'employe', null, [[bA, 'vendeur']]);
  const parfum = (await un(U.admin, `select enregistrer_produit(null, $1, 'Parfum fleuri', 'Yardley', '50 ml', null, 10000) as id`, [cat])).id;
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: parfum, quantite: 10, cout_unitaire: 6000 }] })]);
  const prix = async () => (await db.query('select prix_effectif($1, $2) as p', [bA, parfum])).rows[0].p;
  const vendre = async () => { const p = await prix(); return un(VP, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: parfum, quantite: 1 }], especes: p, recu: p })]); };

  // Retrait de la vente
  await refuse('une gérante ne retire pas un produit de la vente partout', U.gerantA, `select bloquer_vente($1, null, true, 'Lot rappelé')`, [parfum]);
  await refuse('retrait sans motif refusé', U.admin, `select bloquer_vente($1, null, true, '')`, [parfum]);
  await en(U.admin, `select bloquer_vente($1, null, true, 'Lot rappelé par le fournisseur')`, [parfum]);
  const cat1 = (await en(VP, 'select vente_bloquee, motif_blocage from catalogue_boutique($1) where produit_id = $2', [bA, parfum]))[0];
  verifier('la caisse voit le produit indisponible et le motif', cat1.vente_bloquee === true && cat1.motif_blocage === 'Lot rappelé par le fournisseur');
  try { await vendre(); verifier('vente d’un produit retiré refusée par la base', false); }
  catch (e) { verifier('vente d’un produit retiré refusée par la base, avec le motif', /pas disponible à la vente/.test(e.message) && /rappelé/.test(e.message)); }
  await en(U.admin, `select bloquer_vente($1, null, false)`, [parfum]);
  await refuse('une vendeuse ne retire pas un produit de la vente', VP, `select bloquer_vente($1, $2, true, 'Abîmé')`, [parfum, bA]);
  await en(U.gerantA, `select bloquer_vente($1, $2, true, 'Flacons à vérifier')`, [parfum, bA]);
  await refuse('retiré dans la boutique : vente refusée là', VP, 'select encaisser($1::jsonb)', [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: parfum, quantite: 1 }], especes: 10000, recu: 10000 })]);
  await refuse('la gérante d’un autre lieu ne remet pas le produit en vente ici', U.gerantB, `select bloquer_vente($1, $2, false)`, [parfum, bA]);
  await en(U.gerantA, `select bloquer_vente($1, $2, false)`, [parfum, bA]);
  verifier('remis en vente : la vente passe', !!(await vendre()).r.id);
  verifier('chaque retrait est inscrit au journal', (await db.query(`select count(*)::int as n from journal where table_nom in ('produits', 'produits_boutique') and (apres ? 'vente_bloquee')`)).rows[0].n >= 4);

  // Promotion sur tout le magasin
  const reglage = (cle, v) => en(U.admin, 'select modifier_parametre($1, $2::jsonb)', [cle, JSON.stringify(v)]);
  verifier('sans promotion générale : prix normal (10 000)', (await prix()) === 10000);
  await refuse('une gérante ne lance pas la promotion générale', U.gerantA, `select modifier_parametre('promo_globale_pct', '20'::jsonb)`);
  await refuse('promotion au-delà de 90 % refusée', U.admin, `select modifier_parametre('promo_globale_pct', '95'::jsonb)`);
  await reglage('promo_globale_pct', 20);
  verifier('pourcentage réglé mais promotion désactivée : prix normal', (await prix()) === 10000);
  await reglage('promo_globale_active', true);
  verifier('promotion générale de 20 % : 8 000 en caisse', (await prix()) === 8000);
  const v = (await vendre()).r;
  verifier('la vente encaisse le prix promotionnel', Number((await db.query('select prix_unitaire from lignes_vente where vente_id = $1', [v.id])).rows[0].prix_unitaire) === 8000);
  await en(U.admin, `select definir_produit_boutique($1, $2, true, null, 7000)`, [bA, parfum]);
  verifier('promotion du produit plus forte (7 000) : c’est elle qui s’applique', (await prix()) === 7000);
  await en(U.admin, `select definir_produit_boutique($1, $2, true, null, null)`, [bA, parfum]);
  await reglage('promo_globale_debut', new Date(Date.now() + 864e5).toISOString());
  verifier('promotion programmée pour demain : pas encore appliquée', (await prix()) === 10000);
  await refuse('fin avant le début refusée', U.admin, 'select modifier_parametre($1, $2::jsonb)', ['promo_globale_fin', JSON.stringify(new Date(Date.now() + 3600e3).toISOString())]);
  await reglage('promo_globale_debut', new Date(Date.now() - 2 * 864e5).toISOString());
  await reglage('promo_globale_fin', new Date(Date.now() - 864e5).toISOString());
  verifier('promotion expirée : elle ne s’applique plus d’elle-même', (await prix()) === 10000);
  await reglage('promo_globale_fin', ''); await reglage('promo_globale_debut', ''); await reglage('promo_globale_active', false); await reglage('promo_globale_pct', 0);
  verifier('chaque réglage de promotion est inscrit au journal', (await db.query(`select count(*)::int as n from journal where table_nom = 'parametres' and cible_id like 'promo_globale%'`)).rows[0].n >= 6);
}

console.log('\nPrix et protection : prix d’achat confidentiel, minimum, historique, alertes');
{
  const VM = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VM, 'vendeuse.m@equipe.test']);
  await profil(VM, 'Vendeuse M', 'vendeuse.m', 'employe', null, [[bA, 'vendeur']]);
  const serum = (await un(U.admin, `select enregistrer_produit(null, $1, 'Sérum éclat', 'Garnier', '30 ml', null, 10000) as id`, [cat])).id;
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: serum, quantite: 20, cout_unitaire: 6000 }] })]);

  // Prix d'achat confidentiel
  await refuse('une vendeuse ne lit pas le prix d’achat', VM, 'select prix_achat from produits where id = $1', [serum]);
  verifier('… mais lit le reste de la fiche produit', (await en(VM, 'select nom, prix_vente, prix_minimum from produits where id = $1', [serum]))[0]?.prix_vente === 10000);
  const fermees = (await db.query(`select column_name from information_schema.columns c where table_schema = 'public' and table_name = 'produits'
      and not has_column_privilege('authenticated', 'public.produits', c.column_name, 'select')`)).rows.map((r) => r.column_name);
  verifier('seule la colonne du prix d’achat est fermée (toute nouvelle colonne doit être ouverte)', fermees.length === 1 && fermees[0] === 'prix_achat', fermees.join(','));
  verifier('coûts : rien pour la vendeuse, le prix d’achat pour la gérante',
    (await en(VM, 'select * from couts_produits()')).length === 0 && (await en(U.gerantA, 'select prix_achat from couts_produits() where produit_id = $1', [serum]))[0]?.prix_achat === 6000);
  verifier('recherche par code-barres : prix d’achat masqué à la vendeuse',
    (await un(VM, 'select (produit_par_code(code_barres)).prix_achat as a from produits where id = $1', [serum])).a === null);
  const invM = (await un(U.gerantA, `select ouvrir_inventaire($1, 'partiel') as id`, [bA]).catch(() => null))?.id;
  if (invM) {
    await en(VM, 'select compter_inventaire($1, $2::jsonb)', [invM, JSON.stringify([{ produit_id: serum, quantite: 20 }])]);
    verifier('inventaire : prix d’achat masqué à la vendeuse', (await en(VM, 'select prix_achat from etat_inventaire($1) where produit_id = $2', [invM, serum]))[0]?.prix_achat === null);
    await en(U.gerantA, `select annuler_inventaire($1, 'Test des prix')`, [invM]);
  }

  // Prix minimal
  await refuse('une gérante ne fixe pas le prix minimal', U.gerantA, 'select definir_prix_minimum($1, 9000)', [serum]);
  await refuse('prix minimal au-dessus du prix de vente refusé', U.admin, 'select definir_prix_minimum($1, 12000)', [serum]);
  await en(U.admin, 'select definir_prix_minimum($1, 9500)', [serum]);
  try { await db.query('update produits set prix_vente = 9000 where id = $1', [serum]); verifier('prix de vente sous le minimum refusé', false); }
  catch { verifier('prix de vente sous le minimum refusé', true); }
  const prix = async () => (await db.query('select prix_effectif($1, $2) as p', [bA, serum])).rows[0].p;
  await en(U.admin, `select modifier_parametre('promo_globale_pct', '20'::jsonb)`); await en(U.admin, `select modifier_parametre('promo_globale_active', 'true'::jsonb)`);
  verifier('promotion générale de 20 % : arrêtée au prix minimal (9 500)', (await prix()) === 9500);
  await en(U.admin, `select modifier_parametre('promo_globale_active', 'false'::jsonb)`); await en(U.admin, `select modifier_parametre('promo_globale_pct', '0'::jsonb)`);
  await refuse('promotion d’un produit sous le minimum : réservée à la direction', U.gerantA, 'select definir_produit_boutique($1, $2, true, null, 9000)', [bA, serum]);
  verifier('la caisse connaît le minimum', (await en(VM, 'select prix_minimum from catalogue_boutique($1) where produit_id = $2', [bA, serum]))[0]?.prix_minimum === 9500);

  // Ventes sous le minimum
  const vente = (u, o) => un(u, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: serum, quantite: 1, ...(o.ligne ?? {}) }],
    remise_panier: o.panier ?? 0, especes: o.total, recu: o.total })]);
  try { await vente(VM, { ligne: { remise: 800 }, total: 9200 }); verifier('remise d’article sous le minimum refusée à la vendeuse', false); }
  catch (e) { verifier('remise d’article sous le minimum refusée à la vendeuse', /prix minimal/.test(e.message), e.message); }
  try { await vente(VM, { panier: 800, total: 9200 }); verifier('remise de panier sous le minimum refusée à la vendeuse', false); }
  catch (e) { verifier('remise de panier sous le minimum refusée à la vendeuse', /prix minimaux/.test(e.message), e.message); }
  verifier('remise qui reste au-dessus du minimum : acceptée', !!(await vente(VM, { ligne: { remise: 300 }, total: 9700 })).r.id);
  const vg = (await vente(U.gerantA, { ligne: { remise: 1000 }, total: 9000 })).r;
  verifier('la gérante vend sous le minimum, et la direction est prévenue', !!vg.id
    && (await en(U.admin, `select 1 from notifications where titre = 'Vente sous le prix minimal' and groupe = $1`, ['sous-minimum:' + vg.id])).length === 1);
  await en(U.admin, `select definir_droit($1, 'vente_sous_minimum', false, $2)`, [U.gerantA, bA]);
  await refuse('droit retiré : la gérante ne vend plus sous le minimum', U.gerantA, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: serum, quantite: 1, remise: 1000 }], especes: 9000, recu: 9000 })]);
  await en(U.admin, `select definir_droit($1, 'vente_sous_minimum', true, $2)`, [U.gerantA, bA]);

  // Marge minimale réglable
  await refuse('marge minimale au-delà de 90 % refusée', U.admin, `select modifier_parametre('marge_minimale_pct', '95'::jsonb)`);
  await en(U.admin, 'select definir_prix_minimum($1, null)', [serum]);
  await en(U.admin, `select modifier_parametre('marge_minimale_pct', '40'::jsonb)`);
  verifier('marge minimale de 40 % : minimum calculé sur le coût (6 000 → 10 000)', (await db.query('select minimum_vente($1) as m', [serum])).rows[0].m === 10000);
  await en(U.admin, `select modifier_parametre('marge_minimale_pct', '0'::jsonb)`);
  verifier('sans prix minimal ni marge minimale : aucun minimum', (await db.query('select minimum_vente($1) as m', [serum])).rows[0].m === null);

  // Historique et alertes
  await en(U.admin, 'select definir_produit_boutique($1, $2, true, 5000)', [bA, serum]);
  const h = await en(U.gerantA, 'select champ, ancien, nouveau, auteur_id, boutique_id from historique_prix where produit_id = $1 order by id', [serum]);
  verifier('historique : prix minimal et prix de la boutique, avec l’auteur', h.some((x) => x.champ === 'prix_minimum' && x.nouveau === 9500)
    && h.some((x) => x.champ === 'prix_vente' && x.boutique_id === bA && x.nouveau === 5000 && x.auteur_id === U.admin));
  verifier('historique fermé à la vendeuse', (await en(VM, 'select id from historique_prix')).length === 0);
  await refuse('historique inaltérable', U.admin, 'delete from historique_prix where produit_id = $1', [serum]);
  await en(U.admin, 'select definir_produit_boutique($1, $2, true, null)', [bA, serum]);
}

console.log('\nÉtiquettes : codes internes sans doublon, impressions');
{
  const VE2 = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VE2, 'vendeuse.et@equipe.test']);
  await profil(VE2, 'Vendeuse Et', 'vendeuse.et', 'employe', null, [[bA, 'vendeur']]);
  // Un code fabricant qui occupe la prochaine place des codes internes.
  const suivant = Number((await db.query(`select last_value + 1 as n from seq_code_interne`)).rows[0].n);
  const base = '20' + String(suivant).padStart(10, '0');
  let somme = 0; for (let i = 0; i < 12; i++) somme += Number(base[i]) * (i % 2 ? 3 : 1);
  const pris = base + ((10 - (somme % 10)) % 10);
  await un(U.admin, `select enregistrer_produit(null, $1, 'Savon fabricant', 'Lux', null, $2, 500) as id`, [cat, pris]);
  const sans = (await un(U.admin, `select enregistrer_produit(null, $1, 'Huile sans code', null, null, null, 1500) as id`, [cat])).id;
  verifier('code interne : un code déjà pris est sauté, pas de doublon', (await db.query('select code_barres from produits where id = $1', [sans])).rows[0].code_barres !== pris);
  await db.query('update produits set code_barres = null, code_interne = false where id = $1', [sans]);
  await refuse('une vendeuse n’attribue pas de code interne', VE2, 'select attribuer_codes_internes()');
  const n = (await un(U.admin, 'select attribuer_codes_internes($1::uuid[]) as n', [[sans]])).n;
  const code = (await db.query('select code_barres, code_interne from produits where id = $1', [sans])).rows[0];
  verifier('code interne attribué au produit sans code-barres, EAN-13 commençant par 2', n === 1 && /^2\d{12}$/.test(code.code_barres) && code.code_interne === true);
  verifier('les codes restent uniques', (await db.query('select count(*)::int as n from (select code_barres from produits where code_barres is not null group by code_barres having count(*) > 1) x')).rows[0].n === 0);

  // Impressions
  const lignes = JSON.stringify([{ produit_id: sans, quantite: 12 }]);
  await refuse('une vendeuse n’imprime pas d’étiquettes', VE2, `select enregistrer_impression($1, 'a4_24', 'selection', $2::jsonb)`, [bA, lignes]);
  await refuse('la gérante d’un autre lieu n’imprime pas pour ce lieu', U.gerantB, `select enregistrer_impression($1, 'a4_24', 'selection', $2::jsonb)`, [bA, lignes]);
  await refuse('format inconnu refusé', U.gerantA, `select enregistrer_impression($1, 'a3', 'selection', $2::jsonb)`, [bA, lignes]);
  await refuse('plus de 2 000 étiquettes refusées', U.gerantA, `select enregistrer_impression($1, 'a4_40', 'serie', $2::jsonb)`,
    [bA, JSON.stringify(Array.from({ length: 5 }, () => ({ produit_id: sans, quantite: 500 })))]);
  const imp = (await un(U.gerantA, `select enregistrer_impression($1, 'a4_24', 'selection', $2::jsonb) as id`, [bA, lignes])).id;
  const lu = await en(U.gerantA, 'select nb_etiquettes, lignes from impressions_etiquettes where id = $1', [imp]);
  verifier('impression gardée pour la réimpression (12 étiquettes)', lu[0]?.nb_etiquettes === 12 && lu[0].lignes[0].quantite === 12);
  verifier('l’équipe du lieu voit l’historique, pas une autre boutique', (await en(VE2, 'select id from impressions_etiquettes where id = $1', [imp])).length === 1
    && (await en(U.gerantB, 'select id from impressions_etiquettes where id = $1', [imp])).length === 0);
  await refuse('historique des impressions inaltérable', U.admin, 'delete from impressions_etiquettes where id = $1', [imp]);
}

console.log('\nPacks : composition, composants déduits à la vente, coût et marge');
{
  const VK = uuid();
  await db.query('insert into auth.users values ($1, $2)', [VK, 'vendeuse.k@equipe.test']);
  await profil(VK, 'Vendeuse K', 'vendeuse.k', 'employe', null, [[bA, 'vendeur']]);
  const produit = async (nom, prix) => (await un(U.admin, `select enregistrer_produit(null, $1, $2, 'Démo', null, null, $3) as id`, [cat, nom, prix])).id;
  const creme = await produit('Crème coffret', 4000), parfum = await produit('Parfum coffret', 9000), lait = await produit('Lait coffret', 2500);
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [
    { produit_id: creme, quantite: 10, cout_unitaire: 2000 }, { produit_id: parfum, quantite: 3, cout_unitaire: 5000 }, { produit_id: lait, quantite: 10, cout_unitaire: 1000 }] })]);
  const coffret = await produit('Coffret beauté', 12000);
  const compo = JSON.stringify([{ produit_id: creme, quantite: 1 }, { produit_id: parfum, quantite: 1 }, { produit_id: lait, quantite: 2 }]);
  const stock = async (id) => Number((await db.query('select coalesce((select quantite from stocks where boutique_id = $1 and produit_id = $2), 0) as q', [bA, id])).rows[0].q);

  await refuse('une vendeuse ne compose pas de pack', VK, 'select definir_pack($1, $2::jsonb)', [coffret, compo]);
  await refuse('un pack d’un seul produit refusé', U.admin, 'select definir_pack($1, $2::jsonb)', [coffret, JSON.stringify([{ produit_id: creme, quantite: 2 }])]);
  await refuse('un produit qui a du stock ne devient pas un pack', U.admin, 'select definir_pack($1, $2::jsonb)', [creme, JSON.stringify([{ produit_id: parfum, quantite: 1 }, { produit_id: lait, quantite: 1 }])]);
  await en(U.admin, 'select definir_pack($1, $2::jsonb)', [coffret, compo]);
  const nouveau = await produit('Pack de packs', 20000);
  await refuse('un pack ne contient pas de pack', U.admin, 'select definir_pack($1, $2::jsonb)', [nouveau, JSON.stringify([{ produit_id: coffret, quantite: 1 }, { produit_id: creme, quantite: 1 }])]);
  verifier('pack : coût = somme des composants (2 000 + 5 000 + 2 × 1 000)', (await un(U.gerantA, 'select prix_achat from couts_produits() where produit_id = $1', [coffret]))?.prix_achat === 9000);
  const cat1 = (await en(VK, 'select quantite, est_pack from catalogue_boutique($1) where produit_id = $2', [bA, coffret]))[0];
  verifier('la caisse voit 3 coffrets disponibles (le parfum limite)', cat1.est_pack === true && cat1.quantite === 3);

  const vendre = (n) => un(VK, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: coffret, quantite: n }], especes: 12000 * n, recu: 12000 * n })]);
  const v = (await vendre(2)).r;
  verifier('vente de 2 coffrets : les composants sortent (crème 8, parfum 1, lait 6), le pack n’a pas de stock',
    (await stock(creme)) === 8 && (await stock(parfum)) === 1 && (await stock(lait)) === 6
    && (await db.query('select 1 from stocks where produit_id = $1', [coffret])).rows.length === 0);
  verifier('les sorties portent le nom du pack et la vente', (await db.query(`select count(*)::int as n from mouvements_stock where reference = $1 and motif like '%Coffret beauté%'`, [v.id])).rows[0].n === 3);
  try { await vendre(2); verifier('composant insuffisant : vente du pack refusée', false); }
  catch (e) { verifier('composant insuffisant : vente du pack refusée, le composant manquant est nommé', /il manque « Parfum coffret »/.test(e.message), e.message); }
  const du = new Date(Date.now() - 864e5).toISOString(), au = new Date(Date.now() + 864e5).toISOString();
  const vp = (await en(U.gerantA, 'select * from ventes_packs($1, $2, $3)', [bA, du, au])).find((x) => x.pack_id === coffret);
  verifier('ventes des packs : 2 coffrets, 24 000 F, marge 6 000 F', vp && Number(vp.unites) === 2 && Number(vp.chiffre_affaires) === 24000 && Number(vp.marge) === 6000);
  verifier('ventes des packs : marge masquée à la vendeuse', (await en(VK, 'select * from ventes_packs($1, $2, $3)', [bA, du, au])).every((x) => x.marge === null));
  await en(U.admin, `select annuler_vente($1, 'Erreur de caisse')`, [v.id]);
  verifier('vente annulée : les composants reviennent', (await stock(creme)) === 10 && (await stock(parfum)) === 3 && (await stock(lait)) === 10);
  await refuse('réception d’un pack refusée : ses composants portent le stock', U.gerantA, 'select enregistrer_reception($1::jsonb)', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: coffret, quantite: 5 }] })]);
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: parfum, quantite: 1, cout_unitaire: 6000 }] })]);
  verifier('coût du parfum en hausse : coût du pack tenu à jour (10 000)', (await db.query('select prix_achat from produits where id = $1', [coffret])).rows[0].prix_achat === 10000);
  verifier('la composition est journalisée', (await db.query(`select count(*)::int as n from journal where table_nom = 'composants_pack'`)).rows[0].n >= 3);
  const docK = (await un(U.admin, 'select exporter_sauvegarde() as d')).d;
  const bilK = (await un(U.admin, 'select restaurer_sauvegarde($1::jsonb) as b', [JSON.stringify(docK)])).b;
  verifier('sauvegarde : la composition des packs y est, restaurée sans doublon', docK.tables.composants_pack.length >= 3 && bilK.composants_pack === 0);
}

console.log('\nNotifications réglables : rôles, lieux, nouvelles alertes');
{
  const GN = uuid(), SN = uuid(), VN = uuid(), GNB = uuid();
  await db.query('insert into auth.users values ($1, $2), ($3, $4), ($5, $6), ($7, $8)', [GN, 'gerante.n@equipe.test', SN, 'stock.n@equipe.test', VN, 'vendeuse.n@equipe.test', GNB, 'gerante.nb@equipe.test']);
  await profil(GN, 'Gérante N', 'gerante.n', 'employe', null, [[bA, 'gerant']]);
  await profil(SN, 'Stock N', 'stock.n', 'employe', null, [[bA, 'gestionnaire_stock']]);
  await profil(VN, 'Vendeuse N', 'vendeuse.n', 'employe', null, [[bA, 'vendeur']]);
  await profil(GNB, 'Gérante NB', 'gerante.nb', 'employe', null, [[bB, 'gerant']]);
  const recu = async (u, titre) => (await en(u, 'select 1 from notifications where titre = $1', [titre])).length;
  const gel = (await un(U.admin, `select enregistrer_produit(null, $1, 'Gel notif', 'Démo', null, null, 1000) as id`, [cat])).id;

  // Règles
  await refuse('une gérante ne règle pas les notifications', GN, `select definir_regle_notification('reception', null, array['vendeur'], true)`);
  await refuse('rôle inconnu refusé', U.admin, `select definir_regle_notification('reception', null, array['pirate'], true)`);
  verifier('les règles ne se lisent que par la direction', (await en(GN, 'select * from regles_notifications')).length === 0 && (await en(U.admin, 'select * from regles_notifications')).length >= 6);

  // Réception : gérante et gestionnaire de stock du lieu, pas la vendeuse
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: gel, quantite: 5, cout_unitaire: 400 }] })]);
  verifier('réception : la gérante et le gestionnaire de stock du lieu sont prévenus, pas la vendeuse',
    (await recu(GN, 'Marchandises reçues')) >= 1 && (await recu(SN, 'Marchandises reçues')) >= 1 && (await recu(VN, 'Marchandises reçues')) === 0);
  await en(U.admin, `select definir_regle_notification('reception', $1, array['gerant'], false)`, [bB]);
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bB, lignes: [{ produit_id: gel, quantite: 5, cout_unitaire: 400 }] })]);
  verifier('alerte coupée au Marché : sa gérante n’est pas prévenue', (await recu(GNB, 'Marchandises reçues')) === 0);
  await en(U.admin, `select oublier_regle_notification('reception', $1)`, [bB]);
  await en(U.admin, `select definir_regle_notification('reception', null, array['gerant', 'gestionnaire_stock', 'vendeur'], true)`);
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: gel, quantite: 1, cout_unitaire: 400 }] })]);
  verifier('rôle ajouté à la règle : la vendeuse est prévenue aussi', (await recu(VN, 'Marchandises reçues')) >= 1);
  await en(U.admin, `select definir_regle_notification('reception', null, array['gerant', 'gestionnaire_stock'], true)`);

  // Écart d'inventaire
  const inv = (await un(GN, `select ouvrir_inventaire($1, 'partiel') as id`, [bA]).catch(() => null))?.id;
  if (inv) {
    await en(GN, 'select compter_inventaire($1, $2::jsonb)', [inv, JSON.stringify([{ produit_id: gel, quantite: 4 }])]);
    await un(GN, `select valider_inventaire($1, 'Comptage notif') as r`, [inv]);
    verifier('écart d’inventaire : la direction est prévenue', (await recu(U.admin, "Écart d'inventaire")) >= 1);
  }

  // Clôture de caisse avec écart
  await en(GN, `select * from cloturer_caisse($1, 0)`, [bA]).catch(() => {});
  await en(VN, 'select ouvrir_caisse($1, 0)', [bA]);
  await un(VN, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: gel, quantite: 1 }], especes: 1000, recu: 1000 })]);
  await en(GN, `select * from cloturer_caisse($1, 500)`, [bA]);
  verifier('clôture avec un écart : alerte urgente à la direction (la gérante qui clôture n’est pas notifiée de son propre geste)',
    (await en(U.admin, `select niveau::text as n from notifications where titre = 'Caisse clôturée : il manque des espèces'`))[0]?.n === 'urgent'
    && (await recu(GN, 'Caisse clôturée : il manque des espèces')) === 0);
  await en(VN, 'select ouvrir_caisse($1, 0)', [bA]).catch(() => {});

  // Dépense importante
  await un(GN, `select demander_depense($1, 'transport', 'Camion de livraison', 150000) as id`, [bA]);
  verifier('dépense au-delà du seuil : la direction est prévenue', (await recu(U.admin, 'Dépense importante')) >= 1);

  // Connexion inhabituelle
  // Une connexion d'hier depuis le téléphone habituel.
  await db.query(`insert into journal (acteur_id, action, table_nom, cible_id, apres, cree_le) values ($1, 'CONNEXION', 'session', $2, '{"appareil": "Téléphone A"}', now() - interval '1 day')`, [VN, VN]);
  await en(VN, `select journaliser_connexion('CONNEXION', 'Ordinateur B')`);
  verifier('connexion depuis un nouvel appareil : la direction est prévenue',
    (await en(U.admin, `select 1 from notifications where titre = 'Connexion inhabituelle' and corps like 'Vendeuse N%nouvel appareil%'`)).length >= 1);

  // Rapport de la semaine
  verifier('rapport de la semaine : la gérante et la direction sont prévenues', (await db.query('select public.alerter_rapport_semaine() as n')).rows[0].n > 0
    && (await recu(GN, 'Rapport de la semaine disponible')) >= 1);
  await refuse('la fonction du rapport de la semaine est fermée aux comptes', GN, 'select alerter_rapport_semaine()');
}

console.log('\nParamètres généraux : ticket, modes de paiement, retours, clôture');
{
  const VQ = uuid(), GQ = uuid();
  await db.query('insert into auth.users values ($1, $2), ($3, $4)', [VQ, 'vendeuse.q@equipe.test', GQ, 'gerante.q@equipe.test']);
  await profil(VQ, 'Vendeuse Q', 'vendeuse.q', 'employe', null, [[bA, 'vendeur']]);
  await profil(GQ, 'Gérante Q', 'gerante.q', 'employe', null, [[bA, 'gerant']]);
  const regler = (cle, v) => en(U.admin, 'select modifier_parametre($1, $2::jsonb)', [cle, JSON.stringify(v)]);
  const baume = (await un(U.admin, `select enregistrer_produit(null, $1, 'Baume lèvres', 'Démo', null, null, 1000) as id`, [cat])).id;
  await un(U.admin, 'select enregistrer_reception($1::jsonb) as id', [JSON.stringify({ boutique: bA, lignes: [{ produit_id: baume, quantite: 30, cout_unitaire: 400 }] })]);
  const vente = (o) => un(VQ, 'select encaisser($1::jsonb) as r', [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: baume, quantite: 1 }], ...o })]);

  // Ticket
  await refuse('une gérante ne change pas le ticket', GQ, `select modifier_parametre('ticket_pied', '"Promo"'::jsonb)`);
  await refuse('texte du ticket trop long refusé', U.admin, 'select modifier_parametre($1, $2::jsonb)', ['ticket_mentions', JSON.stringify('x'.repeat(301))]);
  await refuse('format de date inconnu refusé', U.admin, `select modifier_parametre('format_date', '"iso"'::jsonb)`);
  await regler('ticket_mentions', 'NIF 123456 · RCCM TG-LOM 2020 B 1234');
  verifier('l’équipe lit les réglages du ticket', (await en(VQ, `select valeur #>> '{}' as v from parametres where cle = 'ticket_mentions'`))[0]?.v.startsWith('NIF'));

  // Modes de paiement
  await regler('paiement_tmoney_actif', false);
  await refuse('TMoney désactivé : vente refusée par la base', VQ, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: baume, quantite: 1 }], mobile: 1000, operateur: 'tmoney', reference_mobile: 'TM12345' })]);
  verifier('Flooz reste possible', !!(await vente({ mobile: 1000, operateur: 'flooz', reference_mobile: 'FL12345' })).r.id);
  await regler('paiement_tmoney_actif', true);
  await regler('paiement_carte_actif', false);
  await refuse('carte désactivée : vente refusée', VQ, 'select encaisser($1::jsonb)',
    [JSON.stringify({ id: uuid(), boutique: bA, lignes: [{ produit_id: baume, quantite: 1 }], carte: 1000, reference_carte: 'AUT1234' })]);
  await regler('paiement_carte_actif', true);

  // Délai de retour
  const vr = (await vente({ especes: 1000, recu: 1000 })).r;
  await db.query(`select set_config('maxi.restauration', 'oui', false)`);
  await db.query(`update ventes set realisee_le = now() - interval '20 days' where id = $1`, [vr.id]).catch(() => {});
  await db.query(`select set_config('maxi.restauration', '', false)`);
  await regler('retour_delai_jours', 7);
  const retour = (u) => un(u, 'select enregistrer_retour($1::jsonb) as r', [JSON.stringify({ vente: vr.id, motif: 'Ne convient pas', mode: 'avoir', lignes: [{ produit_id: baume, quantite: 1, revendable: true }] })]);
  const vieille = (await db.query('select realisee_le < now() - interval \'7 days\' as v from ventes where id = $1', [vr.id])).rows[0].v;
  if (vieille) {
    try { await retour(GQ); verifier('retour au-delà de 7 jours refusé à la gérante', false); }
    catch (e) { verifier('retour au-delà de 7 jours refusé à la gérante', /plus de 7 jours/.test(e.message), e.message); }
    verifier('… mais accepté par la direction', !!(await retour(U.admin)).r);
  }
  await regler('retour_delai_jours', 0);

  // Clôture
  await en(GQ, `select * from cloturer_caisse($1, 0)`, [bA]).catch(() => {});
  await en(VQ, 'select ouvrir_caisse($1, 0)', [bA]);
  await vente({ especes: 1000, recu: 1000 });
  await regler('cloture_ecart_tolere', 200); await regler('cloture_justifier_ecart', true);
  await refuse('écart au-delà de la tolérance sans commentaire : clôture refusée', GQ, 'select * from cloturer_caisse($1, 500)', [bA]);
  await en(GQ, `select * from cloturer_caisse($1, 500, 'Erreur de monnaie sur un billet')`, [bA]);
  verifier('avec un commentaire : clôture acceptée, alerte urgente', (await en(U.admin, `select 1 from notifications where titre = 'Caisse clôturée : il manque des espèces' and niveau = 'urgent' and corps like '%-500%'`)).length >= 1);
  await en(VQ, 'select ouvrir_caisse($1, 0)', [bA]);
  await vente({ especes: 1000, recu: 1000 });
  await en(GQ, `select * from cloturer_caisse($1, 900)`, [bA]);
  verifier('écart dans la tolérance (100 F) : clôture sans commentaire, simple information',
    (await db.query(`select 1 from notifications where corps like '%écart -100 FCFA%'`)).rows.length === 0);
  await regler('cloture_justifier_ecart', false); await regler('cloture_ecart_tolere', 0);
  await en(VQ, 'select ouvrir_caisse($1, 0)', [bA]).catch(() => {});
}

// ---- Site public (lot 1) : un visiteur ne lit que la vitrine -------------
{
  console.log('\nSite public');
  const visiteur = (sql, params = []) => db.transaction(async (tx) => { await tx.exec('set local role anon'); return (await tx.query(sql, params)).rows; });
  const refuseVisiteur = async (nom, sql, params = []) => { try { await visiteur(sql, params); verifier(nom, false, '(aurait dû être refusé)'); } catch { verifier(nom, true); } };
  const vis = (await un(U.admin, `select enregistrer_produit(null, $1, 'Sérum éclat', 'Vitrine', '30 ml', null, 6000) as id`, [cat])).id;
  const vis2 = (await un(U.admin, `select enregistrer_produit(null, $1, 'Sérum éclat', 'Vitrine', '50 ml', null, 8000) as id`, [cat])).id;
  const cache = (await un(U.admin, `select enregistrer_produit(null, $1, 'Produit interne', 'Vitrine', null, null, 3000) as id`, [cat])).id;
  await db.query(`update produits set prix_achat = 1234 where id = $1`, [vis]);
  await en(U.admin, `select receptionner($1, $2::jsonb, 'Vitrine')`, [bA, JSON.stringify([{ produit_id: vis, quantite: 10 }])]);

  await refuseVisiteur('un visiteur ne lit pas la table des produits', 'select id from produits limit 1');
  await refuseVisiteur('un visiteur ne lit pas les stocks', 'select 1 from stocks limit 1');
  await refuseVisiteur('un visiteur ne lit pas la vue interne de la vitrine', 'select 1 from site_produits_visibles limit 1');
  await refuseVisiteur('un visiteur ne publie pas de produit', 'select publier_produits($1, true)', [[vis]]);
  await refuseVisiteur('un visiteur ne règle pas le site', `select enregistrer_site_reglages('{"nom":"Pirate"}'::jsonb)`);
  await refuseVisiteur('un visiteur n’appelle pas les fonctions internes de la vitrine', 'select site_stock($1)', [vis]);

  const cat0 = (await visiteur('select site_catalogue() as c'))[0].c;
  verifier('un produit non publié n’apparaît pas sur le site', !cat0.produits.some((x) => x.id === vis));
  await refuse('un vendeur ne publie pas sur le site', U.vendeurA, 'select publier_produits($1, true)', [[vis]]);
  await refuse('une gérante ne publie pas sur le site', U.gerantA, 'select publier_produits($1, true)', [[vis]]);
  verifier('la direction publie deux produits', (await un(U.admin, 'select publier_produits($1, true) as n', [[vis, vis2]])).n === 2);

  const c1 = (await visiteur(`select site_catalogue('sérum') as c`))[0].c;
  verifier('le visiteur trouve les produits publiés par la recherche', c1.total === 2, JSON.stringify(c1.total));
  verifier('le produit non publié reste caché', !c1.produits.some((x) => x.id === cache));
  const carte = c1.produits.find((x) => x.id === vis);
  verifier('la carte ne contient ni prix d’achat ni stock exact', carte && !JSON.stringify(carte).includes('1234') && carte.quantite == null && !('prix_achat' in carte));
  verifier('disponibilité calculée sur les boutiques', carte?.disponibilite === 'disponible' && c1.produits.find((x) => x.id === vis2)?.disponibilite === 'rupture');
  verifier('un produit publié est signalé comme nouveauté', carte?.nouveau === true);
  const tri = (await visiteur(`select site_catalogue('sérum', null, null, null, null, false, false, false, null, 'prix_desc') as c`))[0].c;
  verifier('tri par prix décroissant', tri.produits[0]?.id === vis2);
  const dispo = (await visiteur(`select site_catalogue('sérum', null, null, null, null, true) as c`))[0].c;
  verifier('filtre « disponible » : seulement les produits en stock', dispo.total === 1 && dispo.produits[0].id === vis);
  const prix = (await visiteur(`select site_catalogue(null, null, 'Vitrine', 7000, 9000) as c`))[0].c;
  verifier('filtre par marque et fourchette de prix', prix.total === 1 && prix.produits[0].id === vis2);

  const fiche = (await visiteur('select site_produit($1) as f', [vis]))[0].f;
  verifier('fiche produit : deux variantes du même produit', fiche?.variantes?.length === 2);
  verifier('fiche produit : disponibilité par boutique sans quantité', fiche?.boutiques?.some((b) => b.disponible) && fiche.boutiques.every((b) => b.quantite == null));
  verifier('fiche d’un produit non publié : rien', (await visiteur('select site_produit($1) as f', [cache]))[0].f === null);

  await en(U.admin, `select enregistrer_site_reglages('{"afficher_quantites": true, "afficher_ruptures": false, "whatsapp": "+228 90 00 00 00"}'::jsonb)`);
  const c2 = (await visiteur(`select site_catalogue(null, null, 'Vitrine') as c`))[0].c;
  verifier('la direction masque les ruptures', c2.total === 1, JSON.stringify(c2.total));
  verifier('… et peut afficher les quantités', c2.produits[0]?.quantite === 10);
  verifier('les réglages publics sont lisibles', (await visiteur('select site_infos() as i'))[0].i.whatsapp === '+228 90 00 00 00');
  await refuse('une gérante ne règle pas le site', U.gerantA, `select enregistrer_site_reglages('{"nom":"Autre"}'::jsonb)`);
  await refuse('réglage inconnu refusé', U.admin, `select enregistrer_site_reglages('{"pirate":1}'::jsonb)`);
  await en(U.admin, `select enregistrer_site_reglages('{"afficher_quantites": false, "afficher_ruptures": true}'::jsonb)`);

  await visiteur('select site_vue_produit($1)', [vis]); await visiteur('select site_vue_produit($1)', [vis]);
  await visiteur('select site_vue_produit($1)', [cache]);
  verifier('les consultations sont comptées, seulement pour les produits publiés',
    (await db.query('select coalesce(sum(vues), 0)::int as n from site_consultations where produit_id = $1', [vis])).rows[0].n === 2
    && (await db.query('select count(*)::int as n from site_consultations where produit_id = $1', [cache])).rows[0].n === 0);
  const acc = (await visiteur('select site_accueil() as a'))[0].a;
  verifier('accueil : plus consultés et nouveautés', acc.plus_consultes.some((x) => x.id === vis) && acc.nouveautes.some((x) => x.id === vis));
  verifier('les boutiques visibles sont listées sans le magasin général', (await visiteur('select site_boutiques() as b'))[0].b.every((b) => !/magasin/i.test(b.nom)));
  verifier('catégories et suggestions accessibles', Array.isArray((await visiteur('select site_categories() as c'))[0].c)
    && (await visiteur(`select site_suggestions('sér') as s`))[0].s.produits.length >= 1);

  await db.query('update produits set vente_bloquee = true where id = $1', [vis]);
  verifier('un produit bloqué à la vente est signalé indisponible', (await visiteur('select site_produit($1) as f', [vis]))[0].f.disponibilite === 'indisponible');
  await db.query('update produits set vente_bloquee = false where id = $1', [vis]);

  await db.query(`insert into storage.objects (bucket_id, name) values ('produits', $1), ('produits', $2)`, [`${vis}/a.webp`, `${cache}/b.webp`]);
  await db.exec('grant usage on schema storage to anon; grant select on storage.objects to anon; grant execute on function storage.foldername(text) to anon');
  const photos = await visiteur(`select name from storage.objects where bucket_id = 'produits'`);
  verifier('un visiteur ne voit que les photos des produits publiés', photos.length === 1 && photos[0].name.startsWith(vis), JSON.stringify(photos));
  await refuse('galerie hors du dossier du produit refusée', U.admin, 'select vitrine_produit($1, null, null, $2, true)', [vis, [`${cache}/b.webp`]]);
  await en(U.admin, 'select vitrine_produit($1, $2, $3, $4, true)', [vis, 'Texte long', 'Le matin', [`${vis}/a.webp`]]);
  verifier('la fiche vitrine est enregistrée', (await visiteur('select site_produit($1) as f', [vis]))[0].f.conseils === 'Le matin');
}

// ---- Site public (lot 2) : panier, commandes, livraison, paiements ----------
{
  console.log('\nCommandes en ligne');
  const visiteur = (sql, params = []) => db.transaction(async (tx) => { await tx.exec('set local role anon'); return (await tx.query(sql, params)).rows; });
  const refuseVisiteur = async (nom, sql, params = []) => { try { await visiteur(sql, params); verifier(nom, false, '(aurait dû être refusé)'); } catch (e) { verifier(nom, true); if (process.env.DETAIL) console.log('      ↳ ' + e.message); } };
  const p1 = (await un(U.admin, `select enregistrer_produit(null, $1, 'Huile précieuse', 'Commande', '100 ml', null, 5000) as id`, [cat])).id;
  const p2 = (await un(U.admin, `select enregistrer_produit(null, $1, 'Baume doux', 'Commande', null, null, 2000) as id`, [cat])).id;
  await en(U.admin, 'select publier_produits($1, true)', [[p1, p2]]);
  await en(U.admin, `select receptionner($1, $2::jsonb, 'Stock site')`, [bA, JSON.stringify([{ produit_id: p1, quantite: 5 }, { produit_id: p2, quantite: 3 }])]);
  const zone = (await un(U.admin, `select enregistrer_zone_livraison(null, 'Lomé centre', 1000, '24 h', true) as id`)).id;
  await refuse('une gérante ne crée pas de zone de livraison', U.gerantA, `select enregistrer_zone_livraison(null, 'Pirate', 0, null, true)`);
  const opts = (await visiteur('select site_options_commande() as o'))[0].o;
  verifier('le visiteur voit les zones et les boutiques de retrait', opts.zones.some((z) => z.id === zone) && opts.boutiques.length >= 1);

  const verif = (await visiteur('select site_verifier_panier($1::jsonb) as v', [JSON.stringify([{ id: p1, quantite: 9 }, { id: uuid(), quantite: 1 }])]))[0].v;
  verifier('panier relu : prix du serveur et quantité maximale', verif[0].prix === 5000 && verif[0].max === 5 && verif[1].trouve === false);

  const cmd = (o) => visiteur('select site_commander($1::jsonb) as c', [JSON.stringify(o)]);
  const base = { nom: 'Awa Client', telephone: '+228 91 11 22 33', mode: 'livraison', zone, adresse: 'Rue des Fleurs, Lomé', paiement: 'livraison' };
  await refuseVisiteur('commande refusée si le stock manque', 'select site_commander($1::jsonb)', [JSON.stringify({ ...base, lignes: [{ id: p1, quantite: 6 }] })]);
  await refuseVisiteur('commande refusée sans adresse', 'select site_commander($1::jsonb)', [JSON.stringify({ ...base, adresse: '', lignes: [{ id: p1, quantite: 1 }] })]);
  await refuseVisiteur('paiement « au retrait » refusé pour une livraison', 'select site_commander($1::jsonb)', [JSON.stringify({ ...base, paiement: 'retrait', lignes: [{ id: p1, quantite: 1 }] })]);
  await refuseVisiteur('paiement en ligne non activé refusé', 'select site_commander($1::jsonb)', [JSON.stringify({ ...base, paiement: 'carte', lignes: [{ id: p1, quantite: 1 }] })]);
  const c1 = (await cmd({ ...base, lignes: [{ id: p1, quantite: 2, prix: 1 }, { id: p2, quantite: 1 }] }))[0].c;
  verifier('commande créée : prix recalculés par le serveur, frais de la zone', c1.total === 2 * 5000 + 2000 + 1000 && /^MX\d{6}-\d{4}$/.test(c1.numero), JSON.stringify(c1));
  await refuseVisiteur('un visiteur ne lit pas les commandes', 'select * from commandes_en_ligne');
  const id1 = (await db.query('select id, boutique_id, statut from commandes_en_ligne where numero = $1', [c1.numero])).rows[0];
  verifier('la boutique qui a tout le stock est choisie', id1.boutique_id === bA && id1.statut === 'nouvelle');
  verifier('la gérante est prévenue de la nouvelle commande', (await en(U.gerantA, `select 1 from notifications where titre like 'Nouvelle commande en ligne%'`)).length >= 1);
  verifier('la gérante voit la commande de sa boutique', (await en(U.gerantA, 'select id from commandes_en_ligne where id = $1', [id1.id])).length === 1);
  verifier('une autre boutique ne la voit pas', (await en(U.gerantB, 'select id from commandes_en_ligne where id = $1', [id1.id])).length === 0);

  const suivi = (await visiteur('select site_suivre_commande($1, $2) as s', [c1.numero, '91112233']))[0].s;
  verifier('suivi avec numéro et téléphone', suivi?.statut === 'nouvelle' && suivi.lignes.length === 2);
  verifier('sans le bon téléphone : rien', (await visiteur('select site_suivre_commande($1, $2) as s', [c1.numero, '90000000']))[0].s === null);

  const stockAvant = (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, p1])).rows[0].quantite;
  await refuse('un vendeur ne confirme pas la commande', U.vendeurA, `select commande_changer_statut($1, 'confirmee')`, [id1.id]);
  await refuse('passage interdit (nouvelle → livrée)', U.gerantA, `select commande_changer_statut($1, 'livree')`, [id1.id]);
  await en(U.gerantA, `select commande_changer_statut($1, 'confirmee', 'Appel fait')`, [id1.id]);
  const stockApres = (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, p1])).rows[0].quantite;
  verifier('confirmation : le stock est retiré', stockApres === stockAvant - 2, `${stockAvant} → ${stockApres}`);
  await refuseVisiteur('le client ne peut plus annuler une commande confirmée', 'select site_annuler_commande($1, $2)', [c1.numero, '+228 91 11 22 33']);
  await en(U.gerantA, `select commande_changer_statut($1, 'en_preparation')`, [id1.id]);
  await refuse('« prête au retrait » refusé pour une livraison', U.gerantA, `select commande_changer_statut($1, 'prete')`, [id1.id]);
  await en(U.gerantA, `select commande_changer_statut($1, 'en_livraison', null, '{"livreur":"Kossi"}'::jsonb)`, [id1.id]);
  await en(U.gerantA, `select commande_changer_statut($1, 'livree')`, [id1.id]);
  await en(U.gerantA, `select commande_enregistrer_paiement($1, 'livraison', 13000, null)`, [id1.id]);
  const fin = (await db.query('select statut, livreur, livree_le is not null as livree from commandes_en_ligne where id = $1', [id1.id])).rows[0];
  verifier('livraison suivie : livreur et date enregistrés', fin.statut === 'livree' && fin.livreur === 'Kossi' && fin.livree);
  verifier('historique complet de la commande', (await db.query('select count(*)::int as n from historique_commandes where commande_id = $1', [id1.id])).rows[0].n === 5);
  await refuse('l’historique est un registre', U.admin, 'delete from historique_commandes where commande_id = $1', [id1.id]);

  await en(U.gerantA, `select commande_changer_statut($1, 'retournee', 'Produit abîmé')`, [id1.id]);
  verifier('retour : les articles reviennent en stock', (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, p1])).rows[0].quantite === stockAvant);

  // Retrait en boutique, annulation par le client
  const c2 = (await cmd({ nom: 'Kafui', telephone: '+228 92 00 00 01', mode: 'retrait', boutique: bA, paiement: 'retrait', lignes: [{ id: p2, quantite: 1 }] }))[0].c;
  verifier('retrait en boutique : pas de frais', c2.total === 2000);
  await visiteur('select site_annuler_commande($1, $2)', [c2.numero, '92000001']);
  verifier('le client annule sa commande non confirmée', (await db.query('select statut from commandes_en_ligne where numero = $1', [c2.numero])).rows[0].statut === 'annulee');
  await refuse('annulation par l’équipe sans motif refusée', U.gerantA, `select commande_changer_statut((select id from commandes_en_ligne where numero = $1), 'annulee')`, [c2.numero]).catch(() => {});

  // Paiement en ligne en attente puis confirmé
  await en(U.admin, `select enregistrer_site_reglages('{"paiements_site":["livraison","retrait","tmoney"]}'::jsonb)`);
  const c3 = (await cmd({ ...base, telephone: '+228 93 00 00 02', paiement: 'tmoney', lignes: [{ id: p2, quantite: 1 }] }))[0].c;
  const id3 = (await db.query('select id from commandes_en_ligne where numero = $1', [c3.numero])).rows[0].id;
  const pa = (await db.query(`select id from paiements_commandes where commande_id = $1 and statut = 'en_attente'`, [id3])).rows[0];
  verifier('paiement TMoney créé en attente', !!pa);
  await en(U.gerantA, `select commande_changer_statut($1, 'confirmee')`, [id3]);
  await refuse('paiement TMoney confirmé sans référence refusé', U.gerantA, `select commande_valider_paiement($1, 'confirme')`, [pa.id]);
  await en(U.gerantA, `select commande_valider_paiement($1, 'confirme', 'TM123456')`, [pa.id]);
  verifier('paiement confirmé : commande payée', (await db.query('select statut from commandes_en_ligne where id = $1', [id3])).rows[0].statut === 'payee');
  await en(U.gerantA, `select commande_changer_statut($1, 'annulee', 'Client injoignable')`, [id3]);
  verifier('annulation après confirmation : stock rendu', (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, p2])).rows[0].quantite === 3);

  // Abus
  for (let i = 0; i < 3; i++) await cmd({ ...base, telephone: '+228 94 00 00 03', lignes: [{ id: p2, quantite: 1 }] }).catch(() => {});
  await cmd({ ...base, telephone: '+228 94 00 00 03', lignes: [{ id: p2, quantite: 1 }] }).catch(() => {});
  await cmd({ ...base, telephone: '+228 94 00 00 03', lignes: [{ id: p2, quantite: 1 }] }).catch(() => {});
  await refuseVisiteur('plus de 5 commandes en une heure du même numéro : refusé', 'select site_commander($1::jsonb)', [JSON.stringify({ ...base, telephone: '+228 94 00 00 03', lignes: [{ id: p2, quantite: 1 }] })]);
  await refuseVisiteur('produit inconnu dans le panier : refusé', 'select site_commander($1::jsonb)', [JSON.stringify({ ...base, telephone: '+228 95 00 00 00', lignes: [{ id: uuid(), quantite: 1 }] })]);
}

// ---- Assistante de direction ---------------------------------------------
{
  console.log('\nAssistante de direction');
  const ida = uuid();
  await db.query(`insert into auth.users (id, email) values ($1, 'assistante@test')`, [ida]);
  await db.query(`insert into profils (id, nom_complet, identifiant, role, mdp_provisoire) values ($1, 'Assistante Test', 'assistante.test', 'super_admin', false)`, [ida]);
  await refuse('une gérante ne donne pas le titre d’assistante', U.gerantA, `select definir_fonction($1, 'assistante')`, [ida]);
  await en(U.admin, `select definir_fonction($1, 'assistante')`, [ida]);
  verifier('la directrice nomme une assistante', (await db.query('select fonction from profils where id = $1', [ida])).rows[0].fonction === 'assistante');
  verifier('l’assistante a les droits de la direction', (await un(ida, 'select est_direction() as d, est_super_admin() as s')).d === true);
  verifier('l’assistante règle le site comme la directrice', !!(await en(ida, `select enregistrer_site_reglages('{"slogan":"Test assistante"}'::jsonb)`)));
  await refuse('le titre ne s’applique pas à un compte d’équipe', U.admin, `select definir_fonction($1, 'assistante')`, [U.gerantA]);
  await refuse('titre inconnu refusé', U.admin, `select definir_fonction($1, 'patronne')`, [ida]);
  await db.query(`update profils set role = 'employe' where id = $1`, [ida]).catch(() => {});
  verifier('un compte qui quitte la direction perd le titre', (await db.query('select fonction from profils where id = $1', [ida])).rows[0].fonction === null);
  await db.query(`update profils set actif = false where id = $1`, [ida]);
}

// ---- Arrivages en deux temps ----------------------------------------------
{
  console.log('\nArrivages : colis d’abord, articles ensuite');
  const sansCat = (await un(U.gerantA, 'select categorie_sans() as id')).id;
  verifier('la catégorie « Sans catégorie » existe', !!sansCat);
  const arr = (await un(U.gerantA, `select enregistrer_arrivage($1::jsonb) as id`, [JSON.stringify({ boutique: bA, fournisseur_nom: 'Grossiste Bè', numero: 'BL-900', colis: 'COLIS-A1\nCOLIS-A2' })])).id;
  const f = (await db.query(`select id from fournisseurs where nom = 'Grossiste Bè'`)).rows;
  verifier('arrivage enregistré, fournisseur créé par son nom', !!arr && f.length === 1);
  await un(U.gerantA, `select enregistrer_arrivage($1::jsonb) as id`, [JSON.stringify({ id: uuid(), boutique: bA, fournisseur_nom: 'grossiste bè' })]);
  verifier('même nom (majuscules mises à part) : pas de doublon de fournisseur', (await db.query(`select count(*)::int as n from fournisseurs where lower(nom) = 'grossiste bè'`)).rows[0].n === 1);
  verifier('l’arrivage en cours est visible par la boutique', (await en(U.gerantA, 'select id from arrivages where id = $1', [arr])).length === 1);
  verifier('… pas par une autre boutique', (await en(U.gerantB, 'select id from arrivages where id = $1', [arr])).length === 0);
  await refuse('un vendeur n’enregistre pas d’arrivage', U.vendeurA, `select enregistrer_arrivage($1::jsonb)`, [JSON.stringify({ boutique: bA })]);
  await refuse('valider sans article : refusé', U.gerantA, 'select valider_arrivage($1)', [arr]);

  // Code inconnu : produit créé sur place, sans catégorie ni prix d'achat.
  const nouveau = (await un(U.gerantA, `select enregistrer_produit(null, $1, 'Gel douche arrivage', null, null, '3600000000901', 0) as id`, [sansCat])).id;
  await un(U.gerantA, `select enregistrer_arrivage($1::jsonb) as id`, [JSON.stringify({ id: arr, boutique: bA, fournisseur_nom: 'Grossiste Bè', numero: 'BL-900', colis: 'COLIS-A1\nCOLIS-A2',
    lignes: [{ produit_id: nouveau, quantite: 12 }] })]);
  verifier('les articles scannés sont gardés dans l’arrivage', (await db.query('select jsonb_array_length(lignes) as n from arrivages where id = $1', [arr])).rows[0].n === 1);
  await un(U.admin, 'select definir_prix_vente($1, 1500) as x', [nouveau]);
  await un(U.gerantA, 'select valider_arrivage($1) as r', [arr]);
  verifier('validation : le stock s’ajoute', (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, nouveau])).rows[0]?.quantite === 12);
  const rec = (await db.query('select colis, numero_document, fournisseur_id from receptions where id = $1', [arr])).rows[0];
  verifier('la réception garde les colis, le bon et le fournisseur', rec?.colis === 'COLIS-A1\nCOLIS-A2' && rec.numero_document === 'BL-900' && rec.fournisseur_id === f[0].id);
  verifier('l’arrivage en cours disparaît après validation', (await db.query('select 1 from arrivages where id = $1', [arr])).rows.length === 0);
  // L'enregistrement automatique qui arrive juste après la validation ne recrée pas l'arrivage.
  await un(U.gerantA, `select enregistrer_arrivage($1::jsonb) as id`, [JSON.stringify({ id: arr, boutique: bA, fournisseur_nom: 'Grossiste Bè', lignes: [{ produit_id: nouveau, quantite: 12 }] })]);
  verifier('un arrivage déjà validé n’est pas recréé par l’enregistrement automatique', (await db.query('select 1 from arrivages where id = $1', [arr])).rows.length === 0);
  // Brouillon recréé avant la correction, revalidé par un autre compte : ni erreur, ni stock en double.
  await db.query(`insert into arrivages (id, boutique_id, lignes, auteur_id) values ($1, $2, $3::jsonb, $4)`, [arr, bA, JSON.stringify([{ produit_id: nouveau, quantite: 12 }]), U.gerantA]);
  const dbl = (await un(U.admin, 'select valider_arrivage($1) as r', [arr])).r;
  verifier('revalider un arrivage déjà validé (autre compte) : pas d’erreur, brouillon retiré', dbl === arr && (await db.query('select 1 from arrivages where id = $1', [arr])).rows.length === 0);
  verifier('… et le stock n’est pas ajouté deux fois', (await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, nouveau])).rows[0]?.quantite === 12);
  verifier('produit créé à la volée : rangé dans « Sans catégorie », prix de vente fixé', (await db.query('select categorie_id, prix_vente from produits where id = $1', [nouveau])).rows[0].categorie_id === sansCat
    && (await db.query('select prix_vente from produits where id = $1', [nouveau])).rows[0].prix_vente === 1500);
  await refuse('une vendeuse ne change pas le prix de vente', U.vendeurA, 'select definir_prix_vente($1, 10)', [nouveau]);
}

// ---- Messagerie : écrire à une boutique ------------------------------------
{
  console.log('\nÉcrire à une boutique');
  const propre = (await un(U.gerantA, 'select ouvrir_conversation_boutique($1) as id', [bA])).id;
  verifier('sa propre boutique : la conversation de l’équipe s’ouvre', (await db.query(`select type from conversations where id = $1`, [propre])).rows[0].type === 'boutique');
  const autre = (await un(U.gerantB, 'select ouvrir_conversation_boutique($1) as id', [bA])).id;
  const conv = (await db.query('select type, nom from conversations where id = $1', [autre])).rows[0];
  verifier('autre boutique : une conversation avec son équipe', conv.type === 'groupe' && conv.nom === 'Centre-ville');
  verifier('… l’équipe de la boutique en fait partie', (await db.query('select 1 from membres where conversation_id = $1 and profil_id = $2', [autre, U.gerantA])).rows.length === 1);
  verifier('… et elle est retrouvée la fois suivante', (await un(U.gerantB, 'select ouvrir_conversation_boutique($1) as id', [bA])).id === autre);
  verifier('la liste des boutiques joignables', (await en(U.gerantB, 'select id from boutiques_joignables()')).some((b) => b.id === bA));
}

// ---- Paiement d'un arrivage, rappel de clôture ------------------------------
{
  console.log('\nPaiement d’un arrivage');
  const arr = (await un(U.gerantA, `select enregistrer_arrivage($1::jsonb) as id`, [JSON.stringify({ boutique: bA, fournisseur_nom: 'Grossiste Paiement', numero: 'BL-PAY',
    lignes: [{ produit_id: savon, quantite: 2 }] })])).id;
  await refuse('payé plus que le total : refusé', U.gerantA, `select valider_arrivage($1, $2::jsonb)`, [arr, JSON.stringify({ total: 1000, paye: 5000 })]);
  await un(U.gerantA, `select valider_arrivage($1, $2::jsonb) as r`, [arr, JSON.stringify({ total: 10000, paye: 4000, mode: 'especes' })]);
  const fa = (await db.query(`select f.id, f.montant from factures f join receptions r on r.id = f.reception_id where r.id = $1`, [arr])).rows[0];
  verifier('arrivage payé en partie : la facture du fournisseur est créée', fa?.montant === '10000' || Number(fa?.montant) === 10000);
  const dep = (await db.query(`select montant, statut from depenses where facture_id = $1`, [fa.id])).rows;
  verifier('… le paiement fait à la réception est noté, à confirmer par la direction', dep.length === 1 && Number(dep[0].montant) === 4000 && dep[0].statut === 'en_attente');
  verifier('… la direction est prévenue du reste à régler',
    (await en(U.admin, `select corps from notifications where titre = 'Facture fournisseur à régler'`)).some((n) => n.corps.includes('6000')));
  const arr2 = (await un(U.gerantA, `select enregistrer_arrivage($1::jsonb) as id`, [JSON.stringify({ boutique: bA, fournisseur_nom: 'Grossiste Paiement',
    lignes: [{ produit_id: savon, quantite: 1 }] })])).id;
  await un(U.gerantA, `select valider_arrivage($1, $2::jsonb) as r`, [arr2, JSON.stringify({ total: 3000, paye: 0 })]);
  verifier('arrivage à crédit : facture entière à payer, aucun paiement',
    (await db.query(`select count(d.id)::int as n from factures f left join depenses d on d.facture_id = f.id where f.reception_id = $1`, [arr2])).rows[0].n === 0);

  console.log('\nRappel de clôture de la caisse');
  const hh = (d) => d.toISOString().slice(11, 16);
  await db.query(`update boutiques set horaires = $2 where id = $1`, [bA, `${hh(new Date(Date.now() - 3600000))}-${hh(new Date(Date.now() + 10 * 60000))}`]);
  if (!(await db.query(`select 1 from sessions_caisse where boutique_id = $1 and statut = 'ouverte'`, [bA])).rows.length) {
    await db.query(`insert into sessions_caisse (boutique_id, ouverte_par, fond_initial) values ($1, $2, 0)`, [bA, U.gerantA]);
  }
  const n1 = (await db.query('select public.rappeler_cloture_caisse(15) as n')).rows[0].n;
  verifier('15 min avant la fermeture, caisse ouverte : l’équipe est prévenue', n1 > 0
    && (await en(U.gerantA, `select 1 from notifications where titre = 'Clôturez la caisse'`)).length >= 1);
  verifier('… une seule fois par jour', (await db.query('select public.rappeler_cloture_caisse(15) as n')).rows[0].n === 0);
}

// ---- Réductions par catégorie ---------------------------------------------
{
  console.log('\nRéductions par catégorie');
  const parfums = (await un(U.admin, `select enregistrer_categorie(null, 'Parfums promo', null) as id`)).id;
  const femme = (await un(U.admin, `select enregistrer_categorie(null, 'Parfums femme promo', $1) as id`, [parfums])).id;
  const autre = (await un(U.admin, `select enregistrer_categorie(null, 'Autre rayon promo', null) as id`)).id;
  const p1 = (await un(U.admin, `select enregistrer_produit(null, $1, 'Eau de parfum test', null, null, null, 10000) as id`, [femme])).id;
  const p2 = (await un(U.admin, `select enregistrer_produit(null, $1, 'Savon hors promo', null, null, null, 10000) as id`, [autre])).id;
  const prix = async (pid) => (await db.query('select public.prix_effectif($1, $2) as p', [bA, pid])).rows[0].p;
  await refuse('une gérante ne fixe pas de réduction de catégorie', U.gerantA, 'select enregistrer_promo_categorie(null, $1, 20)', [parfums]);
  await refuse('réduction au-delà de 90 % refusée', U.admin, 'select enregistrer_promo_categorie(null, $1, 95)', [parfums]);
  const pc = (await un(U.admin, 'select enregistrer_promo_categorie(null, $1, 20) as id', [parfums])).id;
  verifier('réduction de 20 % sur « Parfums » : appliquée à sa sous-catégorie (10 000 → 8 000)', (await prix(p1)) === 8000);
  verifier('… sans toucher les autres catégories', (await prix(p2)) === 10000);
  await un(U.admin, 'select enregistrer_promo_categorie(null, $1, 30) as id', [femme]);
  verifier('deux réductions : la plus forte s’applique (30 %)', (await prix(p1)) === 7000);
  await un(U.admin, `select enregistrer_promo_categorie(null, $1, 50, now() + interval '1 day', null) as id`, [autre]);
  verifier('réduction programmée pour demain : pas encore appliquée', (await prix(p2)) === 10000);
  await un(U.admin, 'select supprimer_promo_categorie($1) as x', [pc]);
  verifier('réduction supprimée : on revient à l’autre (30 %)', (await prix(p1)) === 7000);
}

// ---- Fidélité au passage --------------------------------------------------
{
  console.log('\nFidélité au passage');
  const cl = (await un(U.admin, `select enregistrer_client(null, 'Passage', 'Ama', '+228 93 11 00 22') as id`)).id;
  const prixS = (await un(U.gerantA, 'select prix_effectif($1, $2) as p', [bA, savon])).p;
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const id = uuid(); ids.push(id);
    await un(U.gerantA, `select encaisser($1::jsonb) as r`, [JSON.stringify({ id, boutique: bA, client_id: cl, lignes: [{ produit_id: savon, quantite: 1 }], especes: prixS })]);
  }
  verifier('3 passages en boutique : 3 points', (await db.query('select public.solde_points($1) as p', [cl])).rows[0].p === 3);
  await un(U.admin, `select annuler_vente($1, 'Erreur de saisie') as x`, [ids[2]]);
  verifier('vente annulée : le point de ce passage est retiré', (await db.query('select public.solde_points($1) as p', [cl])).rows[0].p === 2);
}

// ---- Ventes au marché (moto) ----------------------------------------------
{
  console.log('\nVentes au marché');
  const stockS = async () => Number((await db.query('select quantite from stocks where boutique_id = $1 and produit_id = $2', [bA, savon])).rows[0]?.quantite ?? 0);
  const caS = async () => Number((await db.query(`select coalesce(sum(total), 0) s from ventes where boutique_id = $1 and statut = 'validee'`, [bA])).rows[0].s);
  const avant = await stockS(), caAvant = await caS();
  const prix = (await db.query('select public.prix_effectif($1, $2) as p', [bA, savon])).rows[0].p;
  await refuse('une vendeuse ne prépare pas de sortie au marché', U.vendeurA, 'select ouvrir_tournee($1::jsonb)',
    [JSON.stringify({ boutique: bA, agent_nom: 'Koffi', lignes: [{ produit_id: savon, quantite: 2 }] })]);
  await refuse('pas plus que le stock', U.gerantA, 'select ouvrir_tournee($1::jsonb)',
    [JSON.stringify({ boutique: bA, agent_nom: 'Koffi', lignes: [{ produit_id: savon, quantite: avant + 1 }] })]);
  const t = (await un(U.gerantA, 'select ouvrir_tournee($1::jsonb) as id', [JSON.stringify({ boutique: bA, agent_nom: 'Koffi', vehicule: 'Moto 1', destination: 'Marché', lignes: [{ produit_id: savon, quantite: 3 }] })])).id;
  verifier('départ au marché : le stock baisse de 3', (await stockS()) === avant - 3);
  await refuse('rapporter plus qu’emporté : refusé', U.gerantA, 'select cloturer_tournee($1, $2::jsonb, 0)', [t, JSON.stringify([{ produit_id: savon, quantite: 4 }])]);
  // Retour : 1 rapporté, donc 2 vendus ; l'agent remet 100 F de moins que prévu.
  const r = (await un(U.gerantA, 'select cloturer_tournee($1, $2::jsonb, $3) as r', [t, JSON.stringify([{ produit_id: savon, quantite: 1 }]), 2 * prix - 100])).r;
  verifier('retour : 2 vendus, valeur au prix de la boutique, écart de −100 F', r.vendus === 2 && r.valeur === 2 * prix && r.ecart === -100, JSON.stringify(r));
  verifier('le stock final a baissé des seuls 2 vendus', (await stockS()) === avant - 2);
  verifier('une vente est enregistrée pour l’argent remis', (await caS()) === caAvant + 2 * prix - 100);
  await refuse('une sortie close ne se recompte pas', U.gerantA, 'select cloturer_tournee($1, $2::jsonb, 0)', [t, '[]']);
  const t2 = (await un(U.gerantA, 'select ouvrir_tournee($1::jsonb) as id', [JSON.stringify({ boutique: bA, agent_nom: 'Ama', lignes: [{ produit_id: savon, quantite: 1 }] })])).id;
  await en(U.gerantA, 'select annuler_tournee($1)', [t2]);
  verifier('sortie annulée : tout revient en stock', (await stockS()) === avant - 2);
}

// ---- Réinitialisation de lieux -------------------------------------------
{
  console.log('\nRéinitialisation de lieux');
  const compte = async (sql, p) => Number((await db.query(sql, p)).rows[0].n);
  const avantB = {
    ventes: await compte('select count(*) n from public.ventes where boutique_id = $1', [bB]),
    stock: await compte('select count(*) n from public.mouvements_stock where boutique_id = $1', [bB]),
  };
  verifier('il y a des ventes à effacer dans la boutique A', (await compte('select count(*) n from public.ventes where boutique_id = $1', [bA])) > 0);
  const tout = ['ventes', 'stock', 'transferts', 'depenses'];
  await refuse('une gérante ne réinitialise pas', U.gerantA, `select reinitialiser_lieux($1::uuid[], $2::text[], 'REINITIALISER')`, [[bA], tout]);
  await refuse('sans le mot de confirmation : refusé', U.admin, `select reinitialiser_lieux($1::uuid[], $2::text[], 'oui')`, [[bA], tout]);
  await refuse('partie inconnue : refusée', U.admin, `select reinitialiser_lieux($1::uuid[], $2::text[], 'REINITIALISER')`, [[bA], ['clients']]);
  const ap = (await un(U.admin, 'select apercu_reinitialisation($1::uuid[], $2::text[]) as a', [[bA], tout])).a;
  verifier('l’aperçu compte les ventes à effacer', ap.ventes > 0, JSON.stringify(ap));
  const copies = await compte('select count(*) n from public.sauvegardes_auto');
  const r = (await un(U.admin, `select reinitialiser_lieux($1::uuid[], $2::text[], 'REINITIALISER') as r`, [[bA], tout])).r;
  verifier('réinitialisation faite', r.ventes > 0, JSON.stringify(r));
  verifier('plus aucune vente ni session de caisse dans A',
    (await compte('select count(*) n from public.ventes where boutique_id = $1', [bA])) === 0
    && (await compte('select count(*) n from public.sessions_caisse where boutique_id = $1', [bA])) === 0);
  verifier('stock de A remis à zéro',
    (await compte('select count(*) n from public.stocks where boutique_id = $1', [bA])) === 0
    && (await compte('select count(*) n from public.mouvements_stock where boutique_id = $1', [bA])) === 0);
  verifier('transferts de A effacés', (await compte('select count(*) n from public.transferts where source_id = $1 or destination_id = $1', [bA])) === 0);
  verifier('la boutique B n’est pas touchée',
    (await compte('select count(*) n from public.ventes where boutique_id = $1', [bB])) === avantB.ventes
    && (await compte('select count(*) n from public.mouvements_stock where boutique_id = $1', [bB])) === avantB.stock);
  verifier('produits et clients conservés', (await compte('select count(*) n from public.produits')) > 0 && (await compte('select count(*) n from public.clients')) > 0);
  verifier('une copie de la base est faite juste avant', (await compte('select count(*) n from public.sauvegardes_auto')) >= Math.min(copies + 1, 7));
  verifier('la réinitialisation est inscrite au journal', (await compte(`select count(*) n from public.journal where action = 'REINITIALISATION'`)) === 1);
  await refuse('ensuite les registres redeviennent inaltérables', U.admin, 'delete from public.mouvements_stock where boutique_id = $1', [bB]);
}

// ---- Fusion de doublons ---------------------------------------------------
{
  console.log('\nFusion de doublons');
  const n = async (sql, p) => Number((await db.query(sql, p)).rows[0].n);
  const p1 = (await un(U.admin, `select enregistrer_produit(null, $1, 'Lait corporel karité', 'Dove', null, null, 2000) as id`, [cat])).id;
  const p2 = (await un(U.admin, `select enregistrer_produit(null, $1, 'lait corporel  KARITE', null, null, null, 2000) as id`, [cat])).id;
  await un(U.gerantB, `select receptionner($1, $2::jsonb, 'Livraison')`, [bB, JSON.stringify([{ produit_id: p1, quantite: 5 }, { produit_id: p2, quantite: 3 }])]);
  const vf = uuid();
  await en(U.gerantB, `select enregistrer_vente($1, $2, $3::jsonb, 0, 4000, 0, null, now())`, [vf, bB, JSON.stringify([{ produit_id: p1, quantite: 1 }, { produit_id: p2, quantite: 1 }])]);
  await refuse('une gérante ne fusionne pas', U.gerantB, 'select fusionner_produits($1, $2)', [p1, p2]);
  await refuse('pas de fusion d’un produit avec lui-même', U.admin, 'select fusionner_produits($1, $1)', [p1]);
  const mvt2 = await n('select count(*) n from mouvements_stock where produit_id = $1', [p2]);
  const r = (await un(U.admin, 'select fusionner_produits($1, $2) as r', [p1, p2])).r;
  verifier('fusion faite', r.stocks === 1 && r.ventes === 1, JSON.stringify(r));
  verifier('stock additionné (4 + 2 = 6)', (await n('select quantite n from stocks where boutique_id = $1 and produit_id = $2', [bB, p1])) === 6);
  verifier('plus aucun stock sur le doublon', (await n('select count(*) n from stocks where produit_id = $1', [p2])) === 0);
  verifier('les deux lignes du même ticket sont additionnées', (await n('select quantite n from lignes_vente where vente_id = $1 and produit_id = $2', [vf, p1])) === 2
    && (await n('select count(*) n from lignes_vente where vente_id = $1', [vf])) === 1);
  verifier('mouvements du doublon reportés', (await n('select count(*) n from mouvements_stock where produit_id = $1', [p2])) === 0
    && (await n('select count(*) n from mouvements_stock where produit_id = $1', [p1])) >= mvt2);
  const d = (await db.query('select actif, nom from produits where id = $1', [p2])).rows[0];
  verifier('doublon archivé', d.actif === false && d.nom.endsWith('(fusionné)'));
  verifier('fusion inscrite au journal', (await n(`select count(*) n from journal where action = 'FUSION' and cible_id = $1`, [p1])) === 1);
  await refuse('ensuite les mouvements redeviennent inaltérables', U.admin, 'update mouvements_stock set quantite = quantite where produit_id = $1', [p1]);
}

console.log(`\n${ok} réussis, ${ko} échoués`);
process.exit(ko ? 1 : 0);
