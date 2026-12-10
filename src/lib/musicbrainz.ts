import type { Genre } from './genre'
import { searchLastfm } from './lastfm'
import { rankArtists, type MbCandidate } from './searchRanking'

/**
 * Recherche d'artistes dans MusicBrainz (gratuit, sans clé).
 * Règle d'usage : 1 requête par seconde au maximum. MusicBrainz répond 503 quand on va trop vite
 * (et parfois quand il est surchargé) : on attend puis on réessaie.
 * Doc : https://musicbrainz.org/doc/MusicBrainz_API/Search
 */

const API = 'https://musicbrainz.org/ws/2/artist'
/** Relais Netlify (netlify/functions/musicbrainz.mjs) : s'identifie auprès de MusicBrainz et met en cache. */
const PROXY = '/api/musicbrainz'
const MIN_GAP_MS = 1100
const RETRY_DELAYS_MS = [1500, 3000]

export type MbArtist = {
  /** MBID : identifiant unique de l'artiste. */
  id: string
  name: string
  /** Précision pour distinguer les homonymes : « French rapper »… */
  disambiguation?: string
  /** Code pays : FR, BE, US… */
  country?: string
  /** Genre deviné à partir de la description et des tags MusicBrainz. */
  genre: Genre
  /** Auditeurs Last.fm, s'ils sont connus (sert au tri). */
  listeners?: number
  /** Homonyme obscur : affiché seulement après « Voir les autres résultats ». */
  secondary: boolean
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

// ---------- 1 requête par seconde ----------

let nextSlot = 0

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (ms <= 0) return resolve()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason)
    })
  })
}

/** Attend son tour : au moins MIN_GAP_MS entre deux requêtes, même si plusieurs partent en même temps. */
function waitForSlot(signal?: AbortSignal) {
  const now = Date.now()
  const at = Math.max(now, nextSlot)
  nextSlot = at + MIN_GAP_MS
  return sleep(at - now, signal)
}

const cache = new Map<string, MbArtist[]>()

/** En ligne (build de production), on passe par le relais ; en développement, directement par MusicBrainz. */
let useProxy = import.meta.env.PROD

/**
 * Cherche des artistes : MusicBrainz (identité) et Last.fm (popularité) en même temps, puis
 * nettoyage et tri (voir searchRanking.ts). Les résultats sont gardés en mémoire.
 */
export async function searchArtists(input: string, signal?: AbortSignal): Promise<MbArtist[]> {
  const key = input.trim().toLowerCase()
  const cached = cache.get(key)
  if (cached) return cached

  const [found, lastfm] = await Promise.all([fetchMusicBrainz(input, signal), searchLastfm(input, signal)])
  const results = rankArtists(input, found, lastfm).map((a) => ({
    id: a.id,
    name: a.name,
    disambiguation: a.disambiguation || undefined,
    country: a.country,
    genre: guessGenre(a),
    listeners: a.listeners,
    secondary: a.secondary,
  }))
  cache.set(key, results)
  return results
}

/** La recherche MusicBrainz brute, avec 1 requête par seconde et réessais. */
async function fetchMusicBrainz(input: string, signal?: AbortSignal): Promise<RawArtist[]> {
  const query = `query=${encodeURIComponent(buildQuery(input))}`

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
