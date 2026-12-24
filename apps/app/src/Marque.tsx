import type { CSSProperties } from 'react';
import { BonnetLogo, DecorChargement } from './Noel';
// Logos du groupe : uniquement les versions à plat (sans effet 3D), dans les deux thèmes.

export type Enseigne = 'maxi' | 'bazar';

const SOURCES: Record<Enseigne, { plat: string; nom: string; ratio: number }> = {
  maxi: { plat: '/marque/maxi-plat.png', nom: 'MAXI Cosmétique', ratio: 720 / 259 },
  bazar: { plat: '/marque/bazar-plat.png', nom: 'Bazar Lemerite', ratio: 420 / 447 },
};

/** Reconnaît l'enseigne à son nom (« MAXI Cosmétique », « Bazar Lemerite »…). */
export function enseigneDe(nom: string): Enseigne | null {
  const n = nom.toLowerCase();
  if (n.includes('maxi')) return 'maxi';
  if (n.includes('bazar')) return 'bazar';
  return null;
}

export function Logo({ enseigne = 'maxi', halo = false, decoratif = false, className = '' }: {
  enseigne?: Enseigne; halo?: boolean; decoratif?: boolean; className?: string;
}) {
  const s = SOURCES[enseigne];
  const alt = decoratif ? '' : s.nom;
  const largeur = 300, hauteur = Math.round(largeur / s.ratio);
  return (
    <span className={`logo-ecrin ${className}`}>
      {halo && <span className="halo-lueur" aria-hidden="true" />}
      <img src={s.plat} alt={alt} width={largeur} height={hauteur} decoding="async" />
      {halo && (
        <>
          {/* Éclat de lumière découpé à la forme exacte des lettres. */}
          <span className="logo-eclat" aria-hidden="true" style={{ '--masque': `url(${s.plat})` } as CSSProperties} />
          <span className="etincelles" aria-hidden="true"><i /><i /><i /><i /></span>
        </>
      )}
    </span>
  );
}

/** Salutation qui suit l'heure de la journée. */
export function salutation(d = new Date()) {
  const h = d.getHours();
  if (h < 5) return { mot: 'Bonsoir', message: 'Il se fait tard : pensez à clôturer la caisse.' };
  if (h < 12) return { mot: 'Bonjour', message: 'Belle matinée de vente à toute l’équipe.' };
  if (h < 14) return { mot: 'Bon appétit', message: 'Pause de midi : le comptoir reste ouvert ?' };
  if (h < 18) return { mot: 'Bon après-midi', message: 'L’après-midi est souvent le meilleur moment.' };
  if (h < 22) return { mot: 'Bonsoir', message: 'Fin de journée : vérifiez la clôture de caisse.' };
  return { mot: 'Bonsoir', message: 'La journée se termine. Merci pour votre travail.' };
}

export const dateDuJour = (d = new Date()) =>
  d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Écran de chargement : le logo MAXI, et le mot « Cosmétique » qui s'écrit puis s'efface. */
export function EcranChargement() {
  return (
    <div className="ecran-attente" aria-busy="true" aria-label="Chargement de MAXI Cosmétique">
      <DecorChargement />
      <span className="chargement-cadre">
        <img className="chargement-logo" src="/marque/maxi-plat.png" alt="" width={220} height={79} />
        <BonnetLogo />
      </span>
      <span className="chargement-mot" aria-hidden="true">Cosmétique</span>
    </div>
  );
}

/** Logo MAXI2 (sans fond) posé dans un petit cercle blanc, entouré d'un anneau doré qui tourne. */
export function LogoRond({ taille = 44, className = '' }: { taille?: number; className?: string }) {
  return (
    <span className={'logo-rond ' + className} style={{ '--taille': taille + 'px' } as CSSProperties} aria-hidden="true">
      <span className="logo-rond-anneau" />
      <span className="logo-rond-disque">
        <picture><source srcSet="/marque/maxi-logo.webp" type="image/webp" /><img src="/marque/maxi-logo.png" alt="" width={taille} height={taille} decoding="async" /></picture>
      </span>
      <BonnetLogo />
    </span>
  );
}
