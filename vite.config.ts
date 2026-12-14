import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const encre = '#0B0B0F' // fond de l'app (DA)

// Dossier où l'appli est servie : « / » en local et sur Netlify, « /Rapdex-web/ » sur GitHub Pages
// (theoledevloppeur.github.io/Rapdex-web/, voir .github/workflows/pages.yml qui définit BASE_PATH).
const base = process.env.BASE_PATH || '/'

// https://vite.dev/config/
export default defineConfig({
  base,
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
        description: 'Va les voir. Garde la carte. Le Dex des artistes que tu as vus en vrai.',
        lang: 'fr',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        theme_color: encre,
        background_color: encre,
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
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        // Photos d'artistes (Wikimedia Commons) : gardées après le premier affichage, pour la collection hors ligne.
        runtimeCaching: [
          {
            // Les miniatures viennent de thumb.wikimedia.org (ou upload.wikimedia.org) ; pas les API.
            urlPattern: ({ url }) => url.hostname === 'thumb.wikimedia.org' || url.hostname === 'upload.wikimedia.org',
            handler: 'CacheFirst',
            options: {
              cacheName: 'photos-artistes',
              expiration: { maxEntries: 500, maxAgeSeconds: 365 * 24 * 3600 },
              // 0 : image chargée sans CORS (balise <img>), réponse « opaque » qu'on garde quand même.
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
})
