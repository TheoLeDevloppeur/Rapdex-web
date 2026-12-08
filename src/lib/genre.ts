/**
 * Types d'artistes et leurs couleurs, repris de l'app mobile (RapDex/src/theme/theme.ts).
 * Le genre donne la couleur de la carte ; la rareté donne la bordure, le halo et le reflet.
 */
export const GENRES = ['rap', 'chant', 'dj'] as const

export type Genre = (typeof GENRES)[number]

/** Une paire d'encres de carte : fond de la carte (stock) et encre d'impression (ink). */
export type InkPair = { stock: string; ink: string }

/** Le genre dans une phrase : « rap », « chant », mais « DJ ». */
export const genreWord = (genre: Genre) => (genre === 'dj' ? 'DJ' : GENRE_INFO[genre].label.toLowerCase())

export const GENRE_INFO: Record<Genre, { label: string; inks: readonly InkPair[] }> = {
  rap: {
    label: 'Rap',
    inks: [
      { stock: '#FF6B2C', ink: '#1C0D05' },
      { stock: '#FFC93C', ink: '#2A1500' },
      { stock: '#D42A32', ink: '#FFE9DC' },
    ],
  },
  chant: {
    label: 'Chant',
    inks: [
      { stock: '#C59BFF', ink: '#1E0B3A' },
      { stock: '#FF8FC1', ink: '#3A0820' },
      { stock: '#F3EEE6', ink: '#5A1E8C' },
    ],
  },
  dj: {
    label: 'DJ',
    inks: [
      { stock: '#2EE6C8', ink: '#03211C' },
      { stock: '#2F5BFF', ink: '#F1F4FF' },
      { stock: '#0F1F3A', ink: '#7FE3FF' },
    ],
  },
}
