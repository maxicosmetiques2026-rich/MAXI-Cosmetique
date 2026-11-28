import { useEffect, useRef, useState } from 'react';

// Taille de l'affichage : une petite icône dans l'en-tête ; elle ouvre, juste sous la barre
// (angle supérieur droit), un réglage − / 100 % / + qui agrandit ou réduit toute l'application
// (de 70 % à 150 %), gardé sur cet appareil.

const CLE = 'maxi-zoom';
const MIN = 0.7, MAX = 1.5, PAS = 0.1;

function lire() {
  try { const z = Number(localStorage.getItem(CLE)); return z >= MIN && z <= MAX ? z : 1; } catch { return 1; }
}
function appliquer(z: number) {
  document.documentElement.style.setProperty('zoom', z === 1 ? '' : String(z));
  // Les hauteurs « écran » (100dvh) sont agrandies avec le zoom : la caisse s'en sert pour rester dans l'écran.
  document.documentElement.style.setProperty('--zoom', String(z));
  try { if (z === 1) localStorage.removeItem(CLE); else localStorage.setItem(CLE, String(z)); } catch { /* */ }
}
// Dès le chargement : la taille choisie revient.
appliquer(lire());

export function BoutonsZoom() {
  const [z, setZ] = useState(lire);
  const [ouvert, setOuvert] = useState(false);
  const zone = useRef<HTMLSpanElement>(null);
  const changer = (n: number) => { const v = Math.round(Math.min(MAX, Math.max(MIN, n)) * 10) / 10; setZ(v); appliquer(v); };
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: PointerEvent) => { if (!zone.current?.contains(e.target as Node)) setOuvert(false); };
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape') setOuvert(false); };
    document.addEventListener('pointerdown', fermer); document.addEventListener('keydown', echap);
    return () => { document.removeEventListener('pointerdown', fermer); document.removeEventListener('keydown', echap); };
  }, [ouvert]);
  return (
    <span className="zoom-zone" ref={zone}>
      <button type="button" className={'bouton-icone zoom-declencheur' + (z !== 1 ? ' zoom-modifie' : '')} aria-expanded={ouvert} aria-haspopup="dialog"
        onClick={() => setOuvert((o) => !o)} title={`Taille de l’affichage (${Math.round(z * 100)} %)`} aria-label={`Taille de l’affichage : ${Math.round(z * 100)} %`}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19 9.5 5h1L16 19M6.2 14h7.6" /><path d="M17 9h4M19 7v4" />
        </svg>
      </button>
      {ouvert && (
        <span className="zoom" role="dialog" aria-label="Taille de l’affichage">
          <button type="button" className="zoom-bouton" onClick={() => changer(z - PAS)} disabled={z <= MIN} title="Réduire l’affichage" aria-label="Réduire l’affichage">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14" /></svg>
          </button>
          <button type="button" className="zoom-valeur" onClick={() => changer(1)} title="Revenir à 100 %">{Math.round(z * 100)} %</button>
          <button type="button" className="zoom-bouton" onClick={() => changer(z + PAS)} disabled={z >= MAX} title="Agrandir l’affichage" aria-label="Agrandir l’affichage">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
          </button>
        </span>
      )}
    </span>
  );
}
