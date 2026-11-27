import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';

// Actions faites par les autres et pas encore vues : les notifications non lues,
// rangées par l'adresse de la page qu'elles concernent. Ouvrir la page les marque lues.

const EVENEMENT = 'maxi-notifs-lues';
// Rubriques du groupe qui regroupent d'autres adresses.
const ALIAS: Record<string, string[]> = { '/enseignes': ['/boutique/', '/magasins'], '/rh': ['/rh'], '/depenses': ['/depenses'] };

const correspond = (lien: string, chemin: string, exact = false) => {
  if (exact || chemin === '/') return lien === chemin;
  if (lien === chemin || lien.startsWith(chemin + '/') || lien.startsWith(chemin + '?')) return true;
  return (ALIAS[chemin] ?? []).some((a) => lien.startsWith(a));
};

export function useNonLus(actif: boolean) {
  const [liste, setListe] = useState<{ id: number; lien: string }[]>([]);
  const charger = useCallback(async () => {
    const { data } = await supabase.from('notifications').select('id, lien').is('lu_le', null).is('archive_le', null).limit(500);
    setListe((data ?? []) as { id: number; lien: string }[]);
  }, []);
  useEffect(() => {
    if (!actif) return;
    void charger();
    const t = setInterval(() => { void charger(); }, 45_000);
    addEventListener(EVENEMENT, charger);
    return () => { clearInterval(t); removeEventListener(EVENEMENT, charger); };
  }, [actif, charger]);
  /** Nombre d'actions non vues pour une adresse (exact : seulement cette page). */
  const compter = useCallback((chemin: string, exact = false) => liste.filter((n) => correspond(n.lien, chemin, exact)).length, [liste]);
  /** La page est ouverte : ses actions sont vues. */
  const marquerVues = useCallback(async (chemin: string) => {
    const ids = liste.filter((n) => correspond(n.lien, chemin, true) || (chemin !== '/' && n.lien.startsWith(chemin + '/'))).map((n) => n.id);
    if (!ids.length) return;
    setListe((l) => l.filter((n) => !ids.includes(n.id)));
    await supabase.rpc('marquer_notifications_lues', { p_ids: ids });
    dispatchEvent(new Event(EVENEMENT));
  }, [liste]);
  return { compter, marquerVues };
}
