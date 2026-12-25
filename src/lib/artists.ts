import { db, onLocalChange, type StoredArtist } from './db'
import { asGenre, type Genre } from './genre'
import type { MbArtist } from './musicbrainz'
import type { WikiPhoto } from './photo'
import type { Rarity } from './rarity'
import { simpleName } from './rules'
import type { SpotifyImage } from './spotify'
import { callPublic } from './supabase'

/**
 * Les artistes de RapDex : la table « artists » de la base (supabase/schema.sql), tenue à jour chaque nuit
 * par scripts/artists.mjs. C'est la seule liste : l'Index, la recherche, les raretés et les photos en
 * viennent. L'appli ne fait que trois choses avec elle :
 *
 * 1. en garder une copie sur le téléphone (refreshArtists) ;
 * 2. y chercher (searchIndex) ;
 * 3. proposer les artistes qui n'y sont pas (suggest) : le script de nuit les vérifie et les ajoute.
 */

type Row = {
  id: string
  name: string
  genre: Genre
  rarity: Rarity | null
  death: string | null
  spotify_id: string | null
  images: SpotifyImage[] | null
  photo: WikiPhoto | null
  listed: boolean
}

const TIMEOUT_MS = 2500

// ---------- 1. La copie sur le téléphone ----------

const STATE_KEY = 'rapdex-artistes'
/** Au bout d'une semaine, tout est relu, par sécurité ; sinon, seulement ce qui a changé. */
const FULL_REFRESH_MS = 7 * 24 * 3600 * 1000
/** Retour sur l'appli : au plus une fois par heure (la liste change la nuit). */
const VISIBLE_REFRESH_MS = 3600 * 1000

/** at : date donnée par la base, à lui redonner la prochaine fois ; full : dernière lecture complète. */
type State = { at: string; full: number }

function readState(): State | null {
  try {
    return JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null')
  } catch {
    return null
  }
}

/** L'artiste de la base, sans perdre ce que le téléphone sait déjà et qu'elle n'a pas encore. */
function toStored(row: Row, local: StoredArtist | undefined): StoredArtist {
  return {
    id: row.id,
    name: row.name,
    genre: asGenre(row.genre),
    rarity: row.rarity ?? local?.rarity,
    death: row.listed ? row.death : (row.death ?? local?.death),
    spotifyId: row.spotify_id ?? local?.spotifyId,
    images: row.images?.length ? row.images : (local?.images ?? []),
    photo: row.photo ?? local?.photo,
    listed: row.listed,
  }
}

async function store(rows: Row[]) {
  const local = await db.artists.bulkGet(rows.map((r) => r.id))
  await db.artists.bulkPut(rows.map((row, i) => toStored(row, local[i])))
}

async function loadIndex(state: State | null) {
  const answer = await callPublic<{ at: string; count: number; artists: Row[] }>(
    'artist_index',
    { since: state?.at ?? null },
    AbortSignal.timeout(20_000),
  )
  if (!answer) return
  const listed = await db.transaction('rw', db.artists, async () => {
    if (!state) {
      // Lecture complète : ceux qui n'y sont plus sortent de l'Index (leur carte, elle, reste).
      const now = new Set(answer.artists.map((a) => a.id))
      await db.artists.filter((a) => a.listed && !now.has(a.id)).modify({ listed: false })
    }
    await store(answer.artists)
    return db.artists.filter((a) => a.listed).count()
  })
  // Un artiste a quitté la base : la liste des changements ne le dit pas, le nombre si.
  if (state && listed !== answer.count) return loadIndex(null)
  localStorage.setItem(STATE_KEY, JSON.stringify({ at: answer.at, full: state?.full ?? Date.now() } satisfies State))
}

let running: Promise<void> | null = null
let lastRefresh = 0

/** Met à jour la copie. Base injoignable : on garde celle d'avant. */
export function refreshArtists(): Promise<void> {
  running ??= (async () => {
    try {
      const state = readState()
      const usable = state && Date.now() - state.full < FULL_REFRESH_MS && (await db.artists.count()) > 0
      await loadIndex(usable ? state : null)
      lastRefresh = Date.now()
      await refreshOwnArtists()
    } catch (err) {
      console.warn('Artistes :', err)
    } finally {
      running = null
    }
  })()
  return running
}

/** Artistes déjà demandés à la base pendant cette visite. */
const asked = new Set<string>()

/**
 * Tes cartes dont l'artiste n'est pas dans l'Index : leurs infos d'abord (carte venue d'un autre téléphone),
 * et ceux que la base ne connaît pas du tout lui sont proposés.
 */
export async function refreshOwnArtists() {
  const ids = (await db.cards.filter((c) => !c.deletedAt).primaryKeys()).filter((id) => !asked.has(id))
  const local = await db.artists.bulkGet(ids)
  // 500 par demande (limite de la base) ; le reste à la prochaine.
  const missing = ids.filter((_, i) => !local[i]?.listed).slice(0, 500)
  if (missing.length === 0) return
  const rows = await callPublic<Row[]>('artists_by_id', { ids: missing }, AbortSignal.timeout(8000))
  if (!rows) return
  missing.forEach((id) => asked.add(id))
  await store(rows)
  const known = new Set(rows.map((r) => r.id))
  suggest(local.filter((a): a is StoredArtist => !!a && missing.includes(a.id) && !known.has(a.id)))
}

/** Un artiste d'après la copie, sinon d'après la base (ajouté cette nuit) ; undefined : pas dans l'Index. */
export async function findListed(id: string): Promise<StoredArtist | undefined> {
  const local = await db.artists.get(id)
  if (local?.listed) return local
  try {
    const rows = await callPublic<Row[]>('artists_by_id', { ids: [id] }, AbortSignal.timeout(TIMEOUT_MS))
    if (!rows?.[0]?.listed) return undefined
    await store(rows)
    return db.artists.get(id)
  } catch {
    return undefined
  }
}

/** Démarre les mises à jour automatiques. Appelé une fois au lancement (main.tsx). */
export function startArtists() {
  // Réponses gardées par les anciennes versions de l'appli : plus lues par personne.
  for (const key of ['catalogue-photos', 'catalogue-photos-2', 'spotify-cartes', 'spotify-proprietaires', 'spotify-pause', 'rarity-formula']) {
    localStorage.removeItem(`rapdex-${key}`)
  }
  void refreshArtists()
  window.addEventListener('online', () => void refreshArtists())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRefresh > VISIBLE_REFRESH_MS) void refreshArtists()
  })
  // Carte ajoutée à l'instant : si l'artiste manque à la base, il lui est proposé.
  onLocalChange(() => void refreshOwnArtists().catch(() => {}))
}

// ---------- 2. Recherche ----------

type Found = Omit<Row, 'rarity' | 'death' | 'photo' | 'listed'> & {
  disambiguation: string | null
  country: string | null
  hit: number
}

export type IndexResults = {
  results: MbArtist[]
  /** Un nom de la base est exactement ce qui est tapé, ou commence par là. */
  strong: boolean
}

const searches = new Map<string, IndexResults>()

/**
 * Les artistes de la base pour ce qui est tapé (8 au plus, les plus proches d'abord).
 * null : base injoignable ou pas configurée (on fait alors la recherche complète).
 */
export async function searchIndex(input: string, signal?: AbortSignal): Promise<IndexResults | null> {
  const typed = simpleName(input)
  if (typed.length < 2) return { results: [], strong: false }
  const known = searches.get(typed)
  if (known) return known
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const rows = await callPublic<Found[]>('search_catalog', { q: typed }, signal ? AbortSignal.any([signal, timeout]) : timeout)
    if (!rows) return null
    const answer: IndexResults = {
      results: rows.map((row) => ({
        id: row.id,
        name: row.name,
        disambiguation: row.disambiguation ?? undefined,
        country: row.country ?? undefined,
        genre: asGenre(row.genre),
        secondary: false,
        spotify: row.spotify_id ? { id: row.spotify_id, name: row.name, images: row.images ?? [] } : undefined,
        fromIndex: true,
      })),
      strong: rows.some((row) => row.hit >= 2),
    }
    searches.set(typed, answer)
    return answer
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}

// ---------- 3. Proposer un artiste ----------

/** Artistes déjà proposés pendant cette visite. */
const suggested = new Set<string>()

/** Propose ces artistes à la base (suggest_artists, 10 par appel). Raté : une prochaine fois. */
function suggest(artists: Pick<StoredArtist, 'id' | 'name' | 'genre' | 'spotifyId' | 'images'>[]) {
  const items = artists
    .filter((a) => !suggested.has(a.id))
    .map((a) => ({ id: a.id, name: a.name, genre: a.genre, spotify_id: a.spotifyId, images: a.images.slice(0, 4) }))
  for (let i = 0; i < items.length; i += 10) {
    const batch = items.slice(i, i + 10)
    batch.forEach((a) => suggested.add(a.id))
    callPublic('suggest_artists', { items: batch }, AbortSignal.timeout(8000)).catch(() =>
      batch.forEach((a) => suggested.delete(a.id)),
    )
  }
}

/** Résultats de la recherche complète que la base n'a pas : les principaux, avec un compte Spotify. */
export const suggestResults = (results: MbArtist[]) =>
  suggest(
    results
      .filter((a) => !a.fromIndex && !a.secondary && a.spotify)
      .slice(0, 10)
      .map((a) => ({ ...a, spotifyId: a.spotify!.id, images: a.spotify!.images })),
  )
