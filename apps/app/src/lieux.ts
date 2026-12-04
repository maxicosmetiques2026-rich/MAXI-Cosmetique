import { useEffect, useState } from 'react';
import { useSession } from './session';
import { supabase } from './supabase';

// Les lieux auxquels le compte a accès : boutiques et magasins.
// La Directrice les voit tous ; une gérante ou un superviseur, ceux qui lui sont confiés.

export interface Lieu {
  id: string; nom: string; code: string; enseigne_id: string | null; magasin_general: boolean; actif: boolean; horaires: string | null;
}

// Mémoire liée au compte connecté : on ne charge qu'une fois connecté (avant, la base
// ne renvoie rien), et on ne garde jamais une réponse vide ou en erreur.
let cache: { compte: string; promesse: Promise<Lieu[]> } | null = null;
function charger(compte: string) {
  if (cache?.compte === compte) return cache.promesse;
  const promesse = Promise.resolve(
    supabase.from('boutiques').select('id, nom, code, enseigne_id, magasin_general, actif, horaires')
      .order('magasin_general').order('nom')
      .then(({ data, error }) => {
        const liste = (data as Lieu[]) ?? [];
        if (error || !liste.length) cache = null;   // on réessaiera au prochain affichage
        else try { localStorage.setItem('maxi-lieux', JSON.stringify({ compte, liste })); } catch { /* plein */ }
        return liste;
      }),
  );
  cache = { compte, promesse };
  return promesse;
}

/** Dernière liste gardée sur l'appareil : affichage immédiat, la version à jour suit. */
function copieLieux(compte: string | undefined) {
  try {
    const c = JSON.parse(localStorage.getItem('maxi-lieux') ?? 'null') as { compte: string; liste: Lieu[] } | null;
    return c && compte && c.compte === compte ? c : null;
  } catch { return null; }
}

/** À appeler après une création ou une modification de boutique. */
export function oublierLieux() { cache = null; cacheEnseignes = null; }

export function useLieux() {
  const { profil, affectations } = useSession();
  const compte = profil?.id;
  const [tous, setTous] = useState<{ compte: string; liste: Lieu[] } | null>(() => copieLieux(compte));
  useEffect(() => {
    if (!compte) return;
    let vivant = true;
    setTous((t) => (t?.compte === compte ? t : copieLieux(compte)));
    void charger(compte).then((liste) => { if (vivant) setTous({ compte, liste }); });
    return () => { vivant = false; };
  }, [compte]);
  if (!profil || !tous || tous.compte !== profil.id) return null;
  if (profil.role === 'super_admin' || profil.role === 'responsable_enseigne') return tous.liste;
  return tous.liste.filter((l) => affectations.some((a) => a.boutique_id === l.id));
}

/** Tous les lieux du groupe, même ceux qui ne sont pas confiés au compte (destinations de transfert). */
export function useTousLesLieux() {
  const { profil } = useSession();
  const compte = profil?.id;
  const [tous, setTous] = useState<{ compte: string; liste: Lieu[] } | null>(() => copieLieux(compte));
  useEffect(() => {
    if (!compte) return;
    let vivant = true;
    setTous((t) => (t?.compte === compte ? t : copieLieux(compte)));
    void charger(compte).then((liste) => { if (vivant) setTous({ compte, liste }); });
    return () => { vivant = false; };
  }, [compte]);
  return !profil || !tous || tous.compte !== profil.id ? null : tous.liste;
}

// Enseignes (MAXI Cosmétique, Bazar…) : les boutiques physiques se rangent dessous.
export interface EnseigneLieu { id: string; nom: string; couleur: string | null }
let cacheEnseignes: Promise<EnseigneLieu[]> | null = null;
export function oublierEnseignes() { cacheEnseignes = null; }
export function useEnseignes() {
  const { profil } = useSession();
  const [liste, setListe] = useState<EnseigneLieu[] | null>(null);
  useEffect(() => {
    if (!profil) return;
    let vivant = true;
    cacheEnseignes ??= Promise.resolve(supabase.from('enseignes').select('id, nom, couleur').order('nom')
      .then(({ data }) => { const l = (data as EnseigneLieu[]) ?? []; if (!l.length) cacheEnseignes = null; return l; }));
    void cacheEnseignes.then((l) => { if (vivant) setListe(l); });
    return () => { vivant = false; };
  }, [profil]);
  return liste;
}
