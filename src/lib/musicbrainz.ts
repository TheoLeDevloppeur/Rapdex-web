import { checkArtists, endedTooLongAgo, knownVerdict } from './eligibility'
import type { Genre } from './genre'
import { sleep, waitForSlot } from './mbSlot'
import {
  describedAsNotMusic,
  filledCount,
  fold,
  isArtist,
  nameMatchesQuery,
  rankArtists,
  type MbCandidate,
} from './searchRanking'
import { searchSpotify, type SpotifyArtist } from './spotify'
import { findBySpotifyIds, findFamousArtists, ownerOf, type FamousArtist, type SpotifyLinked } from './wikidataFame'

/**
 * Recherche d'artistes dans MusicBrainz (gratuit, sans clé).
 * Règle d'usage : 1 requête par seconde au maximum. MusicBrainz répond 503 quand on va trop vite
 * (et parfois quand il est surchargé) : on attend puis on réessaie.
 * Doc : https://musicbrainz.org/doc/MusicBrainz_API/Search
 */

const API = 'https://musicbrainz.org/ws/2/artist'
/** Relais Netlify (netlify/functions/musicbrainz.mjs) : s'identifie auprès de MusicBrainz et met en cache. */
const PROXY = '/api/musicbrainz'
const RETRY_DELAYS_MS = [1500, 3000]

export type MbArtist = {
  /** MBID : identifiant unique de l'artiste ; « spotify:… » pour un artiste que seul Spotify connaît. */
  id: string
  name: string
  /** Précision pour distinguer les homonymes : « French rapper »… */
  disambiguation?: string
  /** Code pays : FR, BE, US… */
  country?: string
  /** Genre deviné à partir de la description et des tags MusicBrainz. */
  genre: Genre
  /** Homonyme obscur : affiché seulement après « Voir les autres résultats ». */
  secondary: boolean
  /** Le même artiste sur Spotify (photo des résultats et de la carte). */
  spotify?: SpotifyArtist
  /** Vient du catalogue (catalog.ts) : déjà vérifié, il peut avoir une carte. */
  fromCatalog?: boolean
}

export type SearchErrorKind = 'offline' | 'busy' | 'unknown'

export class SearchError extends Error {
  readonly kind: SearchErrorKind
  constructor(kind: SearchErrorKind) {
    super(kind)
    this.kind = kind
  }
}

type RawArtist = MbCandidate

// ---------- Devinette du genre ----------

const RAP = /\b(rap|rapper|rappeur|rappeuse|hip[ -]?hop|trap|drill|grime)\b/i
/** « rapper », « hip hop » : sûrement du rap. (« trap » seul ne suffit pas : DJ Snake est « EDM/trap producer ».) */
const RAP_STRONG = /\b(rap|rapper|rappeur|rappeuse|hip[ -]?hop|mc)\b/i
const DJ = /\b(dj|electronic|electro|house|techno|edm|dance|trance|dubstep|drum and bass|producer)\b/i

/**
 * Rap, chant ou DJ d'après le nom, la description puis les tags (les plus votés d'abord).
 * La description passe avant les tags : Orelsan a le tag « dubstep » mais la description « French rapper ».
 */
export function guessGenre(artist: Pick<RawArtist, 'name' | 'disambiguation' | 'tags'>): Genre {
  const text = artist.disambiguation ?? ''
  if (/^dj\b/i.test(artist.name)) return 'dj'
  if (RAP_STRONG.test(text)) return 'rap'
  if (DJ.test(text)) return 'dj'
  if (RAP.test(text)) return 'rap'
  const tags = [...(artist.tags ?? [])].sort((a, b) => b.count - a.count)
  for (const tag of tags) {
    if (RAP.test(tag.name)) return 'rap'
    if (DJ.test(tag.name)) return 'dj'
  }
  return 'chant'
}

// ---------- Requête ----------

/** Échappe les caractères spéciaux de la syntaxe de recherche (Lucene). */
const escapeLucene = (s: string) => s.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, '\\$&')

/**
 * « kendrick lam » → artist:(kendrick lam) OR artist:(kendrick lam*)
 * La 2e partie trouve les noms en cours de frappe, la 1re garde les accents (« angele » → Angèle).
 */
export function buildQuery(input: string) {
  const words = input.trim().split(/\s+/).filter(Boolean).map(escapeLucene)
  const exact = words.join(' ')
  const prefix = [...words.slice(0, -1), `${words[words.length - 1]}*`].join(' ')
  return `artist:(${exact}) OR artist:(${prefix})`
}

const cache = new Map<string, MbArtist[]>()

/** En ligne (build de production), on passe par le relais ; en développement, directement par MusicBrainz. */
let useProxy = import.meta.env.PROD

/** Attente en plus avant d'appeler Spotify (voir searchArtists). */
const SPOTIFY_DELAY_MS = 500

/** Combien d'artistes connus de Wikipédia, absents des résultats MusicBrainz, on ajoute au plus. */
const MAX_FAMOUS_EXTRA = 5

// ---------- Recherches déjà faites : gardées 24 h, même app fermée ----------

// « -5 » : les recherches gardées d'avant le tri (non-musiciens, artistes d'avant 2000, noms qui ne
// correspondent pas, artistes absents de Spotify, petits comptes) sont oubliées. « -7 » : Sasso et les
// autres artistes bloqués à tort par le contrôle du nom reviennent. « -8 » : un compte Spotify va à son
// artiste, plus au premier homonyme (le groupe italien « Future » avait celui du rappeur).
const STORE_KEY = 'rapdex-recherches-8'
const KEEP_MS = 24 * 60 * 60 * 1000
const MAX_STORED = 60

const cacheKey = (input: string) => input.trim().toLowerCase()

type Stored = Record<string, { at: number; results: MbArtist[] }>

let stored: Stored | null = null

/** Les recherches gardées sur le téléphone, sans celles de plus de 24 h. */
function storedSearches(now = Date.now()): Stored {
  if (stored) return stored
  stored = {}
  try {
    const data = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Stored
    for (const [key, entry] of Object.entries(data)) {
      if (now - entry.at < KEEP_MS && Array.isArray(entry.results)) stored[key] = entry
    }
  } catch {
    // Rien de gardé, ou illisible : on repart de zéro.
  }
  return stored
}

function remember(key: string, results: MbArtist[]) {
  cache.set(key, results)
  const all = storedSearches()
  all[key] = { at: Date.now(), results }
  // Les plus récentes seulement, pour ne pas remplir le téléphone.
  const kept = Object.entries(all)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_STORED)
  stored = Object.fromEntries(kept)
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(stored))
  } catch {
    // Stockage plein ou interdit (navigation privée) : tant pis, la mémoire suffit.
  }
}

/** Résultats déjà connus pour cette recherche (cette session, ou gardés depuis moins de 24 h). */
export function peekSearch(input: string): MbArtist[] | undefined {
  const key = cacheKey(input)
  const inMemory = cache.get(key)
  if (inMemory) return inMemory
  const entry = storedSearches()[key]
  if (!entry || Date.now() - entry.at >= KEEP_MS) return undefined
  cache.set(key, entry.results)
  return entry.results
}

/**
 * Cherche des artistes dans MusicBrainz et, en même temps, les artistes connus de Wikipédia
 * (wikidataFame.ts) et Spotify ; ajoute ceux que MusicBrainz n'avait pas remontés, puis nettoie et
 * trie le tout (voir searchRanking.ts).
 * Dès que MusicBrainz a répondu, `onPartial` reçoit une première liste à afficher ; la promesse donne
 * ensuite la liste affinée par Wikidata (le plus lent) et Spotify.
 * Spotify limite le nombre d'appels : on ne l'appelle qu'une fois la frappe vraiment arrêtée
 * (SPOTIFY_DELAY_MS de plus que l'attente de useArtistSearch, soit 0,8 s après la dernière touche).
 * Les résultats complets sont gardés 24 h (voir peekSearch).
 */
export async function searchArtists(
  input: string,
  signal?: AbortSignal,
  onPartial?: (results: MbArtist[]) => void,
): Promise<MbArtist[]> {
  const known = peekSearch(input)
  if (known) return known

  // Wikidata lent ou injoignable (null) : on fait sans, et on ne garde pas ce résultat incomplet.
  const famousPromise = findFamousArtists(input, signal)
  // Pareil pour Spotify (relais pas configuré, en pause, hors service…). Si une touche arrive
  // pendant l'attente, la recherche est annulée avant d'avoir appelé Spotify.
  const spotifyPromise = sleep(SPOTIFY_DELAY_MS, signal).then(() => searchSpotify(input, signal))
  let famousArrived = false
  let spotifyArrived = false
  famousPromise.then(
    () => (famousArrived = true),
    () => {},
  )
  spotifyPromise.then(
    () => (spotifyArrived = true),
    () => {},
  )
  // Morts ou séparés avant 2000 (d'après MusicBrainz) : trop tôt pour le public de RapDex.
  const found = (await fetchMusicBrainz(buildQuery(input), signal)).filter((a) => !endedTooLongAgo(a['life-span']?.end))
  // Pas musiciens (Abraham Lincoln a un disque de discours…), pas sur Spotify : vérifié sur Wikidata
  // pendant qu'on attend les autres sources, avant d'afficher quoi que ce soit (voir eligibility.ts).
  const checked = checkArtists(
    found.map((a) => ({ id: a.id, name: a.name })),
    { signal, maxLookups: 0, checkSize: false },
  )
  if (onPartial && !(famousArrived && spotifyArrived)) {
    await checked
    const famousSoFar = famousArrived ? ((await famousPromise) ?? []) : []
    const spotifySoFar = spotifyArrived ? await spotifyPromise : null
    onPartial((await keepEligible(await combine(input, found, famousSoFar, spotifySoFar, false, signal), 0, signal)).list)
  }
  const [famousOrNull, spotifyOrNull] = await Promise.all([famousPromise, spotifyPromise, checked])
  const { list: results, complete } = await keepEligible(
    await combine(input, found, famousOrNull ?? [], spotifyOrNull, true, signal),
    MAX_LOOKUPS,
    signal,
  )
  // Gardée seulement si tout a répondu, vérifications comprises : sinon on refera la recherche.
  if (famousOrNull && spotifyOrNull !== null && complete) remember(cacheKey(input), results)
  return results
}

/**
 * Au plus combien de fiches MusicBrainz on ouvre par recherche pour y chercher le lien Spotify
 * (1 par seconde : surtout quand Spotify est en pause et ne confirme rien lui-même).
 */
const MAX_LOOKUPS = 3
/** Et pas plus de 3 s en tout pour ces fiches. */
const LOOKUP_BUDGET_MS = 3000

/**
 * Seulement les artistes de musique présents sur Spotify et pas trop anciens (voir eligibility.ts).
 * Preuve Spotify : résultat associé à Spotify, identifiant Spotify sur Wikidata, ou lien sur la fiche
 * MusicBrainz (ouverte seulement pour les premiers résultats ; les autres sont cachés).
 */
async function keepEligible(
  list: MbArtist[],
  maxLookups: number,
  signal?: AbortSignal,
): Promise<{ list: MbArtist[]; complete: boolean }> {
  const onSpotify = new Set(list.filter((a) => a.spotify).map((a) => a.id))
  const verdicts = await checkArtists(
    list.map((a) => ({ id: a.id, name: a.name })),
    {
      signal,
      onSpotify,
      maxLookups,
      mayLookUp: (id) => list.some((a) => a.id === id && !a.secondary),
      lookupBudgetMs: LOOKUP_BUDGET_MS,
    },
  )
  return {
    list: list.filter((a) => verdicts.get(a.id) === 'ok'),
    // Un verdict pas gardé : une source n'a pas répondu (Wikidata, MusicBrainz, relais).
    complete: list.every((a) => knownVerdict(a.id, onSpotify.has(a.id)) !== undefined),
  }
}

/**
 * Assemble la liste à partir des réponses des sources.
 * `complete` : faux pour la première liste (sans Wikidata) ; on n'y ajoute pas les artistes que
 * seul Spotify connaît, car il faut Wikidata pour leur trouver leur vrai identifiant.
 */
async function combine(
  input: string,
  mbFound: RawArtist[],
  famous: FamousArtist[],
  spotifyOrNull: SpotifyArtist[] | null,
  complete: boolean,
  signal?: AbortSignal,
): Promise<MbArtist[]> {
  const found = [...mbFound]
  // Artistes connus que MusicBrainz n'a pas remontés (« dave » → le rappeur Dave) : on les ajoute
  // avec les infos de Wikidata, les noms exacts d'abord, puis les plus connus. Pas les fiches à
  // plusieurs MBID (Dave Grohl → lui et son projet « Late! ») : on ne saurait pas lequel est le bon.
  const have = new Set(found.map((a) => a.id))
  const target = fold(input)
  const missing = famous
    .filter((f) => !have.has(f.mbid) && !f.ambiguous)
    .sort((a, b) => Number(fold(b.name) === target) - Number(fold(a.name) === target) || b.links - a.links)
    .slice(0, MAX_FAMOUS_EXTRA)
  for (const f of missing) {
    found.push({ id: f.mbid, name: f.name, score: 100, country: f.country, disambiguation: f.description })
  }

  const fame = new Map(famous.map((f) => [f.mbid, f.links]))
  const withFame = found.map((a) => ({ ...a, fame: fame.get(a.id) ?? 0 }))
  const ranked: MbArtist[] = rankArtists(input, withFame).map((a) => ({
    id: a.id,
    name: a.name,
    disambiguation: a.disambiguation || undefined,
    country: a.country,
    genre: guessGenre(a),
    secondary: a.secondary,
  }))
  // Fiches MusicBrainz écartées par le tri : les « fantômes » (trop peu d'infos) peuvent être repêchées
  // si Spotify confirme l'artiste ; les non-artistes (entreprises, logiciels) jamais.
  const kept = new Set(ranked.map((r) => r.id))
  const ghosts: MbArtist[] = withFame
    .filter((a) => !kept.has(a.id) && isArtist(a) && a.score >= 70 && nameMatchesQuery(input, a) && !describedAsNotMusic(a))
    .sort((a, b) => filledCount(b) - filledCount(a))
    .map((a) => ({
      id: a.id,
      name: a.name,
      disambiguation: a.disambiguation || undefined,
      country: a.country,
      genre: guessGenre(a),
      secondary: false,
    }))
  // Noms qu'on ne reprend pas depuis Spotify : marques, logiciels, et personnes qui ne sont pas des
  // musiciens (un acteur a souvent une page Spotify pour une bande originale ou un livre audio).
  const blocked = new Set(
    withFame
      .filter((a) => !isArtist(a) || describedAsNotMusic(a) || knownVerdict(a.id) === 'not-music')
      .map((a) => fold(a.name)),
  )
  // Comptes Spotify connus de Wikidata, par MBID : « Future » le rappeur a le sien, le groupe italien
  // du même nom non. Le compte Spotify va à son artiste, pas au premier homonyme.
  const spotifyIdsOf = new Map<string, string[]>()
  for (const f of famous) if (f.spotifyIds.length) spotifyIdsOf.set(f.mbid, f.spotifyIds)
  if (spotifyOrNull) return withSpotify(input, ranked, spotifyOrNull, { ghosts, blocked, spotifyIdsOf }, complete, signal)
  // Spotify ne répond pas (en pause, hors service) : une fiche maigre au nom exact de ce qui est tapé
  // revient quand même (« bedry » → Bedry, « French rapper »), sinon l'artiste serait introuvable.
  const exact = ghosts.find((g) => fold(g.name) === target)
  if (exact && !ranked.some((r) => !r.secondary && fold(r.name) === target)) return [exact, ...ranked]
  return ranked
}

/** Au plus combien d'artistes connus seulement de Spotify on ajoute. */
const MAX_SPOTIFY_ONLY = 3

/**
 * Mélange les résultats avec ceux de Spotify :
 * 1. Chaque artiste Spotify va au premier résultat du même nom (les homonymes suivants n'ont rien :
 *    Spotify classe par écoutes, son « Dave » est le plus écouté, donc le premier du classement).
 * 2. Fiche MusicBrainz écartée faute d'infos mais confirmée par Spotify (Bedry : « French rapper »,
 *    sans pays ni mots-clés) : repêchée, avec son vrai MBID et son genre.
 * 3. Artistes que seul Spotify connaît, sans fiche MusicBrainz du même nom : ajoutés si leur nom est
 *    exactement celui tapé, ou s'il n'y a aucun autre résultat et que leur nom commence par ce qui est
 *    tapé (pas « dave » → Dave East, Dave Stewart… qui noieraient les bons résultats). Wikidata,
 *    interrogé par leur identifiant Spotify, donne parfois leur MBID (rareté), une description (genre)
 *    et leur pays ; sinon la carte a pour identifiant « spotify:… » et le genre rap (l'artiste inconnu
 *    typique de RapDex est un rappeur qui monte).
 * 4. Tout ce que Spotify connaît passe en premier, dans l'ordre de Spotify : celui qu'on va voir en
 *    concert est presque toujours le plus écouté. Le reste passe derrière « Voir les autres résultats ».
 */
async function withSpotify(
  input: string,
  results: MbArtist[],
  spotify: SpotifyArtist[],
  mb: { ghosts: MbArtist[]; blocked: Set<string>; spotifyIdsOf: Map<string, string[]> },
  complete: boolean,
  signal?: AbortSignal,
): Promise<MbArtist[]> {
  const target = fold(input)
  const position = new Map<MbArtist, number>()
  const rescued: { artist: MbArtist; index: number }[] = []
  const used = new Set<MbArtist>()
  const unmatched: { artist: SpotifyArtist; index: number }[] = []
  // Liste finale : à qui appartient chaque compte Spotify, d'après Wikidata (une requête pour tous).
  const wiki = complete ? await findBySpotifyIds(spotify.map((s) => s.id), signal) : new Map<string, SpotifyLinked>()
  // Ce compte Spotify peut aller à ce résultat : c'est le sien d'après Wikidata, ou Wikidata ne sait
  // pas. Sinon c'est un homonyme : le groupe italien « Future » n'a pas le compte du rappeur.
  const owns = (r: MbArtist, s: SpotifyArtist) => ownerOf(wiki.get(s.id)) === r.id || !!mb.spotifyIdsOf.get(r.id)?.includes(s.id)
  const mayHave = (r: MbArtist, s: SpotifyArtist) => {
    const owner = ownerOf(wiki.get(s.id))
    if (owner) return owner === r.id
    const ids = mb.spotifyIdsOf.get(r.id)
    return !ids || ids.includes(s.id)
  }
  spotify.forEach((s, index) => {
    const name = fold(s.name)
    const match =
      results.find((r) => !position.has(r) && owns(r, s)) ??
      results.find((r) => !position.has(r) && fold(r.name) === name && mayHave(r, s))
    if (match) return void position.set(match, index)
    // Homonyme Spotify d'un résultat déjà associé (deuxième « Dave ») : rien. Sauf si Wikidata donne
    // son artiste et qu'il n'est pas dans les résultats : ajouté plus bas (comme un artiste « seul »).
    const owner = ownerOf(wiki.get(s.id))
    if (owner && !results.some((r) => r.id === owner) && fold(s.name) === target) return void unmatched.push({ artist: s, index })
    if (results.some((r) => fold(r.name) === name)) return
    const ghost = mb.ghosts.find((g) => !used.has(g) && fold(g.name) === name && mayHave(g, s))
    if (ghost) {
      used.add(ghost)
      return void rescued.push({ artist: { ...ghost, spotify: s }, index })
    }
    if (!mb.blocked.has(name)) unmatched.push({ artist: s, index })
  })
  const nothingElse = position.size === 0 && rescued.length === 0 && results.every((r) => r.secondary)
  const alone = (complete ? unmatched : [])
    .filter(({ artist }) => fold(artist.name) === target || (nothingElse && fold(artist.name).startsWith(target)))
    .slice(0, MAX_SPOTIFY_ONLY)

  const linked: { artist: MbArtist; index: number }[] = [
    ...results
      .filter((r) => position.has(r))
      .map((r) => ({ artist: { ...r, secondary: false, spotify: spotify[position.get(r)!] }, index: position.get(r)! })),
    ...rescued,
  ]

  // Fiches repêchées sans description (BB Trickz) : Wikidata la donne parfois, pour deviner le genre.
  const vague = complete ? rescued.filter((r) => !r.artist.disambiguation && r.artist.spotify) : []
  if (alone.length > 0 || vague.length > 0) {
    for (const v of vague) {
      const info = wiki.get(v.artist.spotify!.id)
      if (!info?.description) continue
      v.artist = {
        ...v.artist,
        disambiguation: info.description,
        country: v.artist.country ?? info.country,
        genre: guessGenre({ name: v.artist.name, disambiguation: info.description }),
      }
    }
    for (const { artist, index } of alone) {
      const info = wiki.get(artist.id)
      // Wikidata le décrit comme acteur, youtubeur… : pas une carte.
      if (describedAsNotMusic({ disambiguation: info?.description })) continue
      // Wikidata donne un MBID déjà dans les résultats (nom écrit autrement) : on complète ce résultat.
      const same = info?.mbid ? linked.find((l) => l.artist.id === info.mbid) : undefined
      if (same) continue
      const already = info?.mbid ? results.find((r) => r.id === info.mbid) : undefined
      if (already) {
        position.set(already, index)
        linked.push({ artist: { ...already, secondary: false, spotify: artist }, index })
        continue
      }
      linked.push({
        index,
        artist: {
          id: info?.mbid ?? `spotify:${artist.id}`,
          name: artist.name,
          disambiguation: info?.description,
          country: info?.country,
          genre: info?.description ? guessGenre({ name: artist.name, disambiguation: info.description }) : guessSpotifyOnly(artist.name),
          secondary: false,
          spotify: artist,
        },
      })
    }
  }

  linked.sort((a, b) => a.index - b.index)
  // Si Spotify reconnaît au moins un artiste, les autres passent derrière « Voir les autres résultats ».
  const rest = results.filter((r) => !position.has(r)).map((r) => (linked.length > 0 ? { ...r, secondary: true } : r))
  return [...linked.map((l) => l.artist), ...rest]
}

/** Genre d'un artiste que seul Spotify connaît (aucune description) : DJ si son nom le dit, sinon rap. */
const guessSpotifyOnly = (name: string): Genre => (/^dj\b/i.test(name) ? 'dj' : 'rap')

/** La recherche MusicBrainz brute (requête Lucene), avec 1 requête par seconde et réessais. */
async function fetchMusicBrainz(lucene: string, signal?: AbortSignal): Promise<RawArtist[]> {
  const query = `query=${encodeURIComponent(lucene)}`

  for (let attempt = 0; ; attempt++) {
    await waitForSlot(signal)
    if (!navigator.onLine) throw new SearchError('offline')

    // 15 candidats : assez pour que le tri retrouve le bon artiste, les règles n'en gardent que 5.
    const url = useProxy ? `${PROXY}?${query}` : `${API}?fmt=json&limit=15&${query}`
    let response: Response
    try {
      response = await fetch(url, { signal, headers: { Accept: 'application/json' } })
    } catch (err) {
      if (signal?.aborted) throw err
      if (!navigator.onLine) throw new SearchError('offline')
      // MusicBrainz renvoie parfois ses refus (503) sans en-tête CORS : le navigateur n'y voit
      // qu'une erreur réseau. On la traite comme un 503 : on attend et on réessaie.
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt], signal)
        continue
      }
      throw new SearchError('unknown')
    }

    // Pas de relais ici (npm run dev, npm run preview) : on passe en direct, sans compter d'essai.
    if (useProxy && (response.status === 404 || !response.headers.get('content-type')?.includes('json'))) {
      useProxy = false
      attempt--
      continue
    }

    if (response.status === 503 && attempt < RETRY_DELAYS_MS.length) {
      await sleep(RETRY_DELAYS_MS[attempt], signal)
      continue
    }
    if (response.status === 503) throw new SearchError('busy')
    if (!response.ok) throw new SearchError('unknown')

    const data = (await response.json()) as { artists?: RawArtist[] }
    return data.artists ?? []
  }
}
