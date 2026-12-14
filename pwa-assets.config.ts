import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

/**
 * Génère les icônes PNG de la PWA à partir de public/icons/icon.svg.
 * À relancer si l'icône change : npm run icons
 */
// Fond Volt, comme l'icône (billet encre sur Volt)
const volt = '#E4FF3C'

export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: {
    ...minimal2023Preset,
    // Pas de marge ajoutée : le dessin de icon.svg tient déjà dans la zone sûre (même taille que l'image de Théo)
    maskable: { ...minimal2023Preset.maskable, padding: 0, resizeOptions: { background: volt } },
    apple: { ...minimal2023Preset.apple, padding: 0, resizeOptions: { background: volt } },
  },
  images: ['public/icons/icon.svg'],
})
