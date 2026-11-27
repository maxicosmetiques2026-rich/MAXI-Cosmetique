import type { ReactNode } from 'react';
import { Icone } from '../Icone';
import { Lien, useTitre } from '../routeur';
import { Illustration } from '../Visuel';

export function Erreur({ message, reessayer }: { message: string; reessayer?: () => void }) {
  return (
    <div className="message-erreur verre" role="alert">
      <Icone nom="alerte" taille={22} />
      <div><strong>Impossible d’afficher cette page</strong><p className="discret">{message}</p></div>
      {reessayer && <button type="button" className="bouton bouton-clair petit" onClick={reessayer}><Icone nom="actualiser" taille={16} /> Réessayer</button>}
    </div>
  );
}

export function Vide({ titre, texte, action }: { titre: string; texte?: string; action?: ReactNode }) {
  return (
    <div className="vide verre">
      <Illustration texte="crème" />
      <h2>{titre}</h2>
      {texte && <p className="discret">{texte}</p>}
      {action}
    </div>
  );
}

export function FilAriane({ etapes }: { etapes: { libelle: string; vers?: string }[] }) {
  return (
    <nav className="fil-ariane" aria-label="Fil d’Ariane">
      <Lien vers="/">Accueil</Lien>
      {etapes.map((e, i) => <span key={i}><span aria-hidden="true">›</span>{e.vers ? <Lien vers={e.vers}>{e.libelle}</Lien> : <span aria-current="page">{e.libelle}</span>}</span>)}
    </nav>
  );
}

export function Introuvable() {
  useTitre('Page introuvable');
  return (
    <Vide titre="Cette page n’existe pas" texte="Le lien est peut-être ancien, ou le produit n’est plus en ligne."
      action={<Lien vers="/boutique" className="bouton bouton-or">Voir la boutique</Lien>} />
  );
}

export function BientotDisponible({ titre }: { titre: string }) {
  useTitre(titre);
  return <Vide titre={titre} texte="Cette rubrique arrive très bientôt sur le site." action={<Lien vers="/" className="bouton bouton-clair">Retour à l’accueil</Lien>} />;
}
