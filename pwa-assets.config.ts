import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

/**
 * Génère les icônes PNG de la PWA à partir de public/icons/icon.svg.
 * À relancer si l'icône change : npm run icons
 */
const nuit = '#15111D'

export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background: nuit } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background: nuit } },
  },
  images: ['public/icons/icon.svg'],
})
