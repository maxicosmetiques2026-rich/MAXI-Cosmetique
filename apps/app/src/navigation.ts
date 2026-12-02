import { useEffect, useState } from 'react';
import type { Affectation, Profil, Role } from './supabase';

// Navigation minimale par l'historique du navigateur (le bouton retour d'Android marche).
export function naviguer(chemin: string) {
  if (chemin === location.pathname) return;
  history.pushState(null, '', chemin);
  dispatchEvent(new PopStateEvent('popstate'));
}

export function useChemin() {
  const [chemin, setChemin] = useState(location.pathname);
  useEffect(() => {
    const maj = () => setChemin(location.pathname);
    addEventListener('popstate', maj);
    // Clic sur une notification : le service worker demande d'ouvrir un écran.
    const message = (e: MessageEvent) => { if (e.data?.type === 'NAVIGUER') naviguer(e.data.lien); };
    navigator.serviceWorker?.addEventListener('message', message);
    return () => { removeEventListener('popstate', maj); navigator.serviceWorker?.removeEventListener('message', message); };
  }, []);
  return chemin;
}

export interface Entree {
  chemin: string; libelle: string; icone: string; roles: Role[]; lot?: string;
  /** Libellé de la barre du bas, quand le libellé complet est trop long. */
  court?: string;
  /** Écran joignable par son adresse (lien d'une notification) mais absent du menu. */
  cache?: boolean;
  /** Absent de la barre du bas. */
  horsDock?: boolean;
  /** Seulement dans la barre du bas (raccourci), pas dans le menu. */
  dockSeul?: boolean;
}

const TOUS: Role[] = ['super_admin', 'responsable_enseigne', 'gerant', 'gestionnaire_stock', 'comptable', 'vendeur', 'superviseur'];
const GESTION: Role[] = ['super_admin', 'responsable_enseigne', 'gerant'];
/** Les volets de pilotage du groupe sont réservés aux Directrices. */
const DIRECTRICE: Role[] = ['super_admin'];

// ---- Niveau du groupe (accueil) ----------------------------------------------
// Ici, pas de volet d'opérations : on choisit d'abord une boutique.
export const ENTREES: Entree[] = [
  { chemin: '/', libelle: 'Accueil', icone: 'accueil', roles: TOUS },
  // Les trois modules du groupe, ouverts depuis l'accueil.
  { chemin: '/enseignes', libelle: 'Boutiques et magasins', court: 'Boutiques', icone: 'boutiques', roles: TOUS, horsDock: true },
  { chemin: '/depenses', libelle: 'E-Dépenses', icone: 'argent', roles: [...DIRECTRICE, 'responsable_enseigne', 'gerant', 'comptable'], horsDock: true },
  { chemin: '/rh', libelle: 'Ressources humaines', court: 'RH', icone: 'equipe', roles: [...DIRECTRICE, 'responsable_enseigne', 'gerant'], horsDock: true },
  { chemin: '/site', libelle: 'Site web', icone: 'monde', roles: ['super_admin', 'responsable_enseigne'], horsDock: true },
  { chemin: '/tableau', libelle: 'Tableau de bord global', court: 'Tableau', icone: 'tableau', roles: DIRECTRICE },
  { chemin: '/pilotage', libelle: 'Pilotage', icone: 'tendance', roles: DIRECTRICE },
  { chemin: '/analyses', libelle: 'Analyses', icone: 'tendance', roles: DIRECTRICE, horsDock: true },
  { chemin: '/rapports', libelle: 'Rapports et exports', court: 'Rapports', icone: 'facture', roles: ['super_admin', 'responsable_enseigne'], horsDock: true },
  { chemin: '/journal', libelle: 'Journal des activités', court: 'Journal', icone: 'historique', roles: DIRECTRICE, horsDock: true },
  { chemin: '/boutiques', libelle: 'Gestion des boutiques', icone: 'reglages', roles: DIRECTRICE },
  // Raccourci du chat dans la barre du bas, pour tout le monde.
  { chemin: '/messages', libelle: 'Chat', icone: 'messages', roles: TOUS, dockSeul: true },
  { chemin: '/magasins', libelle: 'Tous les magasins', icone: 'entrepot', roles: DIRECTRICE, cache: true },
  { chemin: '/equipe', libelle: 'Utilisateurs', icone: 'compte', roles: DIRECTRICE, horsDock: true },
  { chemin: '/compte', libelle: 'Mon compte', court: 'Compte', icone: 'compte', roles: TOUS },
  { chemin: '/parametres', libelle: 'Paramètres', icone: 'reglages', roles: DIRECTRICE, horsDock: true },
  // Atteints seulement par le lien d'une notification.
  { chemin: '/stock', libelle: 'Stock', icone: 'stock', roles: TOUS, lot: 'Lot Stock et catalogue', cache: true },
  { chemin: '/transferts', libelle: 'Transferts', icone: 'transferts', roles: TOUS, cache: true },
];

// ---- Niveau d'une boutique ----------------------------------------------------
// Les volets s'ouvrent selon le rôle tenu DANS cette boutique.
export const VOLETS_BOUTIQUE: Entree[] = [
  { chemin: '', libelle: 'Tableau de bord', court: 'Tableau', icone: 'tableau', roles: TOUS },
  { chemin: '/caisse', libelle: 'Caisse', icone: 'caisse', roles: [...GESTION, 'vendeur'] },
  { chemin: '/ventes', libelle: 'Facturation', court: 'Ventes', icone: 'historique', roles: [...GESTION, 'comptable', 'superviseur', 'vendeur'] },
  { chemin: '/stock', libelle: 'Stock', icone: 'stock', roles: TOUS },
  { chemin: '/messages', libelle: 'Messages', icone: 'messages', roles: TOUS },
  { chemin: '/transferts', libelle: 'Transferts', icone: 'transferts', roles: [...GESTION, 'gestionnaire_stock', 'superviseur'] },
  { chemin: '/depenses', libelle: 'Dépenses', icone: 'argent', roles: [...GESTION, 'comptable', 'superviseur'] },
  { chemin: '/clients', libelle: 'Clients', icone: 'compte', roles: [...GESTION, 'vendeur', 'comptable', 'superviseur'] },
  { chemin: '/commandes', libelle: 'Commandes en ligne', court: 'Web', icone: 'monde', roles: [...GESTION, 'vendeur', 'superviseur'] },
  { chemin: '/pilotage', libelle: 'Pilotage', icone: 'tendance', roles: [...GESTION, 'comptable', 'superviseur', 'gestionnaire_stock'] },
  { chemin: '/rapports', libelle: 'Rapports', icone: 'facture', roles: [...GESTION, 'comptable', 'gestionnaire_stock'] },
  { chemin: '/recherche', libelle: 'Recherche de produits', icone: 'recherche', roles: TOUS },
];

// ---- Niveau d'un magasin ------------------------------------------------------
// Un magasin n'est pas une boutique : il stocke et approvisionne. Pas de caisse ni
// d'analyse des ventes ; son tableau de bord parle de stock, de sorties et de demandes.
export const VOLETS_MAGASIN: Entree[] = [
  { chemin: '', libelle: 'Tableau du magasin', court: 'Tableau', icone: 'tableau', roles: TOUS },
  { chemin: '/stock', libelle: 'Stock', icone: 'stock', roles: TOUS },
  { chemin: '/transferts', libelle: 'Sorties et demandes', court: 'Sorties', icone: 'transferts', roles: [...GESTION, 'gestionnaire_stock', 'superviseur'] },
  { chemin: '/ventes', libelle: 'Ventes directes', court: 'Ventes', icone: 'historique', roles: [...GESTION, 'comptable', 'superviseur', 'vendeur'] },
  { chemin: '/messages', libelle: 'Messages', icone: 'messages', roles: TOUS },
  { chemin: '/depenses', libelle: 'Dépenses', icone: 'argent', roles: [...GESTION, 'comptable', 'superviseur'] },
  { chemin: '/recherche', libelle: 'Recherche de produits', icone: 'recherche', roles: TOUS },
];

/** Volets d'un lieu : ceux d'une boutique, ou ceux d'un magasin. */
export const voletsDuLieu = (magasin: boolean) => (magasin ? VOLETS_MAGASIN : VOLETS_BOUTIQUE);

/** Un écran s'ouvre si l'un des rôles du compte y donne droit. */
export const autorise = (e: Entree, roles: Role[]) => e.roles.some((r) => roles.includes(r));

/** Entrée du chemin courant au niveau du groupe ('/' n'attrape que l'accueil). */
export const entreeDe = (chemin: string) => ENTREES.find((e) => (e.chemin === '/' ? chemin === '/' : chemin === e.chemin || chemin.startsWith(e.chemin + '/')));

export function entreesPour(roles: Role[]) {
  const visibles = ENTREES.filter((e) => !e.cache && autorise(e, roles));
  return { toutes: visibles.filter((e) => !e.dockSeul), barre: visibles.filter((e) => !e.horsDock).slice(0, 4) };
}

// ---- Page d'une enseigne : /enseigne/<id> (ses boutiques) ----------------------
export const cheminEnseigne = (id: string) => `/enseigne/${id}`;
export const lireCheminEnseigne = (chemin: string) => chemin.match(/^\/enseigne\/([0-9a-f-]{36})\/?$/i)?.[1] ?? null;

// ---- Adresses d'une boutique : /boutique/<id>/<volet> -------------------------
export const cheminBoutique = (id: string, volet = '') => `/boutique/${id}${volet}`;

export function lireCheminBoutique(chemin: string) {
  const m = chemin.match(/^\/boutique\/([0-9a-f-]{36})(\/[a-z]+)?\/?$/i);
  return m ? { id: m[1], volet: m[2] ?? '' } : null;
}

/** Rôles du compte dans une boutique donnée. */
export function rolesDansBoutique(profil: Profil, affectations: Affectation[], boutique: string): Role[] {
  if (profil.role === 'super_admin' || profil.role === 'responsable_enseigne') return [profil.role];
  return affectations.filter((a) => a.boutique_id === boutique).map((a) => a.role);
}

export function voletsPour(roles: Role[], magasin = false) {
  const toutes = voletsDuLieu(magasin).filter((e) => autorise(e, roles));
  return { toutes, barre: toutes.filter((e) => e.chemin !== '/analyses' && e.chemin !== '/recherche').slice(0, 4) };
}

// ---- Onglets des modules ------------------------------------------------------
export interface Onglet { chemin: string; libelle: string; icone: string; directrice?: boolean; /** Libellé court pour la barre du téléphone. */ court?: string }

export const ONGLETS_DEPENSES: Onglet[] = [
  { chemin: '/depenses', libelle: 'Tableau de bord', court: 'Tableau', icone: 'tableau' },
  { chemin: '/depenses/depenses', libelle: 'Dépenses', icone: 'argent' },
  { chemin: '/depenses/factures', libelle: 'Factures', icone: 'facture' },
  { chemin: '/depenses/caisses', libelle: 'Sorties des caisses', court: 'Caisses', icone: 'caisse' },
  { chemin: '/depenses/tresorerie', libelle: 'Banque et caisses', court: 'Banque', icone: 'banque', directrice: true },
  { chemin: '/depenses/budgets', libelle: 'Budgets', icone: 'budget' },
];

export const ONGLETS_SITE: Onglet[] = [
  { chemin: '/site', libelle: 'Tableau de bord', court: 'Tableau', icone: 'tableau' },
  { chemin: '/site/commandes', libelle: 'Commandes', icone: 'facture' },
  { chemin: '/site/produits', libelle: 'Produits en ligne', court: 'Produits', icone: 'stock' },
  { chemin: '/site/vitrine', libelle: 'Boutiques et catégories', court: 'Vitrine', icone: 'boutiques' },
  { chemin: '/site/reglages', libelle: 'Réglages du site', court: 'Réglages', icone: 'reglages' },
];

export const ONGLETS_RH: Onglet[] = [
  { chemin: '/rh', libelle: 'Tableau de bord', court: 'Tableau', icone: 'tableau' },
  { chemin: '/rh/employes', libelle: 'Employés', icone: 'equipe' },
  { chemin: '/rh/presences', libelle: 'Présences', icone: 'pointage' },
  { chemin: '/rh/conges', libelle: 'Congés', icone: 'calendrier' },
  { chemin: '/rh/avances', libelle: 'Avances', icone: 'argent' },
  { chemin: '/rh/paie', libelle: 'Paie', icone: 'paie', directrice: true },
];

/** Onglet du module correspondant à l'adresse (le tableau de bord par défaut). */
export const ongletDe = (onglets: Onglet[], chemin: string, directrice: boolean) =>
  onglets.filter((o) => directrice || !o.directrice).find((o) => o.chemin === chemin) ?? onglets[0];

// ---- Barre latérale par module (comme la plateforme de La Termitière) ---------
// Sur l'accueil : les rubriques générales puis la liste des modules. Dans un module :
// Accueil et Tableau de bord global, puis seulement les volets de ce module.
export type ModuleId = 'boutiques' | 'depenses' | 'rh' | 'site';
// Les modules sont rangés par pôle dans la barre latérale (« Espaces de gestion »).
export const POLES = ['Commerce', 'Finances', 'Personnel', 'Communication'] as const;
export const MODULES_GROUPE: { id: ModuleId; chemin: string; nom: string; icone: string; pole: typeof POLES[number] }[] = [
  { id: 'boutiques', chemin: '/enseignes', nom: 'Boutiques et magasins', icone: 'boutiques', pole: 'Commerce' },
  { id: 'depenses', chemin: '/depenses', nom: 'E-Dépenses', icone: 'argent', pole: 'Finances' },
  { id: 'rh', chemin: '/rh', nom: 'Ressources humaines', icone: 'equipe', pole: 'Personnel' },
  { id: 'site', chemin: '/site', nom: 'Site web', icone: 'monde', pole: 'Communication' },
];
/** Module ouvert d'après l'adresse (null sur l'accueil et les rubriques générales). */
export function moduleDe(chemin: string): ModuleId | null {
  if (/^\/(enseignes|enseigne|boutique|boutiques|magasins|analyses|stock|transferts)(\/|$)/.test(chemin)) return 'boutiques';
  if (/^\/depenses(\/|$)/.test(chemin)) return 'depenses';
  if (/^\/rh(\/|$)/.test(chemin)) return 'rh';
  if (/^\/site(\/|$)/.test(chemin)) return 'site';
  return null;
}
