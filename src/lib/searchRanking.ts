/**
 * Nettoyage et tri des résultats de recherche MusicBrainz.
 *
 * Les 5 règles :
 * 1. Fiches fantômes : on cache un artiste qui a moins de 2 infos sur 4 (pays, mots-clés, description,
 *    date de début).
 * 2. Mauvaises correspondances : on cache les résultats notés sous 70/100 par MusicBrainz,
 *    et les entrées spéciales comme « [unknown] ».
 * 3. Tri par notoriété : MusicBrainz ne donne pas de popularité, on l'estime (votes des contributeurs
 *    sur les mots-clés + infos remplies). Gros bonus si le nom est exactement celui tapé (accents et
 *    majuscules ignorés).
 * 4. On garde les 5 meilleurs.
 * 5. Homonymes obscurs : si au moins un résultat est « reconnu » (il a des mots-clés MusicBrainz),
 *    les résultats non reconnus passent en secondaire, derrière « Voir les autres résultats »
 *    (« plk » → le rappeur seul ; le designer et le producteur israélien attendent derrière le bouton).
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

const MIN_SCORE = 70
const MIN_FILLED = 2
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

/** Reconnu : des contributeurs MusicBrainz lui ont mis des mots-clés de style. */
const isKnown = (a: MbCandidate) => (a.tags?.length ?? 0) > 0

export type RankedArtist<T extends MbCandidate> = T & {
  /** Homonyme obscur : affiché seulement après « Voir les autres résultats ». */
  secondary: boolean
}

/** Nettoie et trie les résultats (voir les règles en haut du fichier). */
export function rankArtists<T extends MbCandidate>(query: string, artists: T[]): RankedArtist<T>[] {
  const target = fold(query)

  const sorted = artists
    .filter((a) => a.score >= MIN_SCORE && !a.name.startsWith('['))
    .filter((a) => filledCount(a) >= MIN_FILLED)
    .map((a) => {
      const notoriety = tagVotes(a) * 3 + filledCount(a) * 5
      const rank = notoriety + (fold(a.name) === target ? EXACT_BONUS : 0) + a.score / 10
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
