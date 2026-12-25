/**
 * Genres des artistes. Leur couleur (--rap, --chant, --rock, --dj dans tokens.css) n'apparaît que sur la
 * pastille ronde de la carte et dans les filtres : la DA réserve le reste de la couleur à la rareté et au Volt.
 * « chant » est le nom d'origine de Pop, gardé dans la base et sur les téléphones : seul l'affichage a changé.
 */
export const GENRES = ['rap', 'chant', 'rock', 'dj'] as const

export type Genre = (typeof GENRES)[number]

/** Un genre venu de la base. Inconnu (ajouté après cette version de l'appli) : Pop, plutôt qu'un écran cassé. */
export const asGenre = (value: string): Genre => GENRES.find((g) => g === value) ?? 'chant'

/** Le genre dans une phrase : « rap », « pop », mais « DJ ». */
export const genreWord = (genre: Genre) => (genre === 'dj' ? 'DJ' : GENRE_INFO[genre].label.toLowerCase())

export const GENRE_INFO: Record<Genre, { label: string }> = {
  rap: { label: 'Rap' },
  chant: { label: 'Pop' },
  rock: { label: 'Rock' },
  dj: { label: 'DJ' },
}
