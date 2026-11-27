import { useEffect, useState } from 'react';
import type { CarteProduit } from './api';

// Panier et favoris gardés dans le navigateur du visiteur (sans compte).
// Les prix et les disponibilités sont toujours revérifiés auprès du serveur avant la commande.

export interface LignePanier { id: string; nom: string; variante: string | null; photo: string | null; prix: number; quantite: number }

const CLE_PANIER = 'maxi-site-panier', CLE_FAVORIS = 'maxi-site-favoris', EVT = 'maxi-panier';
const lire = <T,>(cle: string, defaut: T): T => { try { return JSON.parse(localStorage.getItem(cle) ?? '') as T; } catch { return defaut; } };
const ecrire = (cle: string, v: unknown) => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch { /* stockage indisponible */ } dispatchEvent(new Event(EVT)); };

export const panier = {
  lignes: () => lire<LignePanier[]>(CLE_PANIER, []),
  ajouter(p: Pick<CarteProduit, 'id' | 'nom' | 'variante' | 'photo' | 'prix'>, quantite = 1) {
    const l = panier.lignes(); const x = l.find((y) => y.id === p.id);
    if (x) x.quantite = Math.min(99, x.quantite + quantite);
    else l.push({ id: p.id, nom: p.nom, variante: p.variante, photo: p.photo, prix: p.prix, quantite });
    ecrire(CLE_PANIER, l);
  },
  quantite(id: string, q: number) { ecrire(CLE_PANIER, panier.lignes().map((l) => (l.id === id ? { ...l, quantite: Math.max(1, Math.min(99, q)) } : l))); },
  retirer(id: string) { ecrire(CLE_PANIER, panier.lignes().filter((l) => l.id !== id)); },
  remplacer(l: LignePanier[]) { ecrire(CLE_PANIER, l); },
  vider() { ecrire(CLE_PANIER, []); },
};

export const favoris = {
  liste: () => lire<string[]>(CLE_FAVORIS, []),
  basculer(id: string) { const f = favoris.liste(); ecrire(CLE_FAVORIS, f.includes(id) ? f.filter((x) => x !== id) : [...f, id]); },
  remplacer(ids: string[]) { ecrire(CLE_FAVORIS, ids); },
};

export function usePanier() {
  const [etat, setEtat] = useState(() => ({ lignes: panier.lignes(), favoris: favoris.liste() }));
  useEffect(() => {
    const maj = () => setEtat({ lignes: panier.lignes(), favoris: favoris.liste() });
    addEventListener(EVT, maj); addEventListener('storage', maj);
    return () => { removeEventListener(EVT, maj); removeEventListener('storage', maj); };
  }, []);
  const nombre = etat.lignes.reduce((s, l) => s + l.quantite, 0);
  const total = etat.lignes.reduce((s, l) => s + l.quantite * l.prix, 0);
  return { ...etat, nombre, total };
}

// Petit message éphémère (« Ajouté au panier »).
export function annoncer(texte: string) { dispatchEvent(new CustomEvent('maxi-toast', { detail: texte })); }
