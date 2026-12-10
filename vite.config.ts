import type { ServerResponse } from 'node:http'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { handleLastfm } from './server/lastfm.mjs'

const nuit = '#15111D'

/**
 * /api/lastfm sur ton PC (npm run dev et npm run preview), comme le relais Netlify en ligne.
 * La clé vient de .env.local et reste dans le serveur : le navigateur ne la voit jamais.
 */
function lastfmApi(apiKey: string | undefined): Plugin {
  const middleware = async (req: Connect.IncomingMessage, res: ServerResponse, next: Connect.NextFunction) => {
    if (!req.url?.startsWith('/api/lastfm')) return next()
    const { status, body } = await handleLastfm(new URL(req.url, 'http://localhost'), apiKey)
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(body))
  }
  return {
    name: 'rapdex-lastfm-api',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Toutes les variables de .env.local (préfixe vide), lues seulement ici, côté serveur.
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [
      react(),
      lastfmApi(env.LASTFM_API_KEY),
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
          // Les adresses comme /carte/xyz ouvrent l'appli même hors ligne (mais pas les relais /api).
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//],
          cleanupOutdatedCaches: true,
        },
      }),
    ],
  }
})
