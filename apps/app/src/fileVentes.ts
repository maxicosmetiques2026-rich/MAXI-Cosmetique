import { useCallback, useEffect, useState } from 'react';
import { messageErreur, supabase } from './supabase';

// Ventes hors connexion : quand le réseau manque, la vente est gardée sur l'appareil
// avec son identifiant définitif. Dès que le réseau revient, elle est envoyée ;
// la base ne l'enregistre jamais deux fois (identifiant rejouable). Si la base la
// refuse (stock épuisé entre-temps, plafond de crédit…), elle reste dans la file
// avec le motif, pour que la gérante la règle.

export interface VenteEnAttente {
  id: string;
  boutique: string;
  boutique_nom: string;
  creee_le: string;
  payload: Record<string, unknown>;
  total: number;
  erreur?: string;
  essais: number;
}

const CLE = 'maxi-file-ventes';
const evenement = 'maxi-file-ventes';

export function lireFile(): VenteEnAttente[] {
  try { return JSON.parse(localStorage.getItem(CLE) ?? '[]') as VenteEnAttente[]; } catch { return []; }
}
function ecrire(liste: VenteEnAttente[]) {
  try { localStorage.setItem(CLE, JSON.stringify(liste)); } catch { /* stockage plein ou bloqué */ }
  dispatchEvent(new Event(evenement));
}
export function mettreEnFile(v: Omit<VenteEnAttente, 'essais'>) { ecrire([...lireFile().filter((x) => x.id !== v.id), { ...v, essais: 0 }]); }
export function retirerDeFile(id: string) { ecrire(lireFile().filter((x) => x.id !== id)); }

/** Une erreur de réseau (et non un refus de la base) ? */
export function erreurReseau(e: { message?: string; code?: string } | null | undefined) {
  if (!navigator.onLine) return true;
  const m = (e?.message ?? '').toLowerCase();
  return !e?.code && (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('load failed') || m.includes('fetch'));
}

let envoiEnCours = false;
/** Envoie les ventes puis les autres opérations en attente, dans l'ordre ; s'arrête au premier souci de réseau. */
export async function envoyerFile() {
  if (envoiEnCours || !navigator.onLine) return;
  envoiEnCours = true;
  try {
    for (const v of lireFile()) {
      if (v.erreur) continue;   // conflit : attend une décision
      const { error } = await supabase.rpc('encaisser', { p_vente: v.payload });
      if (!error) { retirerDeFile(v.id); continue; }
      if (erreurReseau(error)) return;
      ecrire(lireFile().map((x) => (x.id === v.id ? { ...x, erreur: messageErreur(error), essais: x.essais + 1 } : x)));
    }
    for (const o of lireOperations()) {
      if (o.erreur) continue;
      const { error } = await supabase.rpc('executer_operation', { p_id: o.id, p_nature: o.nature, p_args: o.args, p_faite_le: o.creee_le });
      if (!error) { retirerOperation(o.id); continue; }
      if (erreurReseau(error)) return;
      ecrireOperations(lireOperations().map((x) => (x.id === o.id ? { ...x, erreur: messageErreur(error), essais: x.essais + 1 } : x)));
    }
  } finally { envoiEnCours = false; }
}

// ---- Autres opérations faites sans réseau ------------------------------------------------
// Réception, comptage d'inventaire, perte, remboursement de crédit : gardés avec leur
// identifiant définitif ; la base les exécute une seule fois (executer_operation).
export type NatureOperation = 'reception' | 'comptage' | 'perte' | 'remboursement';
export interface OperationEnAttente {
  id: string; nature: NatureOperation; args: Record<string, unknown>; libelle: string;
  boutique: string; boutique_nom: string; creee_le: string; erreur?: string; essais: number;
}
const CLE_OP = 'maxi-file-operations';
export const NATURE_OPERATION: Record<NatureOperation, string> = { reception: 'Réception', comptage: 'Comptage d’inventaire', perte: 'Perte', remboursement: 'Remboursement de crédit' };
export function lireOperations(): OperationEnAttente[] {
  try { return JSON.parse(localStorage.getItem(CLE_OP) ?? '[]') as OperationEnAttente[]; } catch { return []; }
}
function ecrireOperations(liste: OperationEnAttente[]) {
  try { localStorage.setItem(CLE_OP, JSON.stringify(liste)); } catch { /* stockage plein ou bloqué */ }
  dispatchEvent(new Event(evenement));
}
export function retirerOperation(id: string) { ecrireOperations(lireOperations().filter((x) => x.id !== id)); }
export function reessayerOperation(id: string) {
  ecrireOperations(lireOperations().map((x) => (x.id === id ? { ...x, erreur: undefined } : x)));
  void envoyerFile();
}

/** Exécute l'opération, ou la garde sur l'appareil si le réseau manque. */
export async function executerOuGarder(o: { id?: string; nature: NatureOperation; args: Record<string, unknown>; libelle: string; lieu: { id: string; nom: string } }):
  Promise<{ enAttente: boolean; erreur?: string; resultat?: unknown }> {
  const id = o.id ?? crypto.randomUUID();
  const garder = () => {
    ecrireOperations([...lireOperations().filter((x) => x.id !== id), { id, nature: o.nature, args: o.args, libelle: o.libelle,
      boutique: o.lieu.id, boutique_nom: o.lieu.nom, creee_le: new Date().toISOString(), essais: 0 }]);
    return { enAttente: true };
  };
  if (!navigator.onLine) return garder();
  const { data, error } = await supabase.rpc('executer_operation', { p_id: id, p_nature: o.nature, p_args: o.args, p_faite_le: new Date().toISOString() });
  if (error) return erreurReseau(error) ? garder() : { enAttente: false, erreur: messageErreur(error) };
  return { enAttente: false, resultat: (data as { resultat?: unknown } | null)?.resultat };
}

/** Ce qu'un client a déjà engagé dans des ventes ou remboursements pas encore envoyés. */
export function engagementsEnAttente(clientId: string) {
  let credit = 0, points = 0;
  const avoirs: Record<string, number> = {};
  for (const v of lireFile()) {
    const p = v.payload as { client_id?: string; credit?: number; points?: number; avoir?: number; avoir_retour?: string };
    if (p.client_id === clientId) { credit += Number(p.credit ?? 0); points += Number(p.points ?? 0); }
    if (p.avoir_retour) avoirs[p.avoir_retour] = (avoirs[p.avoir_retour] ?? 0) + Number(p.avoir ?? 0);
  }
  for (const o of lireOperations()) if (o.nature === 'remboursement' && o.args.client === clientId) credit -= Number(o.args.montant ?? 0);
  return { credit, points, avoirs };
}
/** Avoirs déjà engagés dans des ventes pas encore envoyées, par retour. */
export function avoirsEnAttente() { return engagementsEnAttente('').avoirs; }

/** Réessayer une vente en conflit (après correction du stock, par exemple). */
export function reessayer(id: string) {
  ecrire(lireFile().map((x) => (x.id === id ? { ...x, erreur: undefined } : x)));
  void envoyerFile();
}

/** État de la file, tenu à jour ; envoi automatique au retour du réseau et toutes les 30 secondes. */
export function useFileVentes() {
  const [file, setFile] = useState<VenteEnAttente[]>(() => lireFile());
  const [operations, setOperations] = useState<OperationEnAttente[]>(() => lireOperations());
  const [enLigne, setEnLigne] = useState(navigator.onLine);
  const maj = useCallback(() => { setFile(lireFile()); setOperations(lireOperations()); }, []);
  useEffect(() => {
    const enligne = () => { setEnLigne(true); void envoyerFile(); };
    const horsligne = () => setEnLigne(false);
    addEventListener(evenement, maj); addEventListener('storage', maj);
    addEventListener('online', enligne); addEventListener('offline', horsligne);
    const t = setInterval(() => { void envoyerFile(); }, 30000);
    void envoyerFile();
    return () => {
      removeEventListener(evenement, maj); removeEventListener('storage', maj);
      removeEventListener('online', enligne); removeEventListener('offline', horsligne); clearInterval(t);
    };
  }, [maj]);
  return { file, operations, enLigne, envoyer: envoyerFile };
}

// ---- Copies locales (caisse, stock, clients) pour travailler sans réseau ----------------------
/** Lit une donnée du serveur ; la garde sur l'appareil, ou reprend la dernière copie si le réseau manque. */
export async function avecCopie<T>(cle: string, lire: () => PromiseLike<{ data: T | null; error: { message?: string; code?: string } | null }>):
  Promise<{ data: T | null; error: { message?: string; code?: string } | null; copie?: string }> {
  const r = await lire();
  if (!r.error) { garderCopie(cle, r.data); return r; }
  if (erreurReseau(r.error)) { const c = lireCopie<T>(cle); if (c) return { data: c.donnees, error: null, copie: c.quand }; }
  return r;
}

export function garderCopie(boutique: string, donnees: unknown) {
  try { localStorage.setItem(`maxi-copie-caisse-${boutique}`, JSON.stringify({ quand: new Date().toISOString(), donnees })); } catch { /* plein */ }
}
export function lireCopie<T>(boutique: string): { quand: string; donnees: T } | null {
  try { return JSON.parse(localStorage.getItem(`maxi-copie-caisse-${boutique}`) ?? 'null'); } catch { return null; }
}
