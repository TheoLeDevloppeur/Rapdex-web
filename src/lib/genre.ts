/**
 * Types d'artistes. Leur couleur (--rap, --chant, --dj dans tokens.css) n'apparaît que sur la pastille
 * ronde de la carte et dans les filtres : la DA réserve le reste de la couleur à la rareté et au Volt.
 */
export const GENRES = ['rap', 'chant', 'dj'] as const

export type Genre = (typeof GENRES)[number]

/** Le genre dans une phrase : « rap », « chant », mais « DJ ». */
export const genreWord = (genre: Genre) => (genre === 'dj' ? 'DJ' : GENRE_INFO[genre].label.toLowerCase())

export const GENRE_INFO: Record<Genre, { label: string }> = {
  rap: { label: 'Rap' },
  chant: { label: 'Chant' },
  dj: { label: 'DJ' },
}
