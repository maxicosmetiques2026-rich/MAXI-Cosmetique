import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Site public de MAXI Cosmétiques : vitrine et boutique en ligne, installable.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'MAXI Cosmétiques',
        short_name: 'MAXI',
        description: 'Maquillage, soins, parfums : la boutique en ligne MAXI Cosmétiques',
        lang: 'fr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#fffaf3',
        theme_color: '#fffaf3',
        icons: [
          { src: '/icones/icone-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icones/icone-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icones/icone-512-masquable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,webp,woff2}'],
        navigateFallback: '/index.html',
        // Les données (produits, prix, stocks) viennent toujours du serveur : jamais de cache périmé.
        runtimeCaching: [],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5192, strictPort: true, watch: { usePolling: true, interval: 300 } },
  preview: { port: 5193, strictPort: true },
});
