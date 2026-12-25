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
 * 6. Le nom doit correspondre à ce qui est tapé : chaque mot tapé commence un mot du nom (ou d'un de ses
 *    autres noms), ou le nom entier est à une faute de frappe près. MusicBrainz renvoie tout ce qui
 *    contient un des mots : « brad pitt » donnait Brad Paisley, « kev adams » Bryan Adams.
 * 7. Pas de fiche décrite comme acteur, écrivain, politique, youtubeur… sans un mot de musique
 *    (« Douglas Adams — English author », « Squeezie — french YouTuber »). Les non-musiciens connus de
 *    Wikidata sont aussi écartés plus tard (voir eligibility.ts).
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
  /** Autres noms connus de MusicBrainz (« Maître Gims » pour GIMS). */
  aliases?: { name: string }[] | null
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

/**
 * Description d'une personne qui n'est pas dans la musique (règle 7). Aussi pour eligibility.ts
 * et le script de nuit (scripts/sources.mjs).
 */
const NOT_MUSIC =
  /\b(actor|actress|acteur|actrice|comedian|humou?rist|humoriste|politician|president|minister|king|queen|prince|princess|footballer|soccer|basketball|tennis|athlete|boxer|wrestler|racing driver|author|writer|novelist|poet|journalist|presenter|television|tv host|radio host|youtuber|vlogger|streamer|influencer|film director|filmmaker|screenwriter|painter|designer|philosopher|scientist|physicist|chef|model|businessman|businesswoman|entrepreneur|narrator|voice actor|activist|religious|priest|pope)\b/i
/** Mots de musique : « singer and actor » reste (règle 7). */
const MUSIC =
  /\b(singer|rapper|rap|musician|band|group|duo|trio|dj|producer|composer|songwriter|guitarist|pianist|drummer|bassist|vocalist|hip[ -]?hop|rock|pop|jazz|metal|soul|r&b|rnb|electro|electronic|techno|house|reggae|funk|orchestra|choir|mc|beatmaker|chanteur|chanteuse|rappeur|rappeuse|musicien|musicienne|groupe|music|musique)\b/i

/** Décrit comme acteur, écrivain, youtubeur… sans un mot de musique (règle 7). */
export const describedAsNotMusic = (a: Pick<MbCandidate, 'disambiguation'>) =>
  !!a.disambiguation && NOT_MUSIC.test(a.disambiguation) && !MUSIC.test(a.disambiguation)

/** Mots d'un nom, sans accents ni ponctuation : « AC/DC » → [ac, dc]. */
const words = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const squash = (s: string) => words(s).join('')

/** Le nom contient ce texte, sans tenir compte des accents, des majuscules et de la ponctuation (« bushi » trouve Bu$hi). */
export function nameContains(name: string, text: string) {
  const joined = squash(text)
  return fold(name).includes(fold(text)) || (joined !== '' && squash(name.replaceAll('$', 's')).includes(joined))
}

/** Distance entre deux textes (fautes de frappe : lettre en trop, en moins, changée ou inversée). */
function typoDistance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

/**
 * Le nom correspond à ce qui est tapé (règle 6) : chaque mot tapé commence un mot du nom ou d'un autre
 * nom (« kendrick lam » → Kendrick Lamar), ou le nom collé contient ce qui est tapé collé (« acdc »),
 * ou une faute de frappe près (« kendrik lamar », « booab » → Booba).
 */
export function nameMatchesQuery(query: string, a: Pick<MbCandidate, 'name' | 'aliases'>) {
  const typed = words(query)
  if (typed.length === 0) return true
  const names = [a.name, ...(a.aliases ?? []).map((x) => x.name)]
  return names.some((name) => {
    const nameWords = words(name)
    if (typed.every((w) => nameWords.some((n) => n.startsWith(w)))) return true
    const t = typed.join('')
    const n = squash(name)
    if (t.length >= 3 && n.includes(t)) return true
    const allowed = t.length <= 3 ? 0 : t.length <= 8 ? 1 : 2
    return allowed > 0 && typoDistance(t, n) <= allowed
  })
}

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
    .filter((a) => nameMatchesQuery(query, a) && !describedAsNotMusic(a))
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
