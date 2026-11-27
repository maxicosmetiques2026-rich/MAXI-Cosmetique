import type { CSSProperties, ReactNode } from 'react';
import { Icone } from './Icone';
import { naviguer, type Onglet } from './navigation';

// Éléments communs aux modules E-Dépenses et Ressources humaines.

export const fcfa = (n: number | string | null | undefined) => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n ?? 0)));
export const dateCourte = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const aujourdhui = () => new Date().toLocaleDateString('en-CA');
export const moisCourant = () => aujourdhui().slice(0, 7);
export const libelleMois = (m: string) => new Date(m + '-15T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
/** Saisie d'un montant : chiffres seulement, espaces ignorés. */
export const lireMontant = (s: string) => Number(s.replace(/[^0-9]/g, '')) || 0;

/** Barre d'onglets du module, en verre, qui défile à l'horizontale sur téléphone. */
export function OngletsModule({ onglets, actif, directrice, titre }: { onglets: Onglet[]; actif: string; directrice: boolean; titre: string }) {
  return (
    <nav className="onglets-module verre" aria-label={titre}>
      {onglets.filter((o) => directrice || !o.directrice).map((o) => (
        <button key={o.chemin} className="onglet-module" aria-current={o.chemin === actif ? 'page' : undefined} onClick={() => naviguer(o.chemin)}>
          <Icone nom={o.icone} taille={17} /> <span>{o.libelle}</span>
        </button>
      ))}
    </nav>
  );
}

export function Kpi({ titre, valeur, unite, alerte, onClick, icone, fort }: {
  titre: string; valeur: ReactNode; unite?: string; alerte?: boolean; onClick?: () => void; icone?: string; fort?: boolean;
}) {
  // Forme « carte de tableau de bord » : pastille ronde d'icône à gauche, libellé puis gros chiffre,
  // et une petite courbe décorative à droite (comme sur la maquette choisie).
  const contenu = <>
    {icone && <span className="kpi-icone"><Icone nom={icone} taille={20} /></span>}
    <span className="kpi-texte">
      <span className="kpi-titre">{titre}</span>
      <span className="kpi-valeur">{valeur}{unite && <small> {unite}</small>}</span>
    </span>
    <svg className="kpi-courbe" viewBox="0 0 60 28" aria-hidden="true">
      <path d="M2 22 C10 22 12 8 20 10 S30 24 38 16 S50 4 58 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  </>;
  const classe = 'kpi kpi-module' + (alerte ? ' kpi-alerte' : '') + (fort ? ' kpi-module-fort' : '');
  return onClick
    ? <button className={classe + ' kpi-bouton'} onClick={onClick}>{contenu}</button>
    : <div className={classe}>{contenu}</div>;
}

const TONS: Record<string, string> = {
  en_attente: 'etat-attente', approuvee: 'etat-info', payee: 'etat-ouvert', refusee: 'etat-refus',
  versee: 'etat-ouvert', remboursee: 'etat-ferme', brouillon: 'etat-attente', paye: 'etat-ouvert',
};
const LIBELLES: Record<string, string> = {
  en_attente: 'En attente', approuvee: 'Approuvée', payee: 'Payée', refusee: 'Refusée',
  versee: 'Versée', remboursee: 'Remboursée', brouillon: 'À payer', paye: 'Payé',
};
export function Statut({ statut }: { statut: string }) {
  return <span className={'etat ' + (TONS[statut] ?? 'etat-ferme')}>{LIBELLES[statut] ?? statut}</span>;
}

/** Bandeau d'un module : sa couleur, son icône, sa mission et quelques chiffres clés. */
export function EnteteModule({ teinte, icone, description, chiffres }: {
  teinte: string; icone: string; description: string; chiffres: { libelle: string; valeur: string; alerte?: boolean }[];
}) {
  return (
    <section className="entete-module" style={{ '--teinte': teinte } as CSSProperties} aria-label="En bref">
      <span className="entete-module-filigrane" aria-hidden="true"><Icone nom={icone} taille={150} /></span>
      <span className="carte-module-icone"><Icone nom={icone} taille={26} /></span>
      <p className="entete-module-texte">{description}</p>
      <div className="entete-module-chiffres">
        {chiffres.map((c) => (
          <span key={c.libelle} className={'entete-module-chiffre' + (c.alerte ? ' entete-module-alerte' : '')}>
            <strong>{c.valeur}</strong><small>{c.libelle}</small>
          </span>
        ))}
      </div>
    </section>
  );
}

// Couleurs des modules, choisies pour leur sens : orange (couleur de la marque) pour le commerce,
// vert émeraude pour l'argent, bleu indigo pour les personnes.
export const TEINTES = { boutiques: '#e8842a', depenses: '#0f9b77', rh: '#4f5bd5', site: '#c2417a' };
