import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react';

// Routeur minimal : adresses lisibles (/produit/…, /boutique?categorie=…), retour arrière natif.
const EVT = 'maxi-navigation';

export function naviguer(vers: string, remplacer = false) {
  if (vers === location.pathname + location.search) return;
  if (remplacer) history.replaceState(null, '', vers); else history.pushState(null, '', vers);
  dispatchEvent(new Event(EVT));
  if (!remplacer) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
}

export function useAdresse() {
  const [a, setA] = useState(() => ({ chemin: location.pathname, recherche: location.search }));
  useEffect(() => {
    const maj = () => setA({ chemin: location.pathname, recherche: location.search });
    addEventListener('popstate', maj); addEventListener(EVT, maj);
    return () => { removeEventListener('popstate', maj); removeEventListener(EVT, maj); };
  }, []);
  return { ...a, params: new URLSearchParams(a.recherche) };
}

export function Lien({ vers, onClick, ...p }: AnchorHTMLAttributes<HTMLAnchorElement> & { vers: string }) {
  return (
    <a href={vers} {...p} onClick={(e: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(e);
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault(); naviguer(vers);
    }} />
  );
}

/** Titre et description de la page (référencement et aperçus de partage). */
export function useTitre(titre: string, description?: string) {
  useEffect(() => {
    document.title = titre ? `${titre} · MAXI Cosmétiques` : 'MAXI Cosmétiques · Boutique de beauté en ligne';
    if (description) document.querySelector('meta[name="description"]')?.setAttribute('content', description.slice(0, 160));
  }, [titre, description]);
}
