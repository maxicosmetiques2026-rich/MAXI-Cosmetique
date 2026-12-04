import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { EcranChargement } from './Marque';
import { HoteConfirmation } from './Confirmation';
import { FondBeaute } from './FondBeaute';
import { FournisseurSession } from './session';
import './styles.css';

// Service worker : cache hors connexion + notifications. Une nouvelle version
// s'installe en arrière-plan et s'active au prochain lancement de l'app.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('racine')!).render(
  <StrictMode>
    <FondBeaute />
    <FournisseurSession>
      <Suspense fallback={<EcranChargement />}><App /></Suspense>
      <HoteConfirmation />
    </FournisseurSession>
  </StrictMode>,
);
