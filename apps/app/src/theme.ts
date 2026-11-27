import { useCallback, useEffect, useState } from 'react';

// Thème : clair (blanc) par défaut ; le sombre seulement s'il est choisi.
// Le choix est conservé sur l'appareil.
export type Theme = 'clair' | 'sombre';
const CLE = 'maxi-theme';

function lire(): Theme {
  try { return localStorage.getItem(CLE) === 'sombre' ? 'sombre' : 'clair'; } catch { return 'clair'; }
}

function appliquer(t: Theme) {
  const racine = document.documentElement;
  if (t === 'sombre') racine.dataset.theme = 'sombre'; else delete racine.dataset.theme;
  try { if (t === 'sombre') localStorage.setItem(CLE, 'sombre'); else localStorage.removeItem(CLE); } catch { /* navigation privée */ }
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(lire);
  useEffect(() => {
    const maj = () => setTheme(lire());
    addEventListener('maxi-theme', maj);
    return () => removeEventListener('maxi-theme', maj);
  }, []);
  const basculer = useCallback(() => {
    appliquer(lire() === 'sombre' ? 'clair' : 'sombre');
    dispatchEvent(new Event('maxi-theme'));
  }, []);
  return { theme, basculer, affiche: theme };
}
