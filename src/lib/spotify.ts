import { useEffect, useState } from 'react'

/**
 * Photo Spotify, en dernier recours : seulement pour les artistes sans ta photo du concert
 * ni photo Wikimedia (souvent les rappeurs récents).
 *
 * Passe par le relais RapDex (dossier worker/, Cloudflare Workers) qui garde la clé secrète.
 * Règles Spotify suivies pour limiter le risque :
 * - rien n'est gardé sur le téléphone : l'image est chargée depuis Spotify à chaque fois
 *   (pas de copie dans la carte, pas de cache hors ligne : voir vite.config.ts) ;
 * - l'image est montrée entière (sans recadrage ni dégradé par-dessus), avec le logo Spotify
 *   et un lien vers la page de l'artiste sur Spotify.
 */

export type SpotifyArtist = {
  /** Page de l'artiste sur Spotify (lien « Ouvrir sur Spotify »). */
  url: string
  /** Images de la plus grande à la plus petite. */
  images: { url: string; width: number }[]
}

const PROXY: string | undefined = import.meta.env.VITE_SPOTIFY_PROXY || undefined
const TIMEOUT_MS = 6000

/** Réponses déjà reçues pendant cette visite (pas gardées d'une visite à l'autre). */
const seen = new Map<string, Promise<SpotifyArtist | null>>()

export const spotifyEnabled = PROXY !== undefined

function lookup(name: string): Promise<SpotifyArtist | null> {
  const key = name.trim().toLowerCase()
  let pending = seen.get(key)
  if (!pending) {
    pending = (async () => {
      const response = await fetch(`${PROXY}/artist?name=${encodeURIComponent(name.trim())}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`relais Spotify : ${response.status}`)
      const data = await response.json()
      return data.found ? { url: data.url, images: data.images } : null
    })()
    // Erreur (hors ligne, relais en panne) : on oublie, la prochaine carte affichée réessaiera.
    pending.catch(() => seen.delete(key))
    seen.set(key, pending)
  }
  return pending
}

/**
 * L'artiste sur Spotify, pour une carte sans autre photo.
 * undefined : pas encore de réponse (ou pas demandé) ; null : rien de sûr sur Spotify.
 */
export function useSpotifyArtist(name: string, wanted: boolean): SpotifyArtist | null | undefined {
  const [result, setResult] = useState<{ name: string; artist: SpotifyArtist | null }>()
  useEffect(() => {
    if (!wanted || !spotifyEnabled) return
    let alive = true
    lookup(name).then(
      (artist) => alive && setResult({ name, artist }),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [name, wanted])
  return wanted && result?.name === name ? result.artist : undefined
}

/** srcset pour laisser le navigateur choisir la bonne taille (640, 320, 160 px). */
export const spotifySrcSet = (artist: SpotifyArtist) =>
  artist.images
    .filter((i) => i.width > 0)
    .map((i) => `${i.url} ${i.width}w`)
    .join(', ')
