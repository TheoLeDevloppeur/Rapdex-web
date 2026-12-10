import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const nuit = '#15111D'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // PWA : manifest (installable) + service worker qui met l'appli en cache (s'ouvre hors ligne).
    // Doc : https://vite-pwa-org.netlify.app/guide/
    VitePWA({
      // Une nouvelle version déployée s'installe toute seule au prochain lancement.
      registerType: 'autoUpdate',
      includeAssets: ['icons/favicon.ico', 'icons/icon.svg', 'icons/apple-touch-icon-180x180.png'],
      manifest: {
        name: 'RapDex',
        short_name: 'RapDex',
        description: 'Le Pokédex des artistes que tu as vus en concert.',
        lang: 'fr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: nuit,
        background_color: nuit,
        icons: [
          { src: 'icons/pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'icons/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Tout ce qu'il faut pour ouvrir l'appli sans réseau (polices woff2 comprises).
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,json}'],
        // Les adresses comme /carte/xyz ouvrent l'appli même hors ligne (mais pas le relais /api).
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
})
