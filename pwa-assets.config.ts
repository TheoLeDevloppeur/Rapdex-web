import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

/**
 * Génère les icônes PNG de la PWA à partir de public/icons/icon.svg.
 * À relancer si l'icône change : npm run icons
 */
const encre = '#0B0B0F'

export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background: encre } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background: encre } },
  },
  images: ['public/icons/icon.svg'],
})
