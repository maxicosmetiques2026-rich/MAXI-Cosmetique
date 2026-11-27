import { useEffect, useState } from 'react';
import { surPhotos, urlPhoto } from './api';
import { PRODUITS } from './FondBeaute';

// Photo du produit, ou à défaut une illustration dessinée (jamais d'image cassée).
const PAR_MOT: [RegExp, keyof typeof PRODUITS][] = [
  [/parfum|eau de|cologne|musc|brume/i, 'parfum'], [/rouge|l[eè]vre|gloss/i, 'rouge'], [/vernis|ongle/i, 'vernis'],
  [/mascara|cil/i, 'mascara'], [/poudre|fard|blush|teint|fond/i, 'poudrier'], [/pinceau|brosse|accessoire|[eé]ponge/i, 'pinceau'],
  [/s[eé]rum|huile|elixir/i, 'serum'], [/lait|lotion|gel|savon|douche|shampo|hygi[eè]ne|cheveu/i, 'pompe'],
  [/tube|dentifrice|baume/i, 'tube'], [/cr[eè]me|beurre|karit|soin|visage|corps|pot/i, 'pot'], [/maquillage/i, 'rouge'],
];
export const dessinPour = (texte: string): keyof typeof PRODUITS => PAR_MOT.find(([r]) => r.test(texte))?.[1] ?? 'pot';

const TEINTES = ['#f6d7b8', '#f3cfc6', '#efe0c4', '#f7dcc9', '#ead7e3', '#e3e7d3'];
const teinte = (t: string) => TEINTES[[...t].reduce((s, c) => s + c.charCodeAt(0), 0) % TEINTES.length];

export function Illustration({ texte, className = '' }: { texte: string; className?: string }) {
  return (
    <span className={'illustration ' + className} style={{ background: `radial-gradient(circle at 50% 38%, #fffaf3 0, ${teinte(texte)} 75%)` }} aria-hidden="true">
      <svg viewBox="0 0 64 64" fill="none" stroke="#b9692b" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{PRODUITS[dessinPour(texte)]}</svg>
    </span>
  );
}

export function Visuel({ chemin, texte, alt, className = '' }: { chemin: string | null; texte: string; alt: string; className?: string }) {
  const [, maj] = useState(0);
  useEffect(() => surPhotos(() => maj((n) => n + 1)), []);
  const [erreur, setErreur] = useState(false);
  const url = erreur ? null : urlPhoto(chemin);
  if (!url) return <Illustration texte={texte} className={className} />;
  return <img className={'visuel ' + className} src={url} alt={alt} loading="lazy" decoding="async" onError={() => setErreur(true)} />;
}
