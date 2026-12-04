import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { DOMAINE_INTERNE, rolesDe, supabase, type Affectation, type Profil, type Role } from './supabase';
import { desabonnerPush } from './push';
import { confirmer } from './Confirmation';

interface EtatSession {
  chargement: boolean;
  session: Session | null;
  profil: Profil | null;
  /** Boutiques où l'employé travaille, avec son rôle dans chacune. */
  affectations: Affectation[];
  /** Rôles qui ouvrent les écrans (rôle global, ou rôles tenus en boutique). */
  roles: Role[];
  /** Compte connu de l'authentification mais sans profil actif (désactivé). */
  refuse: boolean;
  connecter: (identifiant: string, motDePasse: string) => Promise<string | null>;
  deconnecter: () => Promise<void>;
  recharger: () => Promise<void>;
}

const Contexte = createContext<EtatSession | null>(null);

export function emailInterne(identifiant: string) {
  return `${identifiant.trim().toLowerCase()}@${DOMAINE_INTERNE}`;
}

export function FournisseurSession({ children }: { children: ReactNode }) {
  const [chargement, setChargement] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profil, setProfil] = useState<Profil | null>(null);
  const [affectations, setAffectations] = useState<Affectation[]>([]);
  const [refuse, setRefuse] = useState(false);

  // Compte dont le profil est déjà chargé : évite de le relire quand Supabase annonce
  // une seconde fois la même connexion (au démarrage, au retour sur l'onglet).
  const charge = useRef<string | null>(null);
  const chargerProfil = useCallback(async (s: Session | null) => {
    charge.current = s?.user.id ?? null;
    if (!s) { setProfil(null); setAffectations([]); setRefuse(false); return; }
    // La RLS ne renvoie rien si le compte est désactivé.
    const [{ data }, { data: affs }] = await Promise.all([
      supabase.from('profils').select('*').eq('id', s.user.id).maybeSingle(),
      supabase.from('affectations').select('boutique_id, role, boutique:boutiques(*)').eq('profil_id', s.user.id),
    ]);
    setProfil((data as Profil) ?? null);
    setAffectations(((affs ?? []) as unknown as Affectation[]).sort((a, b) => a.boutique.nom.localeCompare(b.boutique.nom)));
    setRefuse(!data);
    try { if (data) localStorage.setItem('maxi-profil', JSON.stringify({ id: s.user.id, profil: data, affs })); } catch { /* plein */ }
  }, []);

  useEffect(() => {
    // Un seul point d'entrée : INITIAL_SESSION au démarrage, puis les changements.
    const { data: abonnement } = supabase.auth.onAuthStateChange((evt, s) => {
      setSession(s);
      if (evt === 'INITIAL_SESSION') {
        // Ouverture immédiate avec le profil gardé sur l'appareil ; la version à jour suit.
        try {
          const copie = JSON.parse(localStorage.getItem('maxi-profil') ?? 'null') as { id: string; profil: Profil; affs: Affectation[] } | null;
          if (copie && s && copie.id === s.user.id) {
            setProfil(copie.profil);
            setAffectations([...copie.affs].sort((a, b) => a.boutique.nom.localeCompare(b.boutique.nom)));
            setChargement(false);
          }
        } catch { /* copie illisible */ }
        setTimeout(() => { void chargerProfil(s).finally(() => setChargement(false)); }, 0);
        return;
      }
      if (evt === 'SIGNED_IN' && s && charge.current === s.user.id) return;
      if (evt === 'SIGNED_IN' || evt === 'SIGNED_OUT' || evt === 'USER_UPDATED') void chargerProfil(s);
    });
    return () => abonnement.subscription.unsubscribe();
  }, [chargerProfil]);

  const connecter = useCallback(async (identifiant: string, motDePasse: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: emailInterne(identifiant), password: motDePasse });
    if (!error) {
      // Connexion inscrite au journal (appareil utilisé), sans bloquer l'ouverture.
      void supabase.rpc('journaliser_connexion', { p_action: 'CONNEXION', p_appareil: navigator.userAgent.replace(/\s+/g, ' ').slice(0, 160) }).then(() => undefined, () => undefined);
      return null;
    }
    if (error.message === 'Invalid login credentials') return 'Identifiant ou mot de passe incorrect.';
    if (error.status === 429) return 'Trop de tentatives. Patientez quelques minutes.';
    return 'Connexion impossible. Vérifiez le réseau.';
  }, []);

  // Téléphone partagé ou perdu : à la déconnexion, on retire l'abonnement push
  // et on efface tout ce que l'app a gardé sur l'appareil.
  const deconnecter = useCallback(async () => {
    try {
      const enAttente = JSON.parse(localStorage.getItem('maxi-file-ventes') ?? '[]') as unknown[];
      const operations = JSON.parse(localStorage.getItem('maxi-file-operations') ?? '[]') as unknown[];
      const total = enAttente.length + operations.length;
      if (total && !(await confirmer(`${total} vente(s) ou opération(s) faite(s) hors connexion ne sont pas encore envoyées. En vous déconnectant, elles seront perdues. Se déconnecter quand même ?`, { titre: 'Se déconnecter', bouton: 'Me déconnecter quand même' }))) return;
    } catch { /* stockage indisponible */ }
    await desabonnerPush().catch(() => undefined);
    await Promise.resolve(supabase.rpc('journaliser_connexion', { p_action: 'DECONNEXION', p_appareil: navigator.userAgent.replace(/\s+/g, ' ').slice(0, 160) })).catch(() => undefined);
    await supabase.auth.signOut({ scope: 'local' });
    try { localStorage.clear(); sessionStorage.clear(); } catch { /* navigation privée */ }
    try {
      const bases = await indexedDB.databases?.();
      await Promise.all((bases ?? []).map((b) => b.name && new Promise((ok) => {
        const r = indexedDB.deleteDatabase(b.name!); r.onsuccess = r.onerror = r.onblocked = () => ok(null);
      })));
    } catch { /* navigateur sans indexedDB.databases */ }
    setProfil(null);
    setAffectations([]);
  }, []);

  const recharger = useCallback(() => chargerProfil(session), [chargerProfil, session]);
  const roles = profil ? rolesDe(profil, affectations) : [];

  return (
    <Contexte.Provider value={{ chargement, session, profil, affectations, roles, refuse, connecter, deconnecter, recharger }}>
      {children}
    </Contexte.Provider>
  );
}

export function useSession() {
  const c = useContext(Contexte);
  if (!c) throw new Error('useSession hors du FournisseurSession');
  return c;
}
