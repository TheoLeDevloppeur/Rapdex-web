import type { Genre } from './genre'
import type { MbArtist } from './musicbrainz'
import { rememberSpotify, type SpotifyArtist } from './spotify'
import { callPublic } from './supabase'

/**
 * Catalogue des artistes (table Supabase « artists », rempli chaque jour par scripts/catalog.mjs) :
 * tous les artistes qui peuvent avoir une carte, avec leur photo Spotify.
 *
 * - Recherche : le catalogue répond tout de suite (search_catalog). Si l'artiste n'y est pas, la
 *   recherche complète (MusicBrainz, Wikidata, Spotify : voir musicbrainz.ts) prend le relais. Un artiste
 *   ajouté depuis la recherche complète entre dans le catalogue au calcul du lendemain.
 * - Photos des cartes : celles du catalogue (catalog_photos), gardées 7 jours sur le téléphone ; la
 *   carte n'a plus besoin d'appeler le relais Spotify.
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
        if (spotify) rememberSpotify(spotify)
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

// ---------- Photos des cartes ----------

const PHOTOS_KEY = 'rapdex-catalogue-photos'
const PHOTOS_MAX_AGE_MS = 7 * 24 * 3600 * 1000
/** Pas plus d'une mise à jour des photos par jour. */
const PHOTOS_REFRESH_MS = 24 * 3600 * 1000

type StoredPhotos = { at: number; artists: Record<string, SpotifyArtist> }

function readPhotos(): StoredPhotos | null {
  try {
    const data = JSON.parse(localStorage.getItem(PHOTOS_KEY) ?? 'null') as StoredPhotos | null
    return data && Date.now() - data.at < PHOTOS_MAX_AGE_MS ? data : null
  } catch {
    return null
  }
}

/**
 * Au démarrage (main.tsx), avant d'afficher les cartes : leurs photos Spotify gardées sur le téléphone.
 * Puis, une fois par jour au plus, les photos du catalogue pour ces cartes.
 */
export function loadCatalogPhotos(cardIds: string[]) {
  const stored = readPhotos()
  for (const artist of Object.values(stored?.artists ?? {})) rememberSpotify(artist)
  const missing = cardIds.some((id) => !stored?.artists[id])
  if (stored && !missing && Date.now() - stored.at < PHOTOS_REFRESH_MS) return
  void refreshPhotos(cardIds, stored)
}

async function refreshPhotos(cardIds: string[], stored: StoredPhotos | null) {
  if (cardIds.length === 0) return
  try {
    const rows = await callPublic<Row[]>('catalog_photos', { ids: cardIds.slice(0, 500) }, AbortSignal.timeout(8000))
    if (!rows) return
    const artists: Record<string, SpotifyArtist> = {}
    for (const row of rows) {
      const spotify = spotifyOf(row)
      if (!spotify) continue
      artists[row.id] = spotify
      rememberSpotify(spotify)
    }
    localStorage.setItem(PHOTOS_KEY, JSON.stringify({ at: Date.now(), artists: { ...stored?.artists, ...artists } }))
  } catch {
    // Hors ligne, catalogue pas encore créé : les cartes demandent leur photo au relais, comme avant.
  }
}
