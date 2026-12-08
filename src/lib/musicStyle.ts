import type { Genre } from './genre'

/**
 * Style de musique en français, à partir des tags MusicBrainz (en anglais) : « french rap » → « Rap français ».
 * Chaque style appartient à une famille (rap, chant, DJ) : on ne garde que les styles de la même famille
 * que le genre deviné, pour éviter les tags farfelus (Orelsan est tagué « dubstep » sur MusicBrainz).
 */
const STYLES: Record<string, { label: string; family: Genre }> = {
  // Rap
  'french rap': { label: 'Rap français', family: 'rap' },
  'french hip hop': { label: 'Rap français', family: 'rap' },
  'belgian rap': { label: 'Rap belge', family: 'rap' },
  'belgian hip hop': { label: 'Rap belge', family: 'rap' },
  'swiss rap': { label: 'Rap suisse', family: 'rap' },
  rap: { label: 'Rap', family: 'rap' },
  'hip hop': { label: 'Hip-hop', family: 'rap' },
  'hip-hop': { label: 'Hip-hop', family: 'rap' },
  'east coast hip hop': { label: 'Hip-hop East Coast', family: 'rap' },
  'west coast hip hop': { label: 'Hip-hop West Coast', family: 'rap' },
  'southern hip hop': { label: 'Hip-hop du Sud', family: 'rap' },
  'conscious hip hop': { label: 'Rap conscient', family: 'rap' },
  'gangsta rap': { label: 'Gangsta rap', family: 'rap' },
  'pop rap': { label: 'Pop rap', family: 'rap' },
  'cloud rap': { label: 'Cloud rap', family: 'rap' },
  'emo rap': { label: 'Emo rap', family: 'rap' },
  'jazz rap': { label: 'Jazz rap', family: 'rap' },
  trap: { label: 'Trap', family: 'rap' },
  'afro trap': { label: 'Afro trap', family: 'rap' },
  drill: { label: 'Drill', family: 'rap' },
  'uk drill': { label: 'Drill UK', family: 'rap' },
  grime: { label: 'Grime', family: 'rap' },
  'boom bap': { label: 'Boom bap', family: 'rap' },

  // Chant
  'chanson française': { label: 'Chanson française', family: 'chant' },
  chanson: { label: 'Chanson française', family: 'chant' },
  'variété française': { label: 'Variété française', family: 'chant' },
  'french pop': { label: 'Pop française', family: 'chant' },
  pop: { label: 'Pop', family: 'chant' },
  'indie pop': { label: 'Pop indé', family: 'chant' },
  'art pop': { label: 'Art pop', family: 'chant' },
  'dance-pop': { label: 'Dance pop', family: 'chant' },
  synthpop: { label: 'Synthpop', family: 'chant' },
  'r&b': { label: 'R&B', family: 'chant' },
  rnb: { label: 'R&B', family: 'chant' },
  'contemporary r&b': { label: 'R&B', family: 'chant' },
  'alternative r&b': { label: 'R&B alternatif', family: 'chant' },
  soul: { label: 'Soul', family: 'chant' },
  'neo soul': { label: 'Néo-soul', family: 'chant' },
  afrobeats: { label: 'Afrobeats', family: 'chant' },
  afropop: { label: 'Afropop', family: 'chant' },
  'afro pop': { label: 'Afropop', family: 'chant' },
  zouk: { label: 'Zouk', family: 'chant' },
  reggae: { label: 'Reggae', family: 'chant' },
  dancehall: { label: 'Dancehall', family: 'chant' },
  reggaeton: { label: 'Reggaeton', family: 'chant' },
  'latin pop': { label: 'Pop latine', family: 'chant' },
  rock: { label: 'Rock', family: 'chant' },
  'indie rock': { label: 'Rock indé', family: 'chant' },
  'pop rock': { label: 'Pop rock', family: 'chant' },
  folk: { label: 'Folk', family: 'chant' },
  jazz: { label: 'Jazz', family: 'chant' },
  'singer-songwriter': { label: 'Auteur-compositeur', family: 'chant' },

  // DJ / électro
  'french house': { label: 'French touch', family: 'dj' },
  'french touch': { label: 'French touch', family: 'dj' },
  electronic: { label: 'Électro', family: 'dj' },
  electro: { label: 'Électro', family: 'dj' },
  electronica: { label: 'Électro', family: 'dj' },
  house: { label: 'House', family: 'dj' },
  'deep house': { label: 'Deep house', family: 'dj' },
  'tech house': { label: 'Tech house', family: 'dj' },
  techno: { label: 'Techno', family: 'dj' },
  'melodic techno': { label: 'Techno mélodique', family: 'dj' },
  edm: { label: 'EDM', family: 'dj' },
  dance: { label: 'Dance', family: 'dj' },
  trance: { label: 'Trance', family: 'dj' },
  dubstep: { label: 'Dubstep', family: 'dj' },
  'drum and bass': { label: 'Drum and bass', family: 'dj' },
  "drum 'n' bass": { label: 'Drum and bass', family: 'dj' },
  synthwave: { label: 'Synthwave', family: 'dj' },
  disco: { label: 'Disco', family: 'dj' },
  'nu disco': { label: 'Nu disco', family: 'dj' },
  'big room': { label: 'Big room', family: 'dj' },
  'future bass': { label: 'Future bass', family: 'dj' },
  amapiano: { label: 'Amapiano', family: 'dj' },
}

const STYLE_ORDER = Object.keys(STYLES)

/** Mots de la description MusicBrainz (« French R&B singer ») quand il n'y a pas de tag utile. */
const FROM_DESCRIPTION: [RegExp, string][] = [
  [/\br&b\b/i, 'R&B'],
  [/\bsoul\b/i, 'Soul'],
  [/\bpop\b/i, 'Pop'],
  [/\brock\b/i, 'Rock'],
  [/\bhouse\b/i, 'House'],
  [/\btechno\b/i, 'Techno'],
  [/\bedm\b/i, 'EDM'],
]

/** Si rien d'autre : un libellé par famille. */
const FALLBACK: Record<Genre, string> = { rap: 'Rap', chant: 'Chanson', dj: 'Électro' }

export function musicStyle(
  genre: Genre,
  tags: { name: string; count: number }[] = [],
  disambiguation = '',
): string {
  // Les plus votés d'abord ; à égalité, le style le plus précis (le plus haut dans STYLES) :
  // Laylow a « hip hop » et « french rap » avec 1 vote chacun → « Rap français ».
  const rank = (name: string) => {
    const i = STYLE_ORDER.indexOf(name.toLowerCase().trim())
    return i === -1 ? Infinity : i
  }
  const sorted = [...tags].sort((a, b) => b.count - a.count || rank(a.name) - rank(b.name))
  for (const tag of sorted) {
    const style = STYLES[tag.name.toLowerCase().trim()]
    if (style && style.family === genre) return style.label
  }
  for (const [pattern, label] of FROM_DESCRIPTION) {
    if (pattern.test(disambiguation)) return label
  }
  return FALLBACK[genre]
}
