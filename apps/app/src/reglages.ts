import { useEffect, useState } from 'react';
import { garderCopie, lireCopie } from './fileVentes';
import { supabase } from './supabase';

// Réglages généraux lus par tout l'appareil (ticket, modes de paiement), gardés
// en copie pour marcher hors connexion. La base reste seule juge à l'envoi.

export interface ReglagesGeneraux {
  ticket_entete: string; ticket_pied: string; ticket_mentions: string; ticket_afficher_caissier: boolean;
  format_date: 'court' | 'long';
  paiement_tmoney_actif: boolean; paiement_flooz_actif: boolean; paiement_carte_actif: boolean; paiement_credit_actif: boolean;
}
export const REGLAGES_DEFAUT: ReglagesGeneraux = {
  ticket_entete: '', ticket_pied: 'Merci de votre visite !', ticket_mentions: '', ticket_afficher_caissier: true, format_date: 'court',
  paiement_tmoney_actif: true, paiement_flooz_actif: true, paiement_carte_actif: true, paiement_credit_actif: true,
};
const CLES = Object.keys(REGLAGES_DEFAUT) as (keyof ReglagesGeneraux)[];
let actuels: ReglagesGeneraux = { ...REGLAGES_DEFAUT, ...(lireCopie<Partial<ReglagesGeneraux>>('reglages-generaux')?.donnees ?? {}) };
let chargement: Promise<ReglagesGeneraux> | null = null;

export const reglages = () => actuels;

export function chargerReglages(forcer = false): Promise<ReglagesGeneraux> {
  if (chargement && !forcer) return chargement;
  chargement = Promise.resolve(supabase.from('parametres').select('cle, valeur').in('cle', CLES)).then(({ data, error }) => {
    if (!error && data) {
      const r = { ...REGLAGES_DEFAUT } as Record<string, unknown>;
      for (const x of data as { cle: string; valeur: unknown }[]) r[x.cle] = x.valeur;
      actuels = r as unknown as ReglagesGeneraux;
      garderCopie('reglages-generaux', actuels);
    }
    return actuels;
  });
  return chargement;
}

export function useReglages() {
  const [r, setR] = useState<ReglagesGeneraux>(actuels);
  useEffect(() => { void chargerReglages().then(setR); }, []);
  return r;
}

/** Date et heure du ticket, au format réglé. */
export const dateReglee = (d: Date) => (actuels.format_date === 'long'
  ? d.toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }));
