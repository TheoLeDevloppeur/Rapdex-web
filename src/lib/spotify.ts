/**
 * Spotify, via le relais RapDex (dossier worker/, Cloudflare Workers) qui garde la clé secrète. Sert à la
 * recherche complète seulement (musicbrainz.ts) : Spotify classe les artistes par écoutes, il met le bon en
 * haut et donne sa photo. Les photos des cartes, elles, viennent de la base (artists.ts).
 */

/** Une photo Spotify ; les listes vont de la plus grande à la plus petite. */
export type SpotifyImage = { url: string; width: number }

export type SpotifyArtist = {
  id: string
  name: string
  images: SpotifyImage[]
}

const PROXY: string | undefined = import.meta.env.VITE_SPOTIFY_PROXY || undefined
const TIMEOUT_MS = 5000

const spotifyEnabled = PROXY !== undefined

// ---------- Pause quand Spotify limite les appels ----------

/**
 * Spotify limite les appels de l'app (parfois pendant des heures). Le relais répond alors 429 avec le temps
 * d'attente : on ne l'appelle plus pendant ce temps (même app fermée), et la recherche fait sans Spotify.
 */
const PAUSE_KEY = 'rapdex-spotify-pause-2'
/** Relais en panne (502, sans temps d'attente) : on laisse souffler une minute. */
const PAUSE_ON_ERROR_S = 60
/** Spotify demande parfois des heures, puis se débloque bien avant : on réessaie au plus tard après 1 h. */
const MAX_PAUSE_S = 3600

function pausedUntil() {
  try {
    return Number(localStorage.getItem(PAUSE_KEY)) || 0
  } catch {
    return 0
  }
}

function pause(seconds: number) {
  try {
    localStorage.setItem(PAUSE_KEY, String(Date.now() + Math.min(seconds, MAX_PAUSE_S) * 1000))
  } catch {
    // Stockage interdit : tant pis, on réessaiera.
  }
}

// ---------- Recherche ----------

/** Les artistes Spotify pour ce qui est tapé, les plus écoutés d'abord ; null si le relais ne répond pas. */
export async function searchSpotify(input: string, signal?: AbortSignal): Promise<SpotifyArtist[] | null> {
  if (!spotifyEnabled || pausedUntil() > Date.now()) return null
  // 2 lettres : trop vague pour Spotify, on économise un appel (Spotify limite leur nombre).
  if (input.trim().length < 3) return []
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const response = await fetch(`${PROXY}/search?q=${encodeURIComponent(input.trim())}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (response.status === 429) {
      const data = await response.json().catch(() => ({}))
      pause(Number(data.retryAfter) || PAUSE_ON_ERROR_S)
    } else if (response.status === 502) pause(PAUSE_ON_ERROR_S)
    if (!response.ok) return null
    return (await response.json()).artists ?? []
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

// ---------- Photos et lien ----------

/** Page de l'artiste sur Spotify. */
export const spotifyUrl = (id: string) => `https://open.spotify.com/artist/${id}`

/** srcset pour laisser le navigateur choisir la bonne taille (640, 320, 160 px). */
export const imageSrcSet = (images: SpotifyImage[]) =>
  images
    .filter((i) => i.width > 0)
    .map((i) => `${i.url} ${i.width}w`)
    .join(', ')

/** La plus petite image d'au moins `min` px de large (vignettes des listes). */
export function thumbOf(images: SpotifyImage[] | undefined, min = 120) {
  const fitting = images?.filter((i) => i.width >= min) ?? []
  return (fitting[fitting.length - 1] ?? images?.[0])?.url
}
