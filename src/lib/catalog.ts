import { useEffect, useState } from 'react'
import type { Genre } from './genre'
import type { MbArtist } from './musicbrainz'
import { rememberSpotify, useSpotifyArtist, type SpotifyArtist } from './spotify'
import { callPublic } from './supabase'

/**
 * Catalogue des artistes (table Supabase « artists », rempli chaque jour par scripts/catalog.mjs) :
 * tous les artistes qui peuvent avoir une carte, avec leur photo Spotify.
 *
 * - Recherche : le catalogue répond tout de suite (search_catalog). Si l'artiste n'y est pas, la
 *   recherche complète (MusicBrainz, Wikidata, Spotify : voir musicbrainz.ts) prend le relais. Les
 *   artistes qu'elle trouve sont proposés au catalogue (suggestArtists) et y entrent au calcul suivant.
 * - Photos des cartes : toutes viennent du catalogue (catalog_photos, voir plus bas).
 */

type Row = {
  id: string
  name: string
  disambiguation: string | null
  country: string | null
  genre: Genre
  spotify_id: string | null
  spotify_url: string | null
  images: { url: string; width: number }[] | null
  hit?: number
}

const TIMEOUT_MS = 2500

/** « Fred again.. » → « fredagain » : même règle que la base (search_catalog) et scripts/catalog.mjs. */
export const catalogKey = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

const spotifyOf = (row: Pick<Row, 'name' | 'spotify_id' | 'spotify_url' | 'images'>): SpotifyArtist | undefined =>
  row.spotify_id
    ? {
        id: row.spotify_id,
        name: row.name,
        url: row.spotify_url ?? `https://open.spotify.com/artist/${row.spotify_id}`,
        images: row.images ?? [],
      }
    : undefined

export type CatalogResults = {
  results: MbArtist[]
  /** Un nom du catalogue est exactement ce qui est tapé, ou commence par là. */
  strong: boolean
}

const searches = new Map<string, CatalogResults>()

/**
 * Les artistes du catalogue pour ce qui est tapé (8 au plus, les plus proches d'abord).
 * null : catalogue injoignable ou pas configuré (on fait alors la recherche complète).
 */
export async function searchCatalog(input: string, signal?: AbortSignal): Promise<CatalogResults | null> {
  const typed = catalogKey(input)
  if (typed.length < 2) return { results: [], strong: false }
  const known = searches.get(typed)
  if (known) return known
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const rows = await callPublic<Row[]>('search_catalog', { q: typed }, signal ? AbortSignal.any([signal, timeout]) : timeout)
    if (!rows) return null
    const answer: CatalogResults = {
      results: rows.map((row) => {
        const spotify = spotifyOf(row)
        // Sans photo encore : pas retenu, sinon sa carte ne la demanderait jamais au relais.
        if (spotify?.images.length) rememberSpotify(spotify)
        return {
          id: row.id,
          name: row.name,
          disambiguation: row.disambiguation ?? undefined,
          country: row.country ?? undefined,
          genre: row.genre,
          secondary: false,
          spotify,
          fromCatalog: true,
        }
      }),
      strong: rows.some((row) => (row.hit ?? 0) >= 2),
    }
    searches.set(typed, answer)
    return answer
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}

// ---------- Le catalogue se remplit au fil des recherches ----------

/** Artistes déjà proposés pendant cette visite. */
const suggested = new Set<string>()

/**
 * Artistes trouvés par la recherche complète (MusicBrainz, Wikidata, Spotify) que le catalogue n'a pas :
 * proposés à la base (suggest_artists), avec leur photo Spotify. Le calcul quotidien les revérifie et
 * les ajoute au catalogue : la prochaine recherche de ce nom est immédiate, pour tout le monde, et leurs
 * cartes ont leur photo et leur rareté. Seulement les résultats principaux, avec un compte Spotify.
 */
export function suggestArtists(results: MbArtist[]) {
  const items = results
    .filter((a) => !a.fromCatalog && !a.secondary && a.spotify && !suggested.has(a.id))
    .slice(0, 10)
    .map((a) => ({
      id: a.id,
      name: a.name,
      spotify_id: a.spotify!.id,
      images: a.spotify!.images.slice(0, 4),
    }))
  if (items.length === 0) return
  items.forEach((i) => suggested.add(i.id))
  // Rien d'important si ça échoue : une prochaine recherche les reproposera.
  callPublic('suggest_artists', { items }, AbortSignal.timeout(8000)).catch(() => items.forEach((i) => suggested.delete(i.id)))
}

// ---------- Photos des cartes ----------

/*
 * Toutes les photos Spotify des cartes viennent de la base (catalogue, fonction catalog_photos) : les
 * tiennes, celles de l'Index, celles de tes amis, la fiche d'une carte et les vignettes des listes.
 * - Les cartes affichées en même temps sont demandées en une seule fois (une requête pour tout l'écran).
 * - Les réponses sont gardées sur le téléphone : à la visite suivante, les photos sont là tout de suite
 *   (et hors ligne). Elles sont redemandées une fois par jour (le catalogue change chaque jour).
 * - Le relais Spotify ne sert plus qu'aux artistes dont le catalogue n'a pas encore de photo (ajoutés
 *   aujourd'hui, ou photo pas encore récupérée par le calcul quotidien), par identifiant Spotify.
 */

const PHOTOS_KEY = 'rapdex-catalogue-photos-2'
/** Réponse gardée au plus 30 jours ; redemandée au bout d'un jour. */
const PHOTOS_MAX_AGE_MS = 30 * 24 * 3600 * 1000
const PHOTOS_REFRESH_MS = 24 * 3600 * 1000
const PHOTOS_MAX = 3000
/** Le temps de réunir les cartes d'un même écran avant de demander. */
const BATCH_DELAY_MS = 30
const BATCH_MAX = 500

/** a : l'artiste Spotify du catalogue (images peut-être vides), null : pas dans le catalogue. t : date. */
type StoredPhoto = { a: SpotifyArtist | null; t: number }
let photos: Record<string, StoredPhoto> = {}
try {
  localStorage.removeItem('rapdex-catalogue-photos') // ancienne version
  photos = JSON.parse(localStorage.getItem(PHOTOS_KEY) ?? '{}')
  const now = Date.now()
  for (const [id, entry] of Object.entries(photos)) {
    if (now - entry.t > PHOTOS_MAX_AGE_MS) delete photos[id]
    else if (entry.a?.images.length) rememberSpotify(entry.a)
  }
} catch {
  photos = {}
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
function savePhotos() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    const kept = Object.entries(photos).sort((x, y) => y[1].t - x[1].t).slice(0, PHOTOS_MAX)
    photos = Object.fromEntries(kept)
    try {
      localStorage.setItem(PHOTOS_KEY, JSON.stringify(photos))
    } catch {
      // Stockage plein ou interdit : la mémoire de la visite suffit.
    }
  }, 1000)
}

/** Identifiants à demander au prochain envoi, et ceux dont la réponse est en route. */
const queued = new Set<string>()
const inFlight = new Map<string, Promise<void>>()
let batch: { timer: ReturnType<typeof setTimeout>; done: Promise<void>; resolve: () => void } | null = null
/** Base injoignable ou pas configurée pendant cette visite : les cartes font sans (relais, Wikimedia). */
let unreachable = false

async function sendBatch() {
  const ids = [...queued]
  queued.clear()
  const current = batch!
  batch = null
  try {
    for (let i = 0; i < ids.length; i += BATCH_MAX) {
      const chunk = ids.slice(i, i + BATCH_MAX)
      const rows = await callPublic<Row[]>('catalog_photos', { ids: chunk }, AbortSignal.timeout(8000))
      if (!rows) {
        unreachable = true
        break
      }
      const t = Date.now()
      for (const id of chunk) photos[id] = { a: null, t }
      for (const row of rows) {
        const spotify = spotifyOf(row)
        if (!spotify) continue
        photos[row.id] = { a: spotify, t }
        // Sans photo encore : pas retenu, sinon la carte ne la demanderait jamais au relais.
        if (spotify.images.length) rememberSpotify(spotify)
      }
    }
    savePhotos()
  } catch {
    unreachable = true
  } finally {
    for (const id of ids) inFlight.delete(id)
    current.resolve()
  }
}

/** Demande la photo de ces artistes à la base (regroupés avec ceux du même écran). */
function request(ids: string[]): Promise<void> {
  const waits: Promise<void>[] = []
  for (const id of ids) {
    const running = inFlight.get(id)
    if (running) {
      waits.push(running)
      continue
    }
    if (!batch) {
      let resolve!: () => void
      const done = new Promise<void>((r) => (resolve = r))
      batch = { timer: setTimeout(() => void sendBatch(), BATCH_DELAY_MS), done, resolve }
    }
    queued.add(id)
    inFlight.set(id, batch.done)
    waits.push(batch.done)
  }
  return Promise.all(waits).then(() => {})
}

const fresh = (entry: StoredPhoto | undefined) => !!entry && Date.now() - entry.t < PHOTOS_REFRESH_MS

/**
 * Au démarrage (main.tsx) : les photos de tes cartes sont redemandées tout de suite à la base si elles
 * ont plus d'un jour, sans attendre que les cartes s'affichent.
 */
export function loadCatalogPhotos(cardIds: string[]) {
  if (unreachable) return
  const stale = cardIds.filter((id) => !fresh(photos[id]))
  if (stale.length) void request(stale)
}

/**
 * L'artiste Spotify d'une carte d'après la base.
 * undefined : réponse en attente ; null : pas dans le catalogue, ou base injoignable.
 * Le résultat peut ne pas avoir d'images (photo pas encore récupérée par le calcul quotidien).
 */
export function useCatalogArtist(id: string | undefined, wanted: boolean): SpotifyArtist | null | undefined {
  const entry = id ? photos[id] : undefined
  const [, setVersion] = useState(0)
  const needed = wanted && !!id && !unreachable && !fresh(entry)

  useEffect(() => {
    if (!needed || !id) return
    let alive = true
    void request([id]).then(() => alive && setVersion((v) => v + 1))
    return () => {
      alive = false
    }
  }, [id, needed])

  if (!wanted || !id) return null
  // Réponse un peu ancienne : affichée tout de suite, la nouvelle arrive en arrière-plan.
  if (entry) return entry.a
  return unreachable ? null : undefined
}

/**
 * La photo Spotify d'une carte : d'abord la base (catalogue), sinon le relais Spotify (par identifiant
 * Spotify, ou par nom si `byName`), sauf si `relay` est faux (longue liste : le relais a un petit quota).
 * undefined : réponse en attente.
 */
export function useCardSpotify(
  artist: { id?: string; name: string; spotifyId?: string },
  wanted: boolean,
  byName = true,
  relay = true,
): SpotifyArtist | null | undefined {
  const fromCatalog = useCatalogArtist(artist.id, wanted)
  const hasPhoto = !!fromCatalog?.images.length
  // Identifiant Spotify : celui de la carte, sinon celui que la base connaît.
  const spotifyId = artist.spotifyId ?? fromCatalog?.id
  const relayWanted = relay && wanted && fromCatalog !== undefined && !hasPhoto && (byName || spotifyId !== undefined)
  const fromRelay = useSpotifyArtist(artist.name, spotifyId, relayWanted)
  if (!wanted) return null
  if (fromCatalog === undefined) return undefined
  if (hasPhoto || !relay) return fromCatalog
  return fromRelay
}
