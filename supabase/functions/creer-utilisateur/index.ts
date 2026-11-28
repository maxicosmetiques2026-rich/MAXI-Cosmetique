// Fonction serveur : créer le compte d'un membre de l'équipe.
//
// Pourquoi côté serveur : créer un compte demande la clé service_role, qui
// contourne toutes les règles d'accès. Elle ne doit JAMAIS se trouver dans
// l'app. Ici, on vérifie d'abord, avec la session de l'appelant, qu'il a le
// droit de créer ce compte (fonction SQL peut_creer_compte), puis seulement on
// crée le compte avec la clé de service.
//
// Un compte unique par personne (cahier des charges 4.1) :
//   role = super_admin | responsable_enseigne (+ enseigne_id) | employe
//   affectations = [{ boutique_id, role: gerant | gestionnaire_stock | comptable | vendeur | superviseur }]
//   (obligatoires pour un employé : une ou plusieurs boutiques, un rôle dans chacune)
//
// Les employés se connectent avec un IDENTIFIANT (ex. « awa.k ») et un mot de
// passe : pas besoin qu'ils aient une adresse e-mail. L'identifiant est
// transformé en adresse interne qui ne reçoit jamais de courrier.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const DOMAINE_INTERNE = Deno.env.get('DOMAINE_INTERNE') ?? 'equipe.maxi-cosmetique.app';
// Adresses de l'app autorisées à appeler la fonction (séparées par des virgules).
// Sans réglage : l'app en local uniquement.
const ORIGINES = (Deno.env.get('ORIGINES_AUTORISEES') ?? 'http://localhost:5190').split(',').map((o) => o.trim()).filter(Boolean);
const ROLES = ['super_admin', 'responsable_enseigne', 'employe'] as const;
const ROLES_BOUTIQUE = ['gerant', 'gestionnaire_stock', 'comptable', 'vendeur', 'superviseur'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function entetes(origine: string | null) {
  const autorisee = origine && ORIGINES.includes(origine) ? origine : ORIGINES[0] ?? '';
  return {
    'Access-Control-Allow-Origin': autorisee,
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
    Vary: 'Origin',
  };
}
const reponse = (h: HeadersInit, statut: number, corps: unknown) => new Response(JSON.stringify(corps), { status: statut, headers: h });

// Mot de passe provisoire lisible, à changer à la première connexion.
function motDePasseProvisoire() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const octets = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(octets, (o) => alphabet[o % alphabet.length]).join('');
}

Deno.serve(async (req) => {
  const h = entetes(req.headers.get('origin'));
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return reponse(h, 405, { erreur: 'Méthode non autorisée' });

  const jeton = req.headers.get('authorization');
  if (!jeton) return reponse(h, 401, { erreur: 'Session requise' });

  let corps: Record<string, unknown>;
  try { corps = await req.json(); } catch { return reponse(h, 400, { erreur: 'Requête invalide' }); }

  const url0 = Deno.env.get('SUPABASE_URL')!;
  // Réinitialiser le mot de passe d'un membre : nouveau mot de passe provisoire, à changer à la connexion.
  if (corps.action === 'reinitialiser') {
    const profil = String(corps.profil_id ?? '');
    if (!UUID.test(profil)) return reponse(h, 400, { erreur: 'Compte invalide' });
    const appelant0 = createClient(url0, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: jeton } } });
    const [{ data: qui0 }, { data: ok, error: errOk }] = await Promise.all([
      appelant0.auth.getUser(),
      appelant0.rpc('peut_gerer_profil', { p_profil: profil }),
    ]);
    if (!qui0?.user || errOk || ok !== true || qui0.user.id === profil) return reponse(h, 403, { erreur: "Vous n'avez pas le droit de réinitialiser ce mot de passe" });
    const admin0 = createClient(url0, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const nouveau = motDePasseProvisoire();
    const { error: errMaj } = await admin0.auth.admin.updateUserById(profil, { password: nouveau });
    if (errMaj) return reponse(h, 500, { erreur: 'Réinitialisation impossible' });
    await admin0.from('profils').update({ mdp_provisoire: true }).eq('id', profil);
    return reponse(h, 200, { mot_de_passe_provisoire: nouveau });
  }

  const nom = String(corps.nom_complet ?? '').trim();
  const identifiant = String(corps.identifiant ?? '').trim().toLowerCase();
  const telephone = corps.telephone ? String(corps.telephone).trim() : null;
  const role = String(corps.role ?? 'employe') as (typeof ROLES)[number];
  const enseigne = role === 'responsable_enseigne' && corps.enseigne_id ? String(corps.enseigne_id) : null;
  const brutes = Array.isArray(corps.affectations) ? corps.affectations : [];
  // Mot de passe choisi par la personne (facultatif) : mêmes règles que dans l'app.
  const choisi = typeof corps.mot_de_passe === 'string' && corps.mot_de_passe !== '' ? corps.mot_de_passe : null;
  if (choisi !== null && (choisi.length < 10 || choisi.length > 72 || !/[a-z]/.test(choisi) || !/[A-Z]/.test(choisi) || !/[0-9]/.test(choisi))) {
    return reponse(h, 400, { erreur: 'Mot de passe : 10 caractères au moins, avec une minuscule, une majuscule et un chiffre' });
  }

  if (nom.length < 2 || nom.length > 80) return reponse(h, 400, { erreur: 'Nom invalide' });
  if (!/^[a-z0-9._-]{3,30}$/.test(identifiant)) return reponse(h, 400, { erreur: 'Identifiant : 3 à 30 caractères, lettres minuscules, chiffres, point, tiret' });
  if (!ROLES.includes(role)) return reponse(h, 400, { erreur: 'Rôle invalide' });
  if (enseigne && !UUID.test(enseigne)) return reponse(h, 400, { erreur: 'Enseigne invalide' });
  if (brutes.length > 50) return reponse(h, 400, { erreur: 'Trop d’affectations' });
  const affectations = brutes.map((a: any) => ({ boutique_id: String(a?.boutique_id ?? ''), role: String(a?.role ?? '') }));
  if (affectations.some((a) => !UUID.test(a.boutique_id) || !ROLES_BOUTIQUE.includes(a.role as any))) {
    return reponse(h, 400, { erreur: 'Affectation invalide' });
  }
  if (new Set(affectations.map((a) => a.boutique_id)).size !== affectations.length) {
    return reponse(h, 400, { erreur: 'Une seule affectation par boutique' });
  }

  const url = Deno.env.get('SUPABASE_URL')!;
  // 1. Client AU NOM DE L'APPELANT : la vérification des droits passe par la base.
  const appelant = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: jeton } } });
  const [{ data: qui }, { data: autorise, error: errDroit }] = await Promise.all([
    appelant.auth.getUser(),
    appelant.rpc('peut_creer_compte', { p_role: role, p_enseigne: enseigne, p_affectations: affectations }),
  ]);
  if (!qui?.user || errDroit || autorise !== true) return reponse(h, 403, { erreur: "Vous n'avez pas le droit de créer ce compte" });

  // 2. Seulement maintenant, la clé de service.
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const motDePasse = choisi ?? motDePasseProvisoire();
  const { data: cree, error: errCompte } = await admin.auth.admin.createUser({
    email: `${identifiant}@${DOMAINE_INTERNE}`,
    password: motDePasse,
    email_confirm: true,
  });
  if (errCompte || !cree.user) {
    const deja = errCompte?.message?.toLowerCase().includes('already');
    return reponse(h, deja ? 409 : 500, { erreur: deja ? 'Cet identifiant existe déjà' : 'Création du compte impossible' });
  }

  const { error: errProfil } = await admin.from('profils').insert({
    id: cree.user.id, nom_complet: nom, identifiant, telephone, role, enseigne_id: enseigne,
    // Choisi par la personne elle-même : rien à changer à la première connexion.
    mdp_provisoire: choisi === null,
  });
  const { error: errAffect } = errProfil || !affectations.length ? { error: null } : await admin.from('affectations').insert(
    affectations.map((a) => ({ profil_id: cree.user.id, boutique_id: a.boutique_id, role: a.role, cree_par: qui.user.id })),
  );
  if (errProfil || errAffect) {
    await admin.auth.admin.deleteUser(cree.user.id);   // pas de compte orphelin (profil et affectations suivent)
    return reponse(h, 400, { erreur: 'Compte invalide : ' + (errProfil ?? errAffect)!.message });
  }

  // Le mot de passe provisoire est renvoyé UNE fois, à la personne qui crée le compte,
  // pour être remis en main propre. Il n'est stocké nulle part en clair.
  // Un mot de passe choisi par la personne n'est jamais renvoyé.
  return reponse(h, 201, choisi === null
    ? { id: cree.user.id, identifiant, mot_de_passe_provisoire: motDePasse }
    : { id: cree.user.id, identifiant });
});
