import { useEffect, useRef, useState } from 'react';
import { Fenetre } from './Fenetre';

// Confirmations et saisies courtes dans l'application, à la place des boîtes du
// navigateur (confirm, prompt) : Chrome peut bloquer celles-ci en silence après
// plusieurs ouvertures (« Empêcher cette page d'ouvrir d'autres boîtes de dialogue »).
//
//   if (!(await confirmer('Vider le panier ?'))) return;
//   const ref = await demanderTexte('Référence de la transaction');   // null si annulé

type Options = { titre?: string; bouton?: string; danger?: boolean };
type Demande =
  | (Options & { genre: 'confirmer'; message: string; repondre: (ok: boolean) => void })
  | (Options & { genre: 'texte'; message: string; valeur: string; repondre: (texte: string | null) => void });

let afficher: ((d: Demande | null) => void) | null = null;

export function confirmer(message: string, options: Options = {}): Promise<boolean> {
  // Hôte absent (ne devrait pas arriver) : la boîte du navigateur en secours.
  if (!afficher) return Promise.resolve(window.confirm(message));
  return new Promise((repondre) => afficher!({ genre: 'confirmer', message, repondre, ...options }));
}

export function demanderTexte(message: string, valeur = '', options: Options = {}): Promise<string | null> {
  if (!afficher) return Promise.resolve(window.prompt(message, valeur));
  return new Promise((repondre) => afficher!({ genre: 'texte', message, valeur, repondre, ...options }));
}

/** À placer une fois à la racine de l'application. */
export function HoteConfirmation() {
  const [demande, setDemande] = useState<Demande | null>(null);
  const [texte, setTexte] = useState('');
  const champ = useRef<HTMLInputElement>(null);
  useEffect(() => {
    afficher = (d) => { setDemande(d); if (d?.genre === 'texte') setTexte(d.valeur); };
    return () => { afficher = null; };
  }, []);
  if (!demande) return null;
  const finir = (ok: boolean) => {
    if (demande.genre === 'confirmer') demande.repondre(ok);
    else demande.repondre(ok ? texte.trim() : null);
    setDemande(null);
  };
  const danger = demande.danger ?? (demande.genre === 'confirmer');
  return (
    <Fenetre titre={demande.titre ?? (demande.genre === 'texte' ? 'Saisie' : 'Confirmation')} icone={danger ? 'alerte' : 'crayon'} fermer={() => finir(false)}
      pied={<>
        <button type="button" className="bouton" onClick={() => finir(false)}>Annuler</button>
        <button type="button" className={'bouton ' + (danger ? 'bouton-danger' : 'bouton-principal')} autoFocus={demande.genre === 'confirmer'} onClick={() => finir(true)}>
          {demande.bouton ?? (demande.genre === 'texte' ? 'Valider' : 'Oui, continuer')}
        </button>
      </>}>
      {demande.genre === 'confirmer'
        ? <p className="confirmation-message">{demande.message}</p>
        : (
          <form onSubmit={(e) => { e.preventDefault(); finir(true); }}>
            <label className="champ"><span>{demande.message}</span>
              <input ref={champ} value={texte} onChange={(e) => setTexte(e.target.value)} autoFocus maxLength={200} />
            </label>
          </form>
        )}
    </Fenetre>
  );
}
