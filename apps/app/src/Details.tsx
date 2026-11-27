import type { ReactNode } from 'react';
import { Fenetre } from './Fenetre';
import { Icone } from './Icone';

// Fenêtre de détails : une page centrée, en verre, dont le contenu est rangé en bento
// (tuiles de tailles variées). Sert aux boutiques, aux enseignes et à tout ce qu'on ouvre en détail.
export interface Tuile { libelle: string; valeur: ReactNode; icone?: string; large?: boolean; forte?: boolean; alerte?: boolean; onClick?: () => void }

export function FenetreDetails({ titre, sousTitre, icone, visuel, tuiles, fermer, actions }: {
  titre: string; sousTitre?: string; icone?: string; visuel?: ReactNode; tuiles: Tuile[]; fermer: () => void; actions?: ReactNode;
}) {
  return (
    <Fenetre titre={titre} sousTitre={sousTitre} icone={icone} fermer={fermer} large pied={actions}>
      <div className="details-bento">
        {visuel && <div className="details-tuile details-visuel">{visuel}</div>}
        {tuiles.map((t) => {
          const contenu = <>
            <span className="details-tete">
              {t.icone && <span className="details-icone"><Icone nom={t.icone} taille={18} /></span>}
              <span className="details-libelle">{t.libelle}</span>
            </span>
            <span className="details-valeur">{t.valeur}</span>
          </>;
          const classe = 'details-tuile' + (t.large ? ' details-large' : '') + (t.forte ? ' details-forte' : '') + (t.alerte ? ' details-alerte' : '');
          return t.onClick
            ? <button key={t.libelle} className={classe + ' details-cliquable'} onClick={t.onClick}>{contenu}</button>
            : <div key={t.libelle} className={classe}>{contenu}</div>;
        })}
      </div>
    </Fenetre>
  );
}
