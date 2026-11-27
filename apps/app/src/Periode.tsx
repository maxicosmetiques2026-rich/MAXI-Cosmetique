import { useState } from 'react';

// Filtre de dates commun à tous les volets : un jour, un mois, ou une plage personnalisée.
// La période va de `debut` (inclus) à `fin` (exclue), en heure locale.

export type ModePeriode = 'jour' | 'mois' | 'plage';
export interface Periode { mode: ModePeriode; debut: Date; fin: Date; libelle: string }

const pad = (n: number) => String(n).padStart(2, '0');
const versJour = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const versMois = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const lireJour = (s: string) => { const [a, m, j] = s.split('-').map(Number); return new Date(a, m - 1, j); };
const plus = (d: Date, jours: number) => { const x = new Date(d); x.setDate(x.getDate() + jours); return x; };

export function periodeJour(d = new Date()): Periode {
  const debut = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const aujourdhui = versJour(new Date()) === versJour(debut);
  return { mode: 'jour', debut, fin: plus(debut, 1), libelle: aujourdhui ? 'aujourd’hui' : debut.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) };
}
export function periodeMois(d = new Date()): Periode {
  const debut = new Date(d.getFullYear(), d.getMonth(), 1);
  return { mode: 'mois', debut, fin: new Date(d.getFullYear(), d.getMonth() + 1, 1), libelle: debut.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) };
}
export function periodePlage(du: Date, au: Date): Periode {
  const [a, b] = du <= au ? [du, au] : [au, du];
  const debut = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const fin = plus(new Date(b.getFullYear(), b.getMonth(), b.getDate()), 1);
  const f = (x: Date) => x.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  return { mode: 'plage', debut, fin, libelle: `du ${f(debut)} au ${f(plus(fin, -1))}` };
}

/** Les jours de la période (pour un graphique jour par jour). */
export function joursDe(p: Periode) {
  const jours: Date[] = [];
  for (let d = new Date(p.debut); d < p.fin && jours.length < 93; d = plus(d, 1)) jours.push(new Date(d));
  return jours;
}

export function FiltrePeriode({ valeur, onChange }: { valeur: Periode; onChange: (p: Periode) => void }) {
  const [du, setDu] = useState(versJour(valeur.debut));
  const [au, setAu] = useState(versJour(plus(valeur.fin, -1)));
  const changerMode = (m: ModePeriode) => {
    if (m === 'jour') onChange(periodeJour());
    else if (m === 'mois') onChange(periodeMois());
    else { const p = periodePlage(lireJour(du), lireJour(au)); onChange(p); }
  };
  const aujourdhui = versJour(new Date());

  return (
    <div className="filtre-periode" role="group" aria-label="Période">
      <div className="choix-segment" role="tablist" aria-label="Type de période">
        {(['jour', 'mois', 'plage'] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={valeur.mode === m} className="segment" onClick={() => changerMode(m)}>
            {m === 'jour' ? 'Jour' : m === 'mois' ? 'Mois' : 'Plage'}
          </button>
        ))}
      </div>
      {valeur.mode === 'jour' && (
        <input type="date" className="champ-date" value={versJour(valeur.debut)} max={aujourdhui} aria-label="Jour"
          onChange={(e) => e.target.value && onChange(periodeJour(lireJour(e.target.value)))} />
      )}
      {valeur.mode === 'mois' && (
        <input type="month" className="champ-date" value={versMois(valeur.debut)} max={versMois(new Date())} aria-label="Mois"
          onChange={(e) => e.target.value && onChange(periodeMois(lireJour(e.target.value + '-01')))} />
      )}
      {valeur.mode === 'plage' && (
        <span className="plage">
          <input type="date" className="champ-date" value={du} max={aujourdhui} aria-label="Du"
            onChange={(e) => { if (!e.target.value) return; setDu(e.target.value); onChange(periodePlage(lireJour(e.target.value), lireJour(au))); }} />
          <span aria-hidden="true">→</span>
          <input type="date" className="champ-date" value={au} max={aujourdhui} aria-label="Au"
            onChange={(e) => { if (!e.target.value) return; setAu(e.target.value); onChange(periodePlage(lireJour(du), lireJour(e.target.value))); }} />
        </span>
      )}
    </div>
  );
}
