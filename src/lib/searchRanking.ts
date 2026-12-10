/**
 * Nettoyage et tri des résultats de recherche (MusicBrainz + popularité Last.fm).
 *
 * Les 4 règles :
 * 1. Fiches fantômes : on cache un artiste qui a moins de 2 infos sur 4 (pays, mots-clés, description,
 *    date de début), sauf s'il est connu de Last.fm (au moins 1 000 auditeurs).
 * 2. Mauvaises correspondances : on cache les résultats notés sous 70/100 par MusicBrainz,
 *    et les entrées spéciales comme « [unknown] ».
 * 3. Tri par popularité : auditeurs Last.fm (échelle logarithmique) quand on les a ; sinon une
 *    estimation de notoriété (votes sur les mots-clés + infos remplies). Gros bonus si le nom est
 *    exactement celui tapé (accents et majuscules ignorés).
 * 4. On garde les 5 meilleurs.
 * 5. Homonymes obscurs : si au moins un résultat est « reconnu » (mots-clés MusicBrainz ou au moins
 *    1 000 auditeurs Last.fm), les résultats non reconnus passent en secondaire, derrière
 *    « Voir les autres résultats » (« plk » → le rappeur seul ; le designer et le producteur israélien
 *    attendent derrière le bouton).
 */

export type MbCandidate = {
  id: string
  name: string
  /** Ressemblance avec la recherche, sur 100 (calculée par MusicBrainz). */
  score: number
  country?: string
  disambiguation?: string
  tags?: { name: string; count: number }[]
  'life-span'?: { begin?: string | null }
}

export type LastfmMatch = { name: string; mbid: string | null; listeners: number }

const MIN_SCORE = 70
const MIN_FILLED = 2
const KNOWN_LISTENERS = 1000
const EXACT_BONUS = 30
const LIMIT = 5

/** « Angèle » → « angele » */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** Nombre d'infos remplies sur 4 : pays, mots-clés, description, date de début. */
export const filledCount = (a: MbCandidate) =>
  Number(!!a.country) + Number(!!a.tags?.length) + Number(!!a.disambiguation) + Number(!!a['life-span']?.begin)

const tagVotes = (a: MbCandidate) => (a.tags ?? []).reduce((sum, t) => sum + t.count, 0)

/**
 * Associe à chaque artiste MusicBrainz ses auditeurs Last.fm : par MBID d'abord ; sinon par nom,
 * mais seulement si ce nom n'apparaît qu'une fois des deux côtés (Last.fm mélange les homonymes).
 */
function listenersByArtist(artists: MbCandidate[], lastfm: LastfmMatch[]) {
  const byMbid = new Map(lastfm.filter((l) => l.mbid).map((l) => [l.mbid!, l.listeners]))
  const count = (names: string[]) => names.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>())
  const lastfmNames = count(lastfm.map((l) => fold(l.name)))
  const mbNames = count(artists.map((a) => fold(a.name)))
  const byName = new Map(lastfm.map((l) => [fold(l.name), l.listeners]))

  return (a: MbCandidate): number | undefined => {
    const direct = byMbid.get(a.id)
    if (direct !== undefined) return direct
    const name = fold(a.name)
    if (lastfmNames.get(name) === 1 && mbNames.get(name) === 1) return byName.get(name)
    return undefined
  }
}

export type RankedArtist<T extends MbCandidate> = T & {
  listeners?: number
  /** Homonyme obscur : affiché seulement après « Voir les autres résultats ». */
  secondary: boolean
}

/** Reconnu : des contributeurs MusicBrainz lui ont mis des mots-clés, ou il a un vrai public sur Last.fm. */
const isKnown = (a: MbCandidate & { listeners?: number }) =>
  (a.tags?.length ?? 0) > 0 || (a.listeners ?? 0) >= KNOWN_LISTENERS

/**
 * Nettoie et trie les résultats. `lastfm` vaut null quand Last.fm n'est pas disponible
 * (pas de clé, pas de réseau) : le tri utilise alors seulement l'estimation de notoriété.
 */
export function rankArtists<T extends MbCandidate>(
  query: string,
  artists: T[],
  lastfm: LastfmMatch[] | null,
): RankedArtist<T>[] {
  const target = fold(query)
  const listenersOf = lastfm ? listenersByArtist(artists, lastfm) : () => undefined

  const sorted = artists
    .map((a) => ({ ...a, listeners: listenersOf(a) }))
    .filter((a) => a.score >= MIN_SCORE && !a.name.startsWith('['))
    .filter((a) => filledCount(a) >= MIN_FILLED || (a.listeners ?? 0) >= KNOWN_LISTENERS)
    .map((a) => {
      const popularity =
        a.listeners !== undefined
          ? 10 * Math.log10(a.listeners + 1) // 1 000 000 d'auditeurs → 60 ; 10 000 → 40
          : tagVotes(a) * 3 + filledCount(a) * 5
      const rank = popularity + (fold(a.name) === target ? EXACT_BONUS : 0) + a.score / 10
      return { artist: a, rank }
    })
    .sort((x, y) => y.rank - x.rank)
    .map(({ artist }) => artist)

  // Règle 5 : s'il y a des artistes reconnus, les autres passent derrière le bouton.
  const anyKnown = sorted.some(isKnown)
  const main = sorted.filter((a) => !anyKnown || isKnown(a)).slice(0, LIMIT)
  const others = anyKnown ? sorted.filter((a) => !isKnown(a)).slice(0, LIMIT) : []
  return [
    ...main.map((a) => ({ ...a, secondary: false })),
    ...others.map((a) => ({ ...a, secondary: true })),
  ]
}
