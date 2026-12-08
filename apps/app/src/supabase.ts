import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const cle = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const configurationManquante = !url || !cle;
export const DOMAINE_INTERNE = (import.meta.env.VITE_DOMAINE_INTERNE as string | undefined) ?? 'equipe.maxi-cosmetique.app';

// Stockage de la session : sur certains iPhone (navigation privée, « Bloquer tous les cookies »),
// Safari refuse le stockage local. Sans repli, la connexion se perdait aussitôt et l'app
// revenait à la page de connexion. On garde alors la session en mémoire et on le signale.
function stockageDisponible() {
  try { const k = '__maxi_test__'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return true; } catch { return false; }
}
export const stockageBloque = typeof window !== 'undefined' && !stockageDisponible();
const memoire = new Map<string, string>();

// HORLOGE DU TÉLÉPHONE DÉCALÉE (vu sur des iPhone, décembre 2026) : le serveur fixe l'heure d'expiration du jeton
// (`expires_at`) avec SA montre. Un téléphone en avance de plus d'une heure croyait donc le jeton déjà périmé : il en
// redemandait un nouveau trois fois par seconde, le serveur finissait par refuser (trop de demandes), la session était
// perdue, aucune boutique ne s'affichait et l'app revenait à la connexion. On recale l'expiration sur l'horloge du
// téléphone au moment où la session est enregistrée (maintenant + durée de validité), et on garde le décalage observé
// pour prévenir l'utilisateur : une heure fausse fausse aussi l'heure des ventes.
export const CLE_DECALAGE = 'maxi-decalage-horloge';
// 2e version (le recalage à l'enregistrement ne suffisait pas sur tous les iPhone) : on mesure le décalage
// « heure du téléphone − heure du serveur » à chaque NOUVEAU jeton reçu (iat = heure du serveur), et c'est à la
// LECTURE que l'expiration est recalculée : expires_at = exp du jeton + décalage. Quelle que soit la façon dont
// la session a été enregistrée (ancienne version de l'app comprise), la bibliothèque voit toujours la bonne échéance.
function lireJeton(jeton: string): { iat: number; exp: number } | null {
  try {
    const b64 = jeton.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const p = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { iat?: number; exp?: number };
    return typeof p.iat === 'number' && typeof p.exp === 'number' ? { iat: p.iat, exp: p.exp } : null;
  } catch { return null; }
}
let decalage: { d: number; recu: number } | null = (() => {
  try { const v = JSON.parse(localStorage.getItem(CLE_DECALAGE + '-v2') ?? 'null'); return v && typeof v.d === 'number' ? v : null; } catch { return null; }
})();
function noterDecalage(jeton: string) {
  const j = lireJeton(jeton);
  if (!j) return;
  const local = Math.round(Date.now() / 1000);
  decalage = { d: local - j.iat, recu: local };
  try { localStorage.setItem(CLE_DECALAGE + '-v2', JSON.stringify(decalage)); localStorage.setItem(CLE_DECALAGE, String(decalage.d)); } catch { /* stockage refusé */ }
}
function ajusterSession(v: string | null): string | null {
  if (!v || !decalage) return v;
  try {
    const s = JSON.parse(v) as { access_token?: string; expires_at?: number };
    if (!s?.access_token) return v;
    const j = lireJeton(s.access_token);
    if (!j) return v;
    // Horloge remise à l'heure (recul) depuis la mesure : le décalage noté ne vaut plus, on s'en tient au serveur.
    const d = Date.now() / 1000 < decalage.recu - 120 ? 0 : decalage.d;
    if (Math.abs(d) <= 60) return v;
    return JSON.stringify({ ...s, expires_at: j.exp + d });
  } catch { return v; }
}
function jetonDe(v: string | null): string | undefined {
  try { return v ? (JSON.parse(v) as { access_token?: string }).access_token : undefined; } catch { return undefined; }
}
const brut = (k: string) => { try { return localStorage.getItem(k) ?? memoire.get(k) ?? null; } catch { return memoire.get(k) ?? null; } };
const stockage = {
  getItem: (k: string) => ajusterSession(brut(k)),
  setItem: (k: string, v: string) => {
    const jeton = jetonDe(v);
    if (jeton && jeton !== jetonDe(brut(k))) noterDecalage(jeton);
    memoire.set(k, v);
    try { localStorage.setItem(k, v); } catch { /* stockage refusé : la mémoire suffit */ }
  },
  removeItem: (k: string) => { memoire.delete(k); try { localStorage.removeItem(k); } catch { /* idem */ } },
};

export const supabase = createClient(url ?? 'http://localhost:54321', cle ?? 'cle-absente', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storage: stockage },
});

/** Rôle global du compte. Un employé tient ses rôles de ses affectations. */
export type RoleGlobal = 'super_admin' | 'responsable_enseigne' | 'employe';
/** Rôle d'un employé dans une boutique donnée. */
export type RoleBoutique = 'gerant' | 'gestionnaire_stock' | 'comptable' | 'vendeur' | 'superviseur';
/** Tout ce qui ouvre un écran : rôle global ou rôle tenu dans au moins une boutique. */
export type Role = Exclude<RoleGlobal, 'employe'> | RoleBoutique;

export interface Profil {
  id: string;
  nom_complet: string;
  identifiant: string;
  telephone: string | null;
  email?: string | null;
  poste?: string | null;
  role: RoleGlobal;
  enseigne_id: string | null;
  actif: boolean;
  mdp_provisoire: boolean;
  /** Titre d'un compte de direction : « assistante » (mêmes droits que la directrice). */
  fonction?: 'assistante' | null;
}

export interface Affectation { boutique_id: string; role: RoleBoutique; boutique: Boutique }

export interface Enseigne { id: string; nom: string; couleur: string | null; actif: boolean }
export interface Boutique {
  id: string; enseigne_id: string | null; nom: string; code: string; magasin_general: boolean;
  adresse: string | null; telephone: string | null; actif: boolean;
  ville: string | null; horaires: string | null; description: string | null;
  logo_url: string | null; couleur: string | null;
}

export const LIBELLE_ROLE: Record<Role | 'employe', string> = {
  super_admin: 'Directrice',
  responsable_enseigne: 'Responsable d’enseigne',
  employe: 'Équipe',
  gerant: 'Gérante',
  superviseur: 'Superviseur',
  gestionnaire_stock: 'Gestionnaire de stock',
  comptable: 'Comptable',
  vendeur: 'Vendeur',
};

/** Libellé du rôle global d'un compte (une assistante a les droits de la directrice). */
export function libelleCompte(p: { role: RoleGlobal | Role | 'employe'; fonction?: string | null }): string {
  return p.role === 'super_admin' && p.fonction === 'assistante' ? 'Assistante de direction' : LIBELLE_ROLE[p.role as Role | 'employe'];
}

/** Rôles effectifs d'un compte : son rôle global, ou ceux de ses affectations. */
export function rolesDe(profil: Profil, affectations: Affectation[]): Role[] {
  if (profil.role !== 'employe') return [profil.role];
  return [...new Set(affectations.map((a) => a.role))];
}

/** Les erreurs SQL techniques ne sont pas montrées telles quelles à l'utilisateur. */
export function messageErreur(e: { message?: string; code?: string } | null): string {
  if (!e) return '';
  if (e.message === 'Invalid login credentials') return 'Identifiant ou mot de passe incorrect.';
  if (e.code === '42501') return e.message?.includes('permission denied') ? 'Action non autorisée.' : e.message ?? 'Action non autorisée.';
  if (e.code === '23505') return 'Cet élément existe déjà.';
  if (e.code === '23514') return 'Une valeur saisie n’est pas valide.';
  if (e.message?.toLowerCase().includes('fetch')) return 'Pas de connexion au serveur. Vérifiez le réseau.';
  return e.message ?? 'Une erreur est survenue.';
}
