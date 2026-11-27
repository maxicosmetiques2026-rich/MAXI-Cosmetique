// Fond décoratif : de vrais produits de beauté dessinés au trait (pot de crème,
// rouge à lèvres, parfum, vernis, flacon pompe, tube, poudrier, mascara, pinceau,
// sérum), qui flottent doucement. Purement décoratif : ignoré par les lecteurs
// d'écran, sans effet sur les clics, immobile si l'appareil demande moins de mouvement.

import type { CSSProperties, ReactNode } from 'react';

export const PRODUITS: Record<string, ReactNode> = {
  pot: (
    <>
      <rect x="13" y="15" width="38" height="11" rx="3.5" />
      <path d="M17 18.5h30" opacity=".5" />
      <path d="M15 26h34v19a7 7 0 0 1-7 7H22a7 7 0 0 1-7-7z" />
      <rect x="15" y="32" width="34" height="9" className="fb-remplissage" />
      <path d="M28 36.5c2-3 6-3 8 0" />
      <path d="M20 46c1 1.6 2.4 2.4 4 2.6" opacity=".6" />
    </>
  ),
  rouge: (
    <>
      <path d="M26 25V13.5L38 7.5V25z" className="fb-remplissage-rose" />
      <rect x="25" y="25" width="14" height="8" rx="1" />
      <rect x="22.5" y="33" width="19" height="4.5" rx="1.2" />
      <rect x="23.5" y="37.5" width="17" height="19" rx="2.5" />
      <path d="M27 42v10" opacity=".5" />
    </>
  ),
  parfum: (
    <>
      <rect x="25" y="5" width="14" height="10" rx="3" />
      <rect x="28.5" y="15" width="7" height="5.5" />
      <path d="M19 21h26a5 5 0 0 1 5 5v21a9 9 0 0 1-9 9H23a9 9 0 0 1-9-9V26a5 5 0 0 1 5-5z" />
      <rect x="22.5" y="31" width="19" height="13" rx="2.5" className="fb-remplissage" />
      <path d="M18 27l3 20" opacity=".45" />
      <path d="M10 10l-3-2M10 15H6M12 6l-1.5-3" opacity=".7" />
    </>
  ),
  vernis: (
    <>
      <rect x="27" y="5" width="10" height="21" rx="3.5" />
      <path d="M29 9h6" opacity=".5" />
      <rect x="18" y="26" width="28" height="29" rx="8" />
      <path d="M20 38.5c4 2 8-1.5 12 0s8 2 12 0v8.5a6 6 0 0 1-6 6H26a6 6 0 0 1-6-6z" className="fb-remplissage-rose" />
      <path d="M23 31c1.5-1.4 3-2 5-2" opacity=".6" />
    </>
  ),
  pompe: (
    <>
      <path d="M30 6h15v4.5h-9" />
      <rect x="30" y="6" width="5" height="11" />
      <rect x="25.5" y="17" width="14" height="5.5" rx="1.2" />
      <rect x="20" y="22.5" width="25" height="35" rx="7" />
      <rect x="24.5" y="31" width="16" height="14" rx="2.5" className="fb-remplissage" />
      <path d="M28 36h9M28 40h6" opacity=".55" />
    </>
  ),
  tube: (
    <>
      <path d="M17 7h30l-2.5 6.5h-25z" />
      <path d="M17.5 10.5h29" opacity=".5" />
      <path d="M19.5 13.5h25l-4 36h-17z" />
      <path d="M23 24h18M24 30h16" opacity=".6" />
      <rect x="23" y="34" width="18" height="8" rx="2" className="fb-remplissage" />
      <rect x="25.5" y="49.5" width="13" height="9" rx="2.2" />
    </>
  ),
  poudrier: (
    <>
      <ellipse cx="32" cy="19" rx="21" ry="12" />
      <ellipse cx="32" cy="19" rx="15.5" ry="8" className="fb-remplissage" />
      <path d="M24 16c2.5-2.5 6-3.4 9-3" opacity=".7" />
      <path d="M11.5 23.5l1.5 8M52.5 23.5l-1.5 8" opacity=".6" />
      <ellipse cx="32" cy="43" rx="22" ry="12" />
      <ellipse cx="32" cy="42" rx="16" ry="7.5" className="fb-remplissage-rose" />
      <circle cx="38" cy="41" r="4" opacity=".7" />
    </>
  ),
  mascara: (
    <>
      <rect x="6" y="28" width="30" height="9" rx="4.5" />
      <path d="M12 28v9" opacity=".5" />
      <path d="M36 32.5h9" />
      <rect x="45" y="29" width="13" height="7" rx="3.5" className="fb-remplissage" />
      <path d="M47 27v-2M50 27v-2.5M53 27v-2.5M56 27v-2M47 38v2M50 38v2.5M53 38v2.5M56 38v2" opacity=".75" />
    </>
  ),
  pinceau: (
    <>
      <path d="M10 56l20-20" strokeWidth="4.2" />
      <path d="M28.5 37.5l6-6 4 4-6 6z" />
      <path d="M38 31.5c3-8.5 10-14.5 18-17-1.5 8-7.5 15-15 18z" className="fb-remplissage-rose" />
      <path d="M43 27l6-6" opacity=".55" />
    </>
  ),
  serum: (
    <>
      <path d="M27 15.5c0-6 2-10 5-10s5 4 5 10z" className="fb-remplissage-rose" />
      <rect x="25" y="15.5" width="14" height="7" rx="1.5" />
      <path d="M30 22.5v8" opacity=".5" />
      <rect x="21" y="22.5" width="22" height="33" rx="6" />
      <rect x="24.5" y="33" width="15" height="12" rx="2.5" className="fb-remplissage" />
      <path d="M32 58.5c-1.6 0-2.6-1-2.6-2.4 0-1.6 2.6-4.2 2.6-4.2s2.6 2.6 2.6 4.2c0 1.4-1 2.4-2.6 2.4z" opacity=".75" />
    </>
  ),
};

// Position (en % de l'écran), taille (px), rotation de départ, durée et retard de l'animation.
const PLACEMENT: { p: keyof typeof PRODUITS; x: number; y: number; t: number; r: number; d: number; a: number; mobile?: boolean }[] = [
  { p: 'pot', x: 4, y: 12, t: 74, r: -8, d: 9, a: 0, mobile: true },
  { p: 'rouge', x: 90, y: 9, t: 66, r: 14, d: 11, a: -2 },
  { p: 'parfum', x: 93, y: 46, t: 82, r: -6, d: 10, a: -5, mobile: true },
  { p: 'vernis', x: 6, y: 52, t: 58, r: 10, d: 8.5, a: -3 },
  { p: 'pompe', x: 78, y: 80, t: 76, r: 6, d: 12, a: -7, mobile: true },
  { p: 'tube', x: 22, y: 84, t: 64, r: -18, d: 10.5, a: -1 },
  { p: 'poudrier', x: 52, y: 4, t: 70, r: 4, d: 13, a: -6 },
  { p: 'mascara', x: 62, y: 60, t: 72, r: -24, d: 9.5, a: -4 },
  { p: 'pinceau', x: 36, y: 34, t: 62, r: 8, d: 11.5, a: -8 },
  { p: 'serum', x: 46, y: 90, t: 60, r: -10, d: 8, a: -2.5, mobile: true },
];
const ETINCELLES = [
  { x: 16, y: 30, t: 14, a: 0 }, { x: 84, y: 28, t: 11, a: -1.4 }, { x: 70, y: 18, t: 9, a: -2.6 },
  { x: 12, y: 72, t: 12, a: -0.8 }, { x: 88, y: 66, t: 10, a: -3.2 }, { x: 58, y: 76, t: 13, a: -1.9 }, { x: 30, y: 12, t: 9, a: -2.2 },
];

export function FondBeaute() {
  return (
    <div className="fond-beaute" aria-hidden="true">
      {PLACEMENT.map((e, i) => (
        <svg key={i} className={'fb-produit' + (e.mobile ? ' fb-mobile' : '')} viewBox="0 0 64 64" width={e.t} height={e.t}
          style={{ left: `${e.x}%`, top: `${e.y}%`, '--r': `${e.r}deg`, '--d': `${e.d}s`, '--a': `${e.a}s` } as CSSProperties}
          fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {PRODUITS[e.p]}
        </svg>
      ))}
      {ETINCELLES.map((e, i) => (
        <svg key={'e' + i} className="fb-etincelle" viewBox="-8 -8 16 16" width={e.t} height={e.t}
          style={{ left: `${e.x}%`, top: `${e.y}%`, '--a': `${e.a}s` } as CSSProperties}>
          <path d="M0-7l1.8 5.2L7 0 1.8 1.8 0 7-1.8 1.8-7 0-1.8-1.8z" fill="currentColor" />
        </svg>
      ))}
    </div>
  );
}
