import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { EcranChargement } from './Marque';
import { HoteConfirmation } from './Confirmation';
import { FondBeaute } from './FondBeaute';
import { NeigeNoel } from './Noel';
import { FournisseurSession } from './session';
import './styles.css';

// Service worker : cache hors connexion + notifications. Une nouvelle version s'installe
// en arrière-plan et s'active seule ; on en cherche une à l'ouverture puis toutes les 30 min.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      if (reg) setInterval(() => { void reg.update().catch(() => undefined); }, 30 * 60_000);
    },
  });
}
// Après une mise à jour, un écran de l'ancienne version peut ne plus exister : on recharge
// (une seule fois par minute, pour ne jamais boucler).
addEventListener('vite:preloadError', (e) => {
  try {
    const dernier = Number(sessionStorage.getItem('maxi-recharge') ?? 0);
    if (Date.now() - dernier < 60_000) return;
    sessionStorage.setItem('maxi-recharge', String(Date.now()));
  } catch { /* stockage bloqué */ }
  e.preventDefault();
  location.reload();
});

createRoot(document.getElementById('racine')!).render(
  <StrictMode>
    <FondBeaute />
    <NeigeNoel />
    <FournisseurSession>
      <Suspense fallback={<EcranChargement />}><App /></Suspense>
      <HoteConfirmation />
    </FournisseurSession>
  </StrictMode>,
);
