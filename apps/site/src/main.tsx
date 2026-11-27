import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { FondBeaute } from './FondBeaute';
import './styles.css';

createRoot(document.getElementById('racine')!).render(
  <StrictMode>
    <FondBeaute />
    <App />
  </StrictMode>,
);
