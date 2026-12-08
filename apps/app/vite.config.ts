import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Service worker écrit à la main (src/sw.ts) : il gère le cache ET les notifications push.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'MAXI Cosmétique',
        short_name: 'MAXI',
        description: 'Caisse, stock, transferts et messagerie des boutiques',
        lang: 'fr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#faf7f5',
        theme_color: '#faf7f5',
        icons: [
          { src: '/icones/icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icones/icone-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icones/icone-512-masquable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // Hors cache de démarrage : les grandes images d'origine du logo (plusieurs Mo, non affichées).
      injectManifest: { globPatterns: ['**/*.{js,css,html,png,webp,svg,woff2}'],
        globIgnores: ['**/MAXI1*', '**/MAXI2*', '**/MAXI3*', '**/bazar.jpeg', '**/logo_maxicosmetique*'] },
      devOptions: { enabled: false },
    }),
  ],
  // Sous Windows, la surveillance native des fichiers décroche parfois : on la remplace par une vérification régulière.
  server: { port: 5190, strictPort: true, watch: { usePolling: true, interval: 300 } },
  preview: { port: 5191, strictPort: true },
  // Version affichée sous l'écran de connexion : permet de vérifier qu'un téléphone a bien reçu la dernière mise à jour.
  define: { __VERSION_APP__: JSON.stringify(new Date().toLocaleString('fr-FR', { timeZone: 'Africa/Abidjan', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })) },
});
