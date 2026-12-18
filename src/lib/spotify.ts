import { useEffect, useState } from 'react'
import { fold } from './searchRanking'

/**
 * Photos et classement Spotify, via le relais RapDex (dossier worker/, Cloudflare Workers)
 * qui garde la clé secrète.
 *
 * - Recherche : Spotify classe les artistes par écoutes ; il sert à mettre le bon en haut et à montrer
 *   sa photo dans les résultats (voir musicbrainz.ts).
 * - Cartes : la photo Spotify passe en premier (après ta photo du concert). Elle vient de la base
 *   (catalogue, voir useCardSpotify dans catalog.ts) ; le relais seulement si la base n'en a pas.
 *   Sans réseau ni photo gardée, la carte prend la photo Wikimedia ou son motif.
 * - Logo Spotify et lien « Ouvrir sur Spotify » sur les cartes et les fiches.
 */

export type SpotifyArtist = {
  id: string
  name: string
  /** Page de l'artiste sur Spotify. */
  url: string
  /** Images de la plus grande à la plus petite. */
  images: { url: string; width: number }[]
}

const PROXY: string | undefined = import.meta.env.VITE_SPOTIFY_PROXY || undefined
const TIMEOUT_MS = 5000

export const spotifyEnabled = PROXY !== undefined

// ---------- Pause quand Spotify limite les appels ----------

/**
 * Spotify limite les appels de l'app (parfois pendant des heures). Le relais répond alors 429 avec
 * le temps d'attente : on n'appelle plus le relais pendant ce temps (même app fermée), et l'app fait
 * sans Spotify (classement habituel, photos Wikimedia). Deux pauses : la recherche (aussi utilisée
 * pour retrouver une carte par son nom) et la fiche d'un artiste par son identifiant.
 */
type Kind = 'search' | 'artist'
const PAUSE_KEY = 'rapdex-spotify-pause'
/** Relais en panne (502, sans temps d'attente) : on laisse souffler une minute. */
const PAUSE_ON_ERROR_S = 60
/**
 * Spotify demande parfois d'attendre des heures, puis se débloque bien avant : on réessaie au plus
 * tard au bout d'une heure.
 */
const MAX_PAUSE_S = 3600

function readPauses(): Partial<Record<Kind, number>> {
  try {
    return JSON.parse(localStorage.getItem(PAUSE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

const paused = (kind: Kind) => (readPauses()[kind] ?? 0) > Date.now()

function pause(kind: Kind, seconds: number) {
  const until = Date.now() + Math.min(seconds, MAX_PAUSE_S) * 1000
  try {
    localStorage.setItem(PAUSE_KEY, JSON.stringify({ ...readPauses(), [kind]: until }))
  } catch {
    // Stockage interdit : tant pis, on réessaiera.
  }
}

/**
 * Les cartes passent l'une après l'autre (2 à la fois, espacées) : 40 cartes qui demandent leur photo
 * d'un coup suffisent à faire bloquer le relais par Spotify.
 */
const CARD_CONCURRENCY = 2
const CARD_SPACING_MS = 300
let cardsRunning = 0
const cardQueue: (() => void)[] = []

async function inCardQueue<T>(task: () => Promise<T>): Promise<T> {
  if (cardsRunning >= CARD_CONCURRENCY) await new Promise<void>((go) => cardQueue.push(go))
  cardsRunning++
  try {
    return await task()
  } finally {
    setTimeout(() => {
      cardsRunning--
      cardQueue.shift()?.()
    }, CARD_SPACING_MS)
  }
}

async function getJson(path: string, kind: Kind, signal?: AbortSignal) {
  if (paused(kind)) throw new Error('Spotify en pause')
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const response = await fetch(`${PROXY}${path}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  if (response.status === 429) {
    const data = await response.json().catch(() => ({}))
    pause(kind, Number(data.retryAfter) || PAUSE_ON_ERROR_S)
  } else if (response.status === 502) {
    pause(kind, PAUSE_ON_ERROR_S)
  }
  if (!response.ok) throw new Error(`relais Spotify : ${response.status}`)
  return response.json()
}

// ---------- Mémoire (gardée 7 jours sur l'appareil) ----------

/** Réponses déjà reçues : par identifiant Spotify (« id:… ») ou par nom (« name:… »). */
const known = new Map<string, SpotifyArtist | null>()
const pending = new Map<string, Promise<SpotifyArtist | null>>()

/**
 * Les réponses sont aussi gardées sur l'appareil : à la visite suivante, les cartes ont leur photo
 * sans rappeler Spotify.
 */
const STORE_KEY = 'rapdex-spotify-cartes'
const STORE_MAX_AGE_MS = 7 * 24 * 3600 * 1000
const STORE_MAX = 600
let stored: Record<string, { a: SpotifyArtist | null; t: number }> = {}
try {
  stored = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')
  const now = Date.now()
  for (const [key, { a, t }] of Object.entries(stored)) {
    if (now - t < STORE_MAX_AGE_MS) known.set(key, a)
    else delete stored[key]
  }
} catch {
  stored = {}
}
let saveTimer: ReturnType<typeof setTimeout> | undefined

function learn(key: string, artist: SpotifyArtist | null) {
  known.set(key, artist)
  stored[key] = { a: artist, t: Date.now() }
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    const entries = Object.entries(stored).sort((x, y) => y[1].t - x[1].t).slice(0, STORE_MAX)
    stored = Object.fromEntries(entries)
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(stored))
    } catch {
      // Stockage plein ou interdit : la mémoire de la visite suffit.
    }
  }, 1000)
}

const keyFor = (name: string, spotifyId?: string) => (spotifyId ? `id:${spotifyId}` : `name:${fold(name)}`)

function remember(artist: SpotifyArtist) {
  known.set(`id:${artist.id}`, artist)
  if (!known.has(`name:${fold(artist.name)}`)) known.set(`name:${fold(artist.name)}`, artist)
}

/** Artiste Spotify connu d'avance (catalogue, voir catalog.ts) : ses cartes n'appellent pas le relais. */
export const rememberSpotify = remember

// ---------- Recherche ----------

/** Les artistes Spotify pour ce qui est tapé, les plus écoutés d'abord ; null si le relais ne répond pas. */
export async function searchSpotify(input: string, signal?: AbortSignal): Promise<SpotifyArtist[] | null> {
  if (!spotifyEnabled) return null
  // 2 lettres : trop vague pour Spotify, on économise un appel (Spotify limite leur nombre).
  if (input.trim().length < 3) return []
  try {
    const data = await getJson(`/search?q=${encodeURIComponent(input.trim())}`, 'search', signal)
    const artists: SpotifyArtist[] = data.artists ?? []
    // Les cartes ajoutées depuis ces résultats ont leur photo tout de suite.
    artists.forEach(remember)
    return artists
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}

// ---------- Taille d'un artiste (petits comptes, comptes sans musique) ----------

export type ArtistSize = {
  /** Fans Deezer ; null : aucun compte Deezer de ce nom (`missing`) ou Deezer n'a pas répondu. */
  fans: number | null
  /** Aucun compte Deezer de ce nom. */
  missing: boolean
  /** Albums et singles sur Spotify (seulement si demandé) ; null : Spotify n'a pas répondu. */
  releases?: number | null
}

/**
 * Fans Deezer et nombre de sorties Spotify d'un artiste, via le relais (voir worker/src/index.js).
 * null si le relais n'est pas configuré ou ne répond pas.
 */
export async function fetchArtistSize(
  artist: { name: string; spotifyId?: string },
  signal?: AbortSignal,
): Promise<ArtistSize | null> {
  if (!spotifyEnabled) return null
  const params = new URLSearchParams({ name: artist.name.trim() })
  if (artist.spotifyId) params.set('spotify', artist.spotifyId)
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const response = await fetch(`${PROXY}/size?${params}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    if (!response.ok) return null
    const data = await response.json()
    return { fans: typeof data.fans === 'number' ? data.fans : null, missing: data.missing === true, releases: data.releases }
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}

// ---------- Photo d'une carte ----------

function lookup(name: string, spotifyId?: string): Promise<SpotifyArtist | null> {
  const key = keyFor(name, spotifyId)
  let request = pending.get(key)
  if (!request) {
    const path = spotifyId ? `/artist?id=${encodeURIComponent(spotifyId)}` : `/artist?name=${encodeURIComponent(name.trim())}`
    request = inCardQueue(() => getJson(path, spotifyId ? 'artist' : 'search')).then((data) => {
      const artist: SpotifyArtist | null = data.found
        ? { id: data.id, name: data.name, url: data.url, images: data.images ?? [] }
        : null
      learn(key, artist)
      if (artist && key !== `id:${artist.id}`) learn(`id:${artist.id}`, artist)
      return artist
    })
    // Erreur (hors ligne, relais en panne) : on oublie, la carte réessaiera à son prochain affichage.
    request.catch(() => pending.delete(key))
    pending.set(key, request)
  }
  return request
}

/**
 * L'artiste Spotify qui porte exactement ce nom (accents et majuscules ignorés), ou null s'il n'y en a pas.
 * Erreur si Spotify ne répond pas (en pause, hors ligne) ou si le relais n'est pas configuré.
 */
export async function findOnSpotify(name: string): Promise<SpotifyArtist | null> {
  if (!spotifyEnabled) throw new Error('Spotify pas configuré')
  const artist = await lookup(name)
  return artist && fold(artist.name) === fold(name) ? artist : null
}

/**
 * L'artiste sur Spotify, pour la photo d'une carte.
 * undefined : réponse en attente ; null : rien sur Spotify, ou relais injoignable (hors ligne).
 */
export function useSpotifyArtist(name: string, spotifyId: string | undefined, wanted: boolean) {
  const key = keyFor(name, spotifyId)
  const [answer, setAnswer] = useState<{ key: string; artist: SpotifyArtist | null }>()
  const ready = known.has(key)

  useEffect(() => {
    if (!wanted || !spotifyEnabled || ready) return
    let alive = true
    lookup(name, spotifyId).then(
      (artist) => alive && setAnswer({ key, artist }),
      () => alive && setAnswer({ key, artist: null }),
    )
    return () => {
      alive = false
    }
  }, [key, name, spotifyId, wanted, ready])

  let result: SpotifyArtist | null | undefined
  if (!wanted || !spotifyEnabled) result = null
  else if (ready) result = known.get(key) ?? null
  else result = answer?.key === key ? answer.artist : undefined

  // Trouvé par son nom (ancienne carte) : la carte garde l'identifiant. La prochaine fois, ce sera
  // une fiche par identifiant, pas une recherche (que Spotify limite davantage).
  const foundId = !spotifyId ? result?.id : undefined
  useEffect(() => {
    if (foundId) void import('./db').then((db) => db.linkSpotifyId(name, foundId)).catch(() => {})
  }, [name, foundId])

  return result
}

/** srcset pour laisser le navigateur choisir la bonne taille (640, 320, 160 px). */
export const spotifySrcSet = (artist: SpotifyArtist) =>
  artist.images
    .filter((i) => i.width > 0)
    .map((i) => `${i.url} ${i.width}w`)
    .join(', ')

/** La plus petite image d'au moins `min` px de large (vignette des résultats de recherche). */
export function spotifyThumb(artist: SpotifyArtist, min = 120) {
  const fitting = artist.images.filter((i) => i.width >= min)
  return (fitting[fitting.length - 1] ?? artist.images[0])?.url
}
