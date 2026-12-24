import { useEffect, useState } from 'react';
import { salutation } from './Marque';
import { estNoel, SapinScene, voeux } from './Noel';
import { SceneAccueil } from './SceneAccueil';
import { supabase } from './supabase';

// Bandeau de bienvenue de l'accueil : une main qui salue, le prénom, un mot du moment,
// et la boutique MAXI Cosmétiques où des clients entrent et sortent (scène dessinée ici,
// aucune image distante, conforme à la politique de sécurité).
export function BandeauBienvenue({ nom }: { nom: string }) {
  const [maintenant, setMaintenant] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setMaintenant(new Date()), 60_000); return () => clearInterval(t); }, []);
  const s = salutation(maintenant);
  const prenom = nom.trim().split(/\s+/)[0] || nom;
  // Ouverte tant qu'au moins une caisse est ouverte ; fermée après la dernière clôture.
  const [caisses, setCaisses] = useState<number | null>(null);
  useEffect(() => {
    void supabase.from('sessions_caisse').select('id', { count: 'exact', head: true }).eq('statut', 'ouverte')
      .then(({ count, error }) => { if (!error) setCaisses(count ?? 0); });
  }, [maintenant]);
  const ouvert = caisses === null || caisses > 0;
  return (
    <section className={'bienvenue' + (ouvert ? '' : ' bienvenue-fermee')} aria-label="Bienvenue">
      <div className="bienvenue-texte">
        <span className="bienvenue-main" aria-hidden="true"><MainQuiSalue /></span>
        <div className="pile-serree" style={{ gap: 4, minWidth: 0 }}>
          <span className="bienvenue-sur-titre">{estNoel(maintenant) ? voeux(maintenant) : 'Bienvenue'} chez MAXI Cosmétiques</span>
          <h1 className="bienvenue-titre">{s.mot}, <em>{prenom}</em></h1>
          <p className="bienvenue-message">{s.message}</p>
        </div>
      </div>
      <div className="bienvenue-scene" aria-hidden="true"><SceneAccueil ferme={!ouvert} /></div>
      <span className="sr" role="status">{ouvert ? `${caisses ?? ''} caisse(s) ouverte(s)` : 'Toutes les caisses sont clôturées : boutiques fermées'}</span>
    </section>
  );
}

/** Main qui salue : elle s'agite à l'arrivée, puis de temps en temps. */
function MainQuiSalue() {
  return (
    <svg viewBox="0 0 48 48" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <g className="main-agite">
        <path d="M17 26V11.5a2.5 2.5 0 0 1 5 0V23M22 22V8.5a2.5 2.5 0 0 1 5 0V22M27 22V10.5a2.5 2.5 0 0 1 5 0V24M32 24v-8.5a2.5 2.5 0 0 1 5 0V29a13 13 0 0 1-13 13h-1.5a12 12 0 0 1-9.3-4.4L7.4 30.2a2.6 2.6 0 0 1 3.9-3.4L17 31" />
      </g>
      <path className="main-onde" d="M6 13c1.5-3 3.5-5 6-6.5M3.5 18.5C5 13 8 9 12.5 6.5" />
      <path className="main-onde main-onde-2" d="M42 34c-1.5 3-3.5 5-6 6.5M44.5 28.5C43 34 40 38 35.5 40.5" />
    </svg>
  );
}

/** Un client stylisé (pieds à l'origine), avec ou sans sac de courses. */
function Client({ corps, tete = '#3a2b1c', sac }: { corps: string; tete?: string; sac?: string }) {
  return (
    <g>
      <g className="client-jambe client-jambe-a"><path d="M-2 -16 L-3 0" stroke="#2a2118" strokeWidth="3" strokeLinecap="round" /></g>
      <g className="client-jambe client-jambe-b"><path d="M2 -16 L3 0" stroke="#2a2118" strokeWidth="3" strokeLinecap="round" /></g>
      <path d="M-7 -16 Q-7 -33 0 -34 Q7 -33 7 -16 Z" fill={corps} />
      <circle cx="0" cy="-39" r="5.2" fill={tete} />
      {sac && <g><path d="M6 -22 q3 -5 6 0" fill="none" stroke={sac} strokeWidth="1.4" /><rect x="5" y="-22" width="8" height="9" rx="1.5" fill={sac} /></g>}
    </g>
  );
}

/** Façade de la boutique MAXI Cosmétiques et ses clients qui entrent et sortent. */
export function SceneBoutique({ ouvert = true }: { ouvert?: boolean }) {
  return (
    <svg viewBox="0 0 380 150" width="380" height="150" role="presentation">
      <defs>
        <linearGradient id="sc-mur" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fffaf0" /><stop offset="1" stopColor="#f8ece2" /></linearGradient>
        <linearGradient id="sc-or" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f8c58f" /><stop offset="1" stopColor="#FF7A00" /></linearGradient>
        <linearGradient id="sc-vitre" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffffff" stopOpacity=".95" /><stop offset="1" stopColor="#fbeee4" stopOpacity=".75" /></linearGradient>
        <linearGradient id="sc-interieur" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff0e2" /><stop offset="1" stopColor="#f8d2b0" /></linearGradient>
        <clipPath id="sc-cadre"><rect x="0" y="0" width="380" height="150" /></clipPath>
      </defs>
      <g clipPath="url(#sc-cadre)">
        {/* Trottoir */}
        <rect x="0" y="136" width="380" height="14" fill="#f3dcc8" opacity=".55" />
        <path d="M0 136h380" stroke="#ecc3a0" strokeWidth="1.5" />

        {/* Bâtiment */}
        <rect x="120" y="26" width="244" height="110" rx="8" fill="url(#sc-mur)" stroke="#f1d3b8" />
        {/* Enseigne lumineuse */}
        <rect x="140" y="6" width="204" height="30" rx="15" fill="url(#sc-or)" />
        <rect className="sc-enseigne-lueur" x="140" y="6" width="204" height="30" rx="15" fill="none" stroke="#ffe1c2" strokeWidth="2" />
        <text x="242" y="26.5" textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff" letterSpacing="1" fontFamily="inherit">MAXI <tspan fontStyle="italic" fontWeight="600">Cosmétiques</tspan></text>
        {/* Auvent rayé */}
        {Array.from({ length: 8 }, (_, i) => (
          <path key={i} d={`M${120 + i * 30.5} 38h30.5v12a15.25 15.25 0 0 1-30.5 0z`} fill={i % 2 ? '#fff' : '#FFB066'} stroke="#f1d3b8" strokeWidth=".8" />
        ))}

        {/* Vitrine */}
        <rect x="132" y="70" width="128" height="62" rx="6" fill="url(#sc-vitre)" stroke="#ecc3a0" />
        <path d="M136 96h120M136 120h120" stroke="#ecc3a0" strokeWidth="1.6" />
        <g>
          <rect x="142" y="80" width="9" height="16" rx="2.5" fill="#e8a7b5" /><rect x="144" y="76" width="5" height="5" rx="1" fill="#FF7A00" />
          <rect x="156" y="83" width="12" height="13" rx="6" fill="#f8c58f" />
          <rect x="173" y="78" width="8" height="18" rx="2.5" fill="#c98aa0" /><rect x="174.5" y="74" width="5" height="5" rx="1" fill="#FF7A00" />
          <circle cx="193" cy="89" r="7" fill="#fff" stroke="#ecc3a0" /><circle cx="193" cy="89" r="3" fill="#e8a7b5" />
          <rect x="206" y="81" width="10" height="15" rx="2.5" fill="#b0566f" />
          <rect x="222" y="85" width="18" height="11" rx="3" fill="#fbe3cf" stroke="#ecc3a0" />
          <rect x="146" y="108" width="6" height="12" rx="1" fill="#1f1a12" /><path d="M146.5 108l2.5-6 2.5 6z" fill="#b0566f" />
          <rect x="158" y="108" width="6" height="12" rx="1" fill="#1f1a12" /><path d="M158.5 108l2.5-7 2.5 7z" fill="#7a3b69" />
          <rect x="172" y="111" width="16" height="9" rx="2.5" fill="#f8c58f" />
          <rect x="196" y="106" width="10" height="14" rx="5" fill="#e8a7b5" />
          <rect x="214" y="109" width="18" height="11" rx="2.5" fill="#fff" stroke="#ecc3a0" />
          <rect x="238" y="104" width="11" height="16" rx="2.5" fill="#c98aa0" />
        </g>
        <path d="M140 74l22 22M147 72l22 22" stroke="#fff" strokeWidth="2.5" opacity=".6" />

        {/* Porte ouverte : l'intérieur éclairé, où les clients entrent */}
        <rect x="276" y="64" width="72" height="72" rx="6" fill="#fff" stroke="#ecc3a0" />
        <rect x="282" y="70" width="60" height="66" rx="4" fill="url(#sc-interieur)" />
        <path className="sc-porte" d="M282 70h22v66h-22z" fill="url(#sc-vitre)" stroke="#f1d3b8" />
        {!ouvert && <path d="M282 70h60v66h-60z" fill="#efe4da" stroke="#e2c8b0" />}
        {!ouvert && <path d="M312 70v66M282 103h60" stroke="#e2c8b0" strokeWidth="1.2" />}
        {/* Sur la porte : « Bienvenue », puis une petite plaque accrochée, OUVERT ou FERMÉ */}
        <text x="323" y="82" textAnchor="middle" fontSize="6.6" fontWeight="700" fontStyle="italic" fill="#FF7A00" fontFamily="inherit">Bienvenue</text>
        <g className="sc-plaque">
          <path d="M316 94l7 -6 7 6" fill="none" stroke="#8a5a36" strokeWidth=".8" />
          <circle cx="323" cy="87.6" r="1.2" fill="#8a5a36" />
          <rect x="311.5" y="93.5" width="23" height="8.5" rx="2" fill={ouvert ? '#fff' : '#a3261b'} stroke={ouvert ? '#FF7A00' : '#7a1a12'} strokeWidth=".8" />
          <text x="323" y="99.6" textAnchor="middle" fontSize="4.6" fontWeight="800" letterSpacing=".3" fill={ouvert ? '#FF7A00' : '#fff'} fontFamily="inherit">{ouvert ? 'OUVERT' : 'FERMÉ'}</text>
        </g>

        {/* Noël : un sapin sur le trottoir, de la neige sur l'enseigne et l'auvent */}
        {estNoel() && <>
          <g transform="translate(88 138)"><SapinScene /></g>
          <path transform="translate(36 1) scale(0.85 0.6)" d="M150 9q6 -7 14 -4q10 -6 20 -1q12 -5 24 0q12 -5 26 0q14 -5 26 0q12 -5 24 0q12 -4 20 1q10 -2 14 5q-8 4 -16 1q-10 5 -22 1q-12 5 -26 1q-14 5 -28 0q-14 5 -28 0q-12 4 -24 0q-14 4 -24 -4z" fill="#fff" stroke="#e6eef4" strokeWidth=".6" />
        </>}

        {ouvert && <>
        {/* Clients qui entrent */}
        <g className="client client-entre client-1"><Client corps="#7a3b69" /></g>
        <g className="client client-entre client-2"><Client corps="#FFB066" tete="#5a3b22" /></g>
        {/* Clients qui sortent, un sac MAXI à la main */}
        <g className="client client-sort client-3"><Client corps="#b0566f" sac="#FF7A00" /></g>
        <g className="client client-sort client-4"><Client corps="#3f6b8f" tete="#4a3220" sac="#7a3b69" /></g>
        </>}

        {/* Étincelles */}
        <g className="bv-etincelles" fill="#FFB066">
          <path d="M356 14l2.2 5 5 2.2-5 2.2-2.2 5-2.2-5-5-2.2 5-2.2z" />
          <path d="M110 40l1.8 4 4 1.8-4 1.8-1.8 4-1.8-4-4-1.8 4-1.8z" />
          <path d="M268 4l1.5 3.4 3.4 1.5-3.4 1.5-1.5 3.4-1.5-3.4-3.4-1.5 3.4-1.5z" />
        </g>
      </g>
    </svg>
  );
}
