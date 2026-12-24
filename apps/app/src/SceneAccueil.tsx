// Scène de la page de connexion : l'intérieur de la boutique MAXI Cosmétique.
// Une cliente entre par la porte vitrée et vient jusqu'au comptoir ; derrière,
// la vendeuse lui fait signe et lui souhaite la bienvenue ; une autre cliente
// choisit un produit dans le rayon. Dessinée ici, sans image distante.

import { DessinBonnet, estNoel, SapinScene, voeux } from './Noel';

/** Une cliente stylisée, pieds à l'origine. */
function Cliente({ robe, peau = '#5a3b22', cheveux = '#2a1a10', sac, marche }: { robe: string; peau?: string; cheveux?: string; sac?: string; marche?: boolean }) {
  return (
    <g>
      <g className={marche ? 'acc-jambe' : undefined}><path d="M-2.5 -18 L-3.5 0" stroke="#2a2118" strokeWidth="3.2" strokeLinecap="round" /></g>
      <g className={marche ? 'acc-jambe acc-jambe-b' : undefined}><path d="M2.5 -18 L3.5 0" stroke="#2a2118" strokeWidth="3.2" strokeLinecap="round" /></g>
      <path d="M-9 -16 Q-8 -36 0 -38 Q8 -36 9 -16 Z" fill={robe} />
      <circle cx="0" cy="-43.5" r="5.8" fill={peau} />
      <path d="M-6 -44 q6 -10 12 0 q0 -7 -6 -7.5 q-6 .5 -6 7.5z" fill={cheveux} />
      {sac && <g><path d="M7 -24 q3.5 -6 7 0" fill="none" stroke={sac} strokeWidth="1.5" /><rect x="6" y="-24" width="9" height="10" rx="1.8" fill={sac} /></g>}
    </g>
  );
}

/** `ferme` : boutique fermée (toutes les caisses clôturées) : lumières éteintes,
 *  plus de clients ni de vendeuse, pancarte FERMÉ sur la porte ; rien ne bouge. */
export function SceneAccueil({ ferme = false }: { ferme?: boolean }) {
  const noel = estNoel();
  return (
    <svg viewBox="0 0 560 170" width="560" height="170" role="presentation" className={ferme ? 'acc-fermee' : undefined}>
      <defs>
        <linearGradient id="acc-mur" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff8ee" /><stop offset="1" stopColor="#fbe7d4" /></linearGradient>
        <linearGradient id="acc-or" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f8c58f" /><stop offset="1" stopColor="#FF7A00" /></linearGradient>
        <linearGradient id="acc-vitre" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffffff" stopOpacity=".9" /><stop offset="1" stopColor="#f6e3d2" stopOpacity=".6" /></linearGradient>
        <radialGradient id="acc-lumiere" cx=".5" cy="0" r=".9"><stop offset="0" stopColor="#ffe9c4" stopOpacity=".9" /><stop offset="1" stopColor="#ffe9c4" stopOpacity="0" /></radialGradient>
        <clipPath id="acc-cadre"><rect width="560" height="170" rx="22" /></clipPath>
      </defs>
      <g clipPath="url(#acc-cadre)">
        {/* Mur, sol carrelé */}
        <rect width="560" height="170" fill="url(#acc-mur)" />
        <rect y="150" width="560" height="20" fill="#f3d9c2" />
        {Array.from({ length: 15 }, (_, i) => <path key={i} d={`M${i * 40} 150 l-14 20`} stroke="#ecc8a8" strokeWidth="1" />)}
        <path d="M0 150h560" stroke="#e6bb95" strokeWidth="1.5" />

        {/* Suspensions lumineuses */}
        {[160, 270, 440].map((x, i) => (
          <g key={x}>
            <path d={`M${x} 0v16`} stroke="#d9a77c" strokeWidth="1.2" />
            {!ferme && <ellipse className="acc-halo" style={{ animationDelay: `${-i * 1.1}s` }} cx={x} cy="40" rx="34" ry="26" fill="url(#acc-lumiere)" />}
            <path d={`M${x - 9} 24 q9 -10 18 0z`} fill={ferme ? '#8a5a3a' : '#FF7A00'} />
            <circle cx={x} cy="25" r="2.6" fill={ferme ? '#6b5a4c' : '#fff3d6'} />
          </g>
        ))}

        {/* Porte vitrée d'entrée et son tapis */}
        <rect x="14" y="44" width="62" height="106" rx="6" fill="url(#acc-vitre)" stroke="#e8c1a0" strokeWidth="1.5" />
        <path d="M45 44v106" stroke="#e8c1a0" strokeWidth="1.2" />
        <path className="acc-reflet" d="M22 60l18 -12M24 76l18 -12" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".8" />
        <text x="45" y="38" textAnchor="middle" fontSize="7" fontWeight="700" fill="#FF7A00" letterSpacing="1.2" fontFamily="inherit">ENTRÉE</text>
        <rect x="16" y="151" width="58" height="6" rx="3" fill="#FF7A00" opacity=".85" />

        {/* Rayons de produits */}
        {[104, 204].map((x0) => (
          <g key={x0}>
            <rect x={x0} y="56" width="90" height="94" rx="6" fill="#fffaf3" stroke="#ecc8a8" />
            {[84, 112, 140].map((y) => <path key={y} d={`M${x0 + 4} ${y}h82`} stroke="#e2b48b" strokeWidth="2" />)}
            <rect x={x0 + 8} y="68" width="9" height="16" rx="2.5" fill="#e8a7b5" /><rect x={x0 + 10} y="64" width="5" height="5" rx="1" fill="#FF7A00" />
            <rect x={x0 + 22} y="72" width="13" height="12" rx="6" fill="#f8c58f" />
            <rect x={x0 + 40} y="66" width="8" height="18" rx="2.5" fill="#b0566f" />
            <circle cx={x0 + 58} cy="77" r="6.5" fill="#fff" stroke="#ecc8a8" /><circle cx={x0 + 58} cy="77" r="2.8" fill="#e8a7b5" />
            <rect x={x0 + 70} y="70" width="12" height="14" rx="3" fill="#c98aa0" />
            <rect x={x0 + 8} y="98" width="6" height="14" rx="1" fill="#1f1a12" /><path d={`M${x0 + 8.5} 98l2.5-6 2.5 6z`} fill="#b0566f" />
            <rect x={x0 + 20} y="100" width="16" height="12" rx="3" fill="#fbe3cf" stroke="#ecc8a8" />
            <rect x={x0 + 42} y="96" width="10" height="16" rx="5" fill="#FFB066" />
            <rect x={x0 + 58} y="99" width="22" height="13" rx="3" fill="#fff" stroke="#ecc8a8" />
            <rect x={x0 + 10} y="124" width="20" height="16" rx="3" fill="#f8c58f" />
            <rect x={x0 + 36} y="126" width="12" height="14" rx="2.5" fill="#7a3b69" />
            <rect x={x0 + 54} y="122" width="9" height="18" rx="2.5" fill="#e8a7b5" />
            <rect x={x0 + 68} y="128" width="14" height="12" rx="6" fill="#c98aa0" />
          </g>
        ))}
        {/* Plante ; à Noël, le sapin prend sa place */}
        {noel ? <g transform="translate(328 151)"><SapinScene /></g> : <>
        <path d="M318 150h18l-3 -16h-12z" fill="#FF7A00" />
        <path d="M327 134c-8 -14 -14 -18 -20 -20M327 134c2 -16 6 -22 12 -26M327 134c-2 -12 -2 -20 2 -28" stroke="#6f9a5a" strokeWidth="3" fill="none" strokeLinecap="round" />
        </>}

        {/* La cliente qui choisit un produit au rayon */}
        {!ferme && <g transform="translate(250 150)">
          <Cliente robe="#3f6b8f" peau="#4a3220" />
          <g className="acc-bras-rayon"><path d="M-5 -32 L-14 -50" stroke="#3f6b8f" strokeWidth="3.4" strokeLinecap="round" /><circle cx="-14.5" cy="-51" r="2.3" fill="#4a3220" /></g>
        </g>}

        {/* La vendeuse, derrière le comptoir (partie quand la boutique est fermée) */}
        {!ferme && <g transform="translate(468 112)">
          <path d="M-14 0 Q-13 -30 0 -32 Q13 -30 14 0 Z" fill="#FF7A00" />
          <path d="M-7 0 Q-7 -22 0 -24 Q7 -22 7 0 Z" fill="#fff4e8" />
          <circle cx="0" cy="-40" r="8" fill="#5a3b22" />
          <path d="M-8.5 -41 q8.5 -13 17 0 q-.5 -9 -8.5 -9.5 q-8 .5 -8.5 9.5z" fill="#2a1a10" />
          <circle cx="7.5" cy="-48" r="3.4" fill="#2a1a10" />
          <circle cx="-3" cy="-41" r=".9" fill="#fff" /><circle cx="3" cy="-41" r=".9" fill="#fff" />
          <path d="M-3.2 -36.5 q3.2 2.6 6.4 0" stroke="#fff" strokeWidth="1" fill="none" strokeLinecap="round" />
          {noel && <g transform="translate(-0.5 -46) scale(0.72)"><DessinBonnet /></g>}
          <g className="acc-bras-salut"><path d="M-11 -22 L-22 -38" stroke="#FF7A00" strokeWidth="4" strokeLinecap="round" /><circle cx="-22.8" cy="-39.5" r="3" fill="#5a3b22" /></g>
        </g>}

        {/* Comptoir MAXI, caisse et bouquet */}
        <rect x="392" y="110" width="160" height="8" rx="4" fill="#e8a066" />
        <rect x="398" y="118" width="148" height="32" rx="4" fill="url(#acc-or)" />
        <text x="472" y="139" textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff" letterSpacing="2" fontFamily="inherit">MAXI</text>
        <rect x="508" y="96" width="26" height="14" rx="3" fill="#2f2a24" /><rect x="512" y="90" width="18" height="7" rx="2" fill="#45403a" /><rect x="514" y="99" width="14" height="5" rx="1" fill="#8fd1a7" />
        <path d="M410 110v-8" stroke="#6f9a5a" strokeWidth="2" /><circle cx="406" cy="100" r="3.6" fill="#e8a7b5" /><circle cx="413" cy="98" r="3.6" fill="#FFB066" /><circle cx="410" cy="94" r="3.4" fill="#b0566f" />

        {/* Fermée : la pénombre tombe, une pancarte FERMÉ pend à la porte. */}
        {ferme && <>
          <rect width="560" height="170" fill="#2a1d12" opacity=".32" />
          <g transform="translate(45 74)">
            <path d="M-12 -8 L0 -18 L12 -8" fill="none" stroke="#8a5a3a" strokeWidth="1.2" />
            <circle cx="0" cy="-18" r="1.6" fill="#8a5a3a" />
            <rect x="-22" y="-8" width="44" height="16" rx="3" fill="#fff4e8" stroke="#b42318" strokeWidth="1.5" />
            <text x="0" y="3.5" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#b42318" letterSpacing="1" fontFamily="inherit">FERMÉ</text>
          </g>
        </>}

        {/* La cliente qui entre et vient jusqu'au comptoir */}
        {!ferme && <>
        <g className="acc-marcheuse"><Cliente robe="#7a3b69" sac="#FF7A00" marche /></g>
        <g className="acc-arretee" transform="translate(372 150)"><Cliente robe="#7a3b69" sac="#FF7A00" /></g>
        {/* … puis elle repart vers la porte, un sac MAXI en plus, et ressort */}
        <g className="acc-sortante"><Cliente robe="#7a3b69" sac="#b0566f" marche /></g>

        {/* La vendeuse souhaite la bienvenue */}
        <g className="acc-bulle">
          <path d="M318 20h116a9 9 0 0 1 9 9v10a9 9 0 0 1-9 9h-12l-6 7-3-7h-95a9 9 0 0 1-9-9v-10a9 9 0 0 1 9-9z" fill="#fff" stroke="#FFB066" strokeWidth="1.3" />
          <text x="376" y="37.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#FF7A00" fontFamily="inherit">{noel ? `${voeux()} !` : 'Bienvenue chez MAXI !'}</text>
        </g>
        <g className="acc-coeurs" fill="#e86a8a">
          <path d="M392 70c-2 -3 -6 -1 -4 2l4 4 4 -4c2 -3 -2 -5 -4 -2z" />
          <path className="acc-coeur-2" d="M404 78c-1.6 -2.4 -4.8 -.8 -3.2 1.6l3.2 3.2 3.2 -3.2c1.6 -2.4 -1.6 -4 -3.2 -1.6z" />
        </g>
        </>}
      </g>
    </svg>
  );
}
