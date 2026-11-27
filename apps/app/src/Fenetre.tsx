import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icone } from './Icone';

// Fenêtre : chaque action (nouvelle vente, entrée de stock, nouveau produit…) s'ouvre
// dans une grande fenêtre de verre au milieu de l'écran, avec son titre, un corps
// qui défile et ses boutons en bas. Échap ou la croix la ferment.
export function Fenetre({ titre, sousTitre, icone, fermer, children, pied, large }: {
  titre: string; sousTitre?: string; icone?: string; fermer: () => void; children: ReactNode; pied?: ReactNode; large?: boolean;
}) {
  useEffect(() => {
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape') fermer(); };
    addEventListener('keydown', echap);
    const avant = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { removeEventListener('keydown', echap); document.body.style.overflow = avant; };
  }, [fermer]);
  // Rendue à la racine de la page : un parent en verre (backdrop-filter) ne la coince plus sous l'en-tête.
  return createPortal(
    <div className="fenetre-voile" onClick={fermer}>
      <div className={'fenetre' + (large ? ' fenetre-large' : '')} role="dialog" aria-modal="true" aria-label={titre} onClick={(e) => e.stopPropagation()}>
        <div className="fenetre-tete">
          {icone && <span className="fenetre-icone"><Icone nom={icone} taille={22} /></span>}
          <div className="pile-serree" style={{ gap: 0, minWidth: 0 }}>
            <strong className="fenetre-titre">{titre}</strong>
            {sousTitre && <span className="discret petit">{sousTitre}</span>}
          </div>
          <button type="button" className="bouton-icone fenetre-fermer" onClick={fermer} aria-label="Fermer" title="Fermer"><Icone nom="fermer" taille={20} /></button>
        </div>
        <div className="fenetre-corps">{children}</div>
        {pied && <div className="fenetre-pied">{pied}</div>}
      </div>
    </div>,
    document.body,
  );
}
