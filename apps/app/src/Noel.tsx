// Décorations de Noël : flocons qui s'accumulent en bas, sapins de l'en-tête, guirlande, bonnet, houx.
// Elles apparaissent et disparaissent seules, chaque année, du 1er décembre au 6 janvier.
// Purement décoratif : ignoré par les lecteurs d'écran, sans effet sur les clics,
// immobile si l'appareil demande moins de mouvement.

import { useId, useState, type CSSProperties } from 'react';

const DECEMBRE = 11;
const JANVIER = 0;
const DERNIER_JOUR_JANVIER = 6;

export function estNoel(d = new Date()): boolean {
  return d.getMonth() === DECEMBRE || (d.getMonth() === JANVIER && d.getDate() <= DERNIER_JOUR_JANVIER);
}

/** Le mot de la période : « Joyeuses fêtes » en décembre, « Bonne année » début janvier. */
export function voeux(d = new Date()): string {
  return d.getMonth() === JANVIER ? 'Bonne année' : 'Joyeuses fêtes';
}

// Position (% de la largeur), taille (px), durée de chute et retard (s) ; `mobile` : gardé sur téléphone.
const FLOCONS: { x: number; t: number; d: number; a: number; mobile?: boolean }[] = [
  { x: 3, t: 20, d: 19, a: -2, mobile: true }, { x: 9, t: 13, d: 24, a: -15 }, { x: 15, t: 26, d: 17, a: -9, mobile: true },
  { x: 22, t: 14, d: 22, a: -4 }, { x: 28, t: 18, d: 26, a: -20, mobile: true }, { x: 35, t: 12, d: 20, a: -12 },
  { x: 41, t: 24, d: 18, a: -6, mobile: true }, { x: 48, t: 15, d: 25, a: -17 }, { x: 54, t: 20, d: 21, a: -1, mobile: true },
  { x: 61, t: 13, d: 23, a: -11 }, { x: 67, t: 26, d: 18, a: -14, mobile: true }, { x: 74, t: 16, d: 27, a: -7 },
  { x: 80, t: 19, d: 20, a: -18, mobile: true }, { x: 87, t: 13, d: 24, a: -3 }, { x: 92, t: 24, d: 19, a: -10, mobile: true }, { x: 97, t: 15, d: 22, a: -16 },
];
const BRANCHES = [0, 60, 120, 180, 240, 300];

/** Flocons qui tombent derrière le contenu. */
export function NeigeNoel() {
  if (!estNoel()) return null;
  return (
    <div className="noel-neige" aria-hidden="true">
      {FLOCONS.map((f) => (
        <svg key={f.x} className={'noel-flocon' + (f.mobile ? ' noel-flocon-mobile' : '')} viewBox="-12 -12 24 24" width={f.t} height={f.t}
          style={{ left: `${f.x}%`, '--d': `${f.d}s`, '--a': `${f.a}s` } as CSSProperties}
          fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          {BRANCHES.map((r) => <path key={r} d="M0 0V-10M-3 -8.5L0 -5.5L3 -8.5" transform={`rotate(${r})`} />)}
        </svg>
      ))}
      <NeigePosee className="noel-tas-ecran" />
    </div>
  );
}

// La couche de neige grandit depuis l'ouverture de l'application : changer de page ne la fait pas repartir de zéro.
const DEBUT = Date.now();

/** Neige tombée : une fine couche ondulée qui monte peu à peu, puis reste. */
export function NeigePosee({ className }: { className: string }) {
  const id = 'noel-' + useId().replace(/:/g, '');
  const [retard] = useState(() => `${(DEBUT - Date.now()) / 1000}s`);
  if (!estNoel()) return null;
  return (
    <svg className={'noel-tas ' + className} width="100%" height="14" aria-hidden="true" style={{ animationDelay: retard }}>
      <defs>
        <pattern id={id} width="150" height="14" patternUnits="userSpaceOnUse">
          <path d="M0 14V7C12 7 16 3 30 3S52 8 66 8S88 2 104 2S134 7 150 7V14Z" fill="#fff" />
          <path d="M0 7C12 7 16 3 30 3S52 8 66 8S88 2 104 2S134 7 150 7" fill="none" stroke="#bcd6e8" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="100%" height="14" fill={`url(#${id})`} />
    </svg>
  );
}

// Sapins de l'en-tête : position (%), hauteur (px) ; les petits écrans n'en gardent que trois.
const SAPINS: { x: number; h: number; mobile?: boolean }[] = [
  { x: 5, h: 26, mobile: true }, { x: 34, h: 30 }, { x: 40, h: 40 }, { x: 45, h: 26 },
  { x: 56, h: 34, mobile: true }, { x: 62, h: 24 }, { x: 70, h: 38 }, { x: 75, h: 26 }, { x: 95, h: 24, mobile: true },
];
const GRAINS = Array.from({ length: 16 }, (_, i) => ({ x: 3 + i * 6.2, t: 3 + (i % 3), d: 5 + (i * 7) % 5, a: -((i * 13) % 9) }));

/** Décor de l'en-tête, derrière le nom et les boutons : sapins, neige qui tombe et se dépose. */
export function DecorEntete() {
  if (!estNoel()) return null;
  return (
    <span className="noel-entete" aria-hidden="true">
      {SAPINS.map((s) => (
        <svg key={s.x} className={'noel-sapin' + (s.mobile ? ' noel-sapin-mobile' : '')} viewBox="-26 -72 52 73" height={s.h} width={s.h * 52 / 73} style={{ left: `${s.x}%` }}><SapinScene /></svg>
      ))}
      {GRAINS.map((g) => (
        <span key={g.x} className="noel-grain" style={{ left: `${g.x}%`, width: g.t, height: g.t, '--d': `${g.d}s`, '--a': `${g.a}s` } as CSSProperties} />
      ))}
      <NeigePosee className="noel-tas-entete" />
    </span>
  );
}

const PAS = 34; // écart entre deux ampoules (px)
const AMPOULES = ['#d4322c', '#f2b632', '#2f8f5b', '#FF7A00'];

/** Guirlande lumineuse : elle remplit toute la largeur de son parent, les ampoules clignotent en alternance. */
export function GuirlandeNoel({ className = '' }: { className?: string }) {
  const id = 'noel-' + useId().replace(/:/g, '');
  if (!estNoel()) return null;
  const largeur = PAS * AMPOULES.length;
  return (
    <svg className={'noel-guirlande ' + className} width="100%" height="24" aria-hidden="true">
      <defs>
        <pattern id={id + 'fil'} width={PAS} height="24" patternUnits="userSpaceOnUse">
          <path d={`M0 2Q${PAS / 2} 14 ${PAS} 2`} fill="none" stroke="#2f6b47" strokeWidth="1.6" />
        </pattern>
        {[0, 1].map((parite) => (
          <pattern key={parite} id={id + parite} width={largeur} height="24" patternUnits="userSpaceOnUse">
            {AMPOULES.map((couleur, i) => i % 2 === parite && (
              <g key={couleur} transform={`translate(${PAS * i + PAS / 2} 8)`}>
                <circle cy="7" r="7.5" fill={couleur} opacity=".22" />
                <rect x="-2" y="-1.5" width="4" height="4" rx="1" fill="#2f6b47" />
                <path d="M0 2C4 4 4.2 9 0 13C-4.2 9 -4 4 0 2Z" fill={couleur} />
                <path d="M-1.3 5.5V8" stroke="#fff" strokeWidth="1" strokeLinecap="round" opacity=".8" />
              </g>
            ))}
          </pattern>
        ))}
      </defs>
      <rect width="100%" height="24" fill={`url(#${id}fil)`} />
      {[0, 1].map((parite) => <rect key={parite} className={'noel-ampoules noel-ampoules-' + parite} width="100%" height="24" fill={`url(#${id}${parite})`} />)}
    </svg>
  );
}

/** Bonnet, dessiné autour du point (0, 0) : le milieu du bord en fourrure. */
export function DessinBonnet() {
  return (
    <g>
      <path d="M-11 0C-10 -11 -3 -17 5 -16C12 -15 16 -9 16 -2C12 -6 10 -6 11 0Z" fill="#d4322c" />
      <path d="M5 -16C12 -15 16 -9 16 -2C13.5 -8 10 -11 5 -16Z" fill="#a8221d" />
      <rect x="-13" y="-3" width="26" height="6.5" rx="3.25" fill="#fff" stroke="#ead9cc" strokeWidth=".7" />
      <circle cx="16" cy="0" r="3.6" fill="#fff" stroke="#ead9cc" strokeWidth=".7" />
    </g>
  );
}

/** Bonnet posé sur le logo rond. */
export function BonnetLogo() {
  if (!estNoel()) return null;
  return <svg className="noel-bonnet" viewBox="-15 -18 36 23" aria-hidden="true"><DessinBonnet /></svg>;
}

/** Brin de houx, à côté du titre de chaque page. */
export function HouxNoel() {
  if (!estNoel()) return null;
  return (
    <svg className="noel-houx" viewBox="0 0 40 28" width="34" height="24" aria-hidden="true">
      <path d="M19 17C15 17 14 21 10 19C9 16 5 17 2 13C5 11 5 7 9 8C11 5 14 7 15 9C18 10 18 14 19 17Z" fill="#2f8f5b" />
      <path d="M21 17C25 17 26 21 30 19C31 16 35 17 38 13C35 11 35 7 31 8C29 5 26 7 25 9C22 10 22 14 21 17Z" fill="#26774b" />
      <path d="M18 16L6 12.5M22 16L34 12.5" stroke="#cfe8d8" strokeWidth=".9" strokeLinecap="round" opacity=".7" />
      <circle cx="17" cy="20" r="3.6" fill="#d4322c" /><circle cx="23.5" cy="20" r="3.6" fill="#c02a25" /><circle cx="20" cy="15.5" r="3.6" fill="#e0453e" />
      <circle cx="19" cy="14.5" r=".9" fill="#fff" opacity=".8" />
    </svg>
  );
}

const BOULES = [
  { x: -6, y: -42, c: '#d4322c' }, { x: 5, y: -36, c: '#f2b632' }, { x: -10, y: -24, c: '#FF7A00' }, { x: 2, y: -25, c: '#d4322c' },
  { x: 12, y: -20, c: '#f2b632' }, { x: -14, y: -10.5, c: '#f2b632' }, { x: -3, y: -11.5, c: '#FF7A00' }, { x: 9, y: -10, c: '#d4322c' },
];

/** Sapin décoré et ses cadeaux, pied à l'origine : à placer dans une scène dessinée. */
export function SapinScene() {
  return (
    <g>
      <rect x="-3" y="-8" width="6" height="8" fill="#8a5a36" />
      <path d="M0 -62L12 -42H6L16 -24H9L21 -6H-21L-9 -24H-16L-6 -42H-12Z" fill="#2f8f5b" strokeLinejoin="round" />
      <path d="M-7 -40Q2 -34 9 -37M-11 -22Q2 -15 13 -20M-16 -9Q0 -4 17 -10" fill="none" stroke="#f7e3a1" strokeWidth="1.3" />
      {BOULES.map((b, i) => <circle key={i} className="noel-boule" style={{ animationDelay: `${-i * 0.45}s` }} cx={b.x} cy={b.y} r="2.3" fill={b.c} />)}
      <path d="M0 -70L2 -64.5L8 -64L3.5 -60.5L5 -55L0 -58L-5 -55L-3.5 -60.5L-8 -64L-2 -64.5Z" fill="#f2b632" />
      <rect x="-24" y="-10" width="13" height="10" rx="1.5" fill="#d4322c" /><path d="M-17.5 -10V0M-24 -5.5H-11" stroke="#f7e3a1" strokeWidth="1.6" />
      <rect x="12" y="-8" width="12" height="8" rx="1.5" fill="#FF7A00" /><path d="M18 -8V0" stroke="#fff" strokeWidth="1.6" />
    </g>
  );
}

/** Pile de cadeaux. */
function Cadeaux() {
  return (
    <g>
      <rect x="-30" y="-34" width="36" height="34" rx="3" fill="#d4322c" /><rect x="-32" y="-40" width="40" height="9" rx="2.5" fill="#b92822" />
      <path d="M-12 -40V0" stroke="#f7e3a1" strokeWidth="5" />
      <path d="M-12 -40C-24 -56 -30 -42 -12 -40C6 -42 0 -56 -12 -40Z" fill="#f2b632" />
      <rect x="8" y="-22" width="24" height="22" rx="3" fill="#2f8f5b" /><path d="M20 -22V0M8 -11H32" stroke="#fff" strokeWidth="3.5" />
      <path d="M20 -22C12 -32 8 -23 20 -22C32 -23 28 -32 20 -22Z" fill="#fff" stroke="#cfe8d8" strokeWidth=".8" />
    </g>
  );
}

/** Bonhomme de neige, avec son bonnet et son écharpe. */
function BonhommeNeige() {
  return (
    <g>
      <path d="M-17 -26L-31 -37M-27 -34L-32 -31M17 -26L31 -37M27 -34L32 -31" stroke="#8a5a36" strokeWidth="2" strokeLinecap="round" />
      <circle cy="-17" r="18" fill="#fff" stroke="#c5dbea" strokeWidth="1.2" /><circle cy="-43" r="13" fill="#fff" stroke="#c5dbea" strokeWidth="1.2" />
      <path d="M-11 -34Q0 -27 11 -34L12 -30Q0 -23 -12 -30ZM5 -28L9 -15L14 -17L10 -30Z" fill="#d4322c" />
      <circle cx="-4.5" cy="-46" r="1.6" fill="#2a2118" /><circle cx="4.5" cy="-46" r="1.6" fill="#2a2118" /><path d="M0 -43L10 -40.5L0 -39.5Z" fill="#FF7A00" />
      <circle cy="-19" r="1.6" fill="#2a2118" /><circle cy="-11" r="1.6" fill="#2a2118" />
      <g transform="translate(-1 -54)"><DessinBonnet /></g>
    </g>
  );
}

/** Boules suspendues au haut de la carte. */
function BoulesSuspendues() {
  return (
    <g>
      {[{ x: -22, y: -34, r: 9, c: '#d4322c' }, { x: 0, y: -14, r: 12, c: '#f2b632' }, { x: 23, y: -42, r: 8, c: '#2f8f5b' }].map((b) => (
        <g key={b.x}>
          <path d={`M${b.x} -74V${b.y - b.r - 3}`} stroke="#c79a3a" strokeWidth="1.2" />
          <rect x={b.x - 2.5} y={b.y - b.r - 4} width="5" height="5" rx="1" fill="#c79a3a" />
          <circle cx={b.x} cy={b.y} r={b.r} fill={b.c} /><path d={`M${b.x - b.r * 0.55} ${b.y - 1}Q${b.x - b.r * 0.5} ${b.y - b.r * 0.6} ${b.x - 1} ${b.y - b.r * 0.65}`} fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity=".75" />
        </g>
      ))}
    </g>
  );
}

/** Écran de chargement : guirlande en haut, flocons, et en bas un paysage enneigé (sapins, bonhomme, cadeaux). */
export function DecorChargement() {
  if (!estNoel()) return null;
  return (
    <div className="noel-chargement" aria-hidden="true">
      <NeigeNoel />
      <GuirlandeNoel className="noel-guirlande-chargement" />
      <span className="noel-chargement-voeux">{voeux()} !</span>
      <svg className="noel-paysage" viewBox="0 0 400 130">
        <g transform="translate(52 116) scale(1.05)"><SapinScene /></g>
        <g transform="translate(112 120) scale(1.45)"><SapinScene /></g>
        <g transform="translate(204 121)"><BonhommeNeige /></g>
        <g transform="translate(270 120) scale(0.8)"><Cadeaux /></g>
        <g transform="translate(338 118) scale(1.25)"><SapinScene /></g>
        <path d="M0 130V126Q50 108 110 116T230 115T330 114Q370 114 400 126V130Z" fill="#fff" stroke="#c5dbea" strokeWidth="1" />
      </svg>
    </div>
  );
}

/** Petit sapin qui se balance pendant le chargement d'une page. */
export function SapinAttente() {
  if (!estNoel()) return null;
  return <svg className="noel-sapin-attente" viewBox="-26 -72 52 73" width="40" height="56" aria-hidden="true"><SapinScene /></svg>;
}

const MOTIFS = [SapinScene, Cadeaux, BonhommeNeige, BoulesSuspendues];

/** Décor d'une carte de module : neige sur le bord du haut et un motif différent par carte, dans le coin vide. */
export function DecorCarte({ rang }: { rang: number }) {
  const id = 'noel-' + useId().replace(/:/g, '');
  if (!estNoel()) return null;
  const numero = rang % MOTIFS.length;
  const Motif = MOTIFS[numero];
  return (
    <span className="noel-carte" aria-hidden="true">
      <svg className="noel-carte-neige" width="100%" height="18">
        <defs>
          <pattern id={id} width="130" height="18" patternUnits="userSpaceOnUse">
            <path d="M0 0H130V8C120 8 118 14 108 14S96 7 86 7S74 16 62 16S50 8 40 8S30 12 20 12S8 8 0 8Z" fill="#fff" />
            <path d="M130 8C120 8 118 14 108 14S96 7 86 7S74 16 62 16S50 8 40 8S30 12 20 12S8 8 0 8" fill="none" stroke="#c5dbea" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="18" fill={`url(#${id})`} />
      </svg>
      <svg className={'noel-carte-motif noel-carte-motif-' + numero} viewBox="-36 -74 72 75" width="64" height="67"><Motif /></svg>
    </span>
  );
}
