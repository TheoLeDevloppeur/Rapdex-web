/**
 * Nettoyage et tri des résultats de recherche MusicBrainz.
 *
 * Les 5 règles :
 * 1. Fiches fantômes : on cache un artiste qui a moins de 2 infos sur 4 (pays, mots-clés, description,
 *    date de début), sauf s'il est connu de Wikipédia.
 * 2. Mauvaises correspondances : on cache les résultats notés sous 70/100 par MusicBrainz,
 *    et les entrées spéciales comme « [unknown] ».
 *    Pas des artistes : on cache les fiches de type « Other » (entreprises, logiciels, instruments :
 *    Google, Google Translate, Yamaha, Yamaha PSR-110…) sauf si Wikipédia les connaît comme musiciens,
 *    et celles décrites comme telles.
 * 3. Tri par notoriété : MusicBrainz ne donne pas de popularité, on l'estime (votes des contributeurs
 *    sur les mots-clés + infos remplies + nombre de pages Wikipédia, voir wikidataFame.ts). Bonus si le
 *    nom est exactement celui tapé (accents et majuscules ignorés) ; un nom exact connu de Wikipédia
 *    passe devant tout (« dave » → le rappeur Dave avant Dave Grohl ou Dave Matthews Band).
 * 4. On garde les 5 meilleurs.
 * 5. Homonymes obscurs : si au moins un résultat est « reconnu » (mots-clés MusicBrainz ou page
 *    Wikipédia), les résultats non reconnus passent en secondaire, derrière « Voir les autres résultats »
 *    (« plk » → le rappeur seul ; le designer et le producteur israélien attendent derrière le bouton).
 */

export type MbCandidate = {
  id: string
  name: string
  /** Ressemblance avec la recherche, sur 100 (calculée par MusicBrainz). */
  score: number
  /** Person, Group, Orchestra, Choir, Character ou Other (entreprise, logiciel, instrument…). */
  type?: string | null
  country?: string
  disambiguation?: string
  tags?: { name: string; count: number }[]
  'life-span'?: { begin?: string | null; end?: string | null }
  /** Nombre de Wikipédia (langues) qui ont une page sur l'artiste (0 ou absent : inconnu de Wikipédia). */
  fame?: number
}

const MIN_SCORE = 70
const MIN_FILLED = 2
const EXACT_BONUS = 30
/** Nom exact ET connu de Wikipédia : toujours en tête. */
const FAMOUS_EXACT_BONUS = 1000
const FAME_WEIGHT = 4
const LIMIT = 5

/** « Angèle » → « angele » */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

/** Description ou mots-clés d'une fiche qui n'est pas un artiste (logiciel, entreprise, marque…). */
const NOT_ARTIST =
  /\b(software|tts|text[- ]to[- ]speech|virtual assistant|speech synthesi[sz]er|company|corporation|brand|manufacturer|website|app|ai (music )?(tool|model)|music creation tool|video game console|instrument technician)\b/i

/**
 * Une vraie fiche d'artiste (voir règle 2). Une fiche « Other » reste si Wikipédia la connaît comme
 * musicien (fame, déjà filtrée sur les métiers de la musique : voir wikidataFame.ts) :
 * Bon Entendeur est « Other » dans MusicBrainz, Google l'entreprise n'est pas musicienne pour Wikidata.
 */
export const isArtist = (a: MbCandidate) =>
  (a.type !== 'Other' || (a.fame ?? 0) > 0) &&
  !NOT_ARTIST.test(a.disambiguation ?? '') &&
  !(a.tags ?? []).some((t) => NOT_ARTIST.test(t.name))

/** Nombre d'infos remplies sur 4 : pays, mots-clés, description, date de début. */
export const filledCount = (a: MbCandidate) =>
  Number(!!a.country) + Number(!!a.tags?.length) + Number(!!a.disambiguation) + Number(!!a['life-span']?.begin)

const tagVotes = (a: MbCandidate) => (a.tags ?? []).reduce((sum, t) => sum + t.count, 0)

const fameOf = (a: MbCandidate) => a.fame ?? 0

/** Reconnu : des contributeurs MusicBrainz lui ont mis des mots-clés de style, ou il a une page Wikipédia. */
const isKnown = (a: MbCandidate) => (a.tags?.length ?? 0) > 0 || fameOf(a) > 0

export type RankedArtist<T extends MbCandidate> = T & {
  /** Homonyme obscur : affiché seulement après « Voir les autres résultats ». */
  secondary: boolean
}

/** Nettoie et trie les résultats (voir les règles en haut du fichier). */
export function rankArtists<T extends MbCandidate>(query: string, artists: T[]): RankedArtist<T>[] {
  const target = fold(query)

  const sorted = artists
    .filter((a) => a.score >= MIN_SCORE && !a.name.startsWith('[') && isArtist(a))
    .filter((a) => filledCount(a) >= MIN_FILLED || fameOf(a) > 0)
    .map((a) => {
      const notoriety = tagVotes(a) * 3 + filledCount(a) * 5 + fameOf(a) * FAME_WEIGHT
      const exact = fold(a.name) === target
      const bonus = exact ? EXACT_BONUS + (fameOf(a) > 0 ? FAMOUS_EXACT_BONUS : 0) : 0
      const rank = notoriety + bonus + a.score / 10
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
