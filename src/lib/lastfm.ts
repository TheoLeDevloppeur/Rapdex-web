import type { LastfmMatch } from './searchRanking'

/**
 * Popularité Last.fm pour trier la recherche, via le relais /api/lastfm (Netlify en ligne,
 * serveur de développement sur ton PC) : la clé API n'arrive jamais dans le navigateur.
 *
 * Tout est facultatif : sans clé, sans relais ou sans réseau, on renvoie null et la recherche
 * marche quand même (triée par l'estimation de notoriété).
 */

/** Passe à false si le relais répond qu'il n'a pas de clé : on arrête de l'appeler. */
let available = true
const cache = new Map<string, LastfmMatch[]>()

export async function searchLastfm(input: string, signal?: AbortSignal): Promise<LastfmMatch[] | null> {
  if (!available) return null
  const key = input.trim().toLowerCase()
  const cached = cache.get(key)
  if (cached) return cached

  try {
    const response = await fetch(`/api/lastfm?query=${encodeURIComponent(input.trim())}`, {
      signal,
      headers: { Accept: 'application/json' },
    })
    const json = response.headers.get('content-type')?.includes('json')
    // 501 : pas de clé configurée ; 404 ou page HTML : pas de relais ici.
    if (response.status === 501 || response.status === 404 || !json) {
      available = false
      return null
    }
    if (!response.ok) return null
    const data = (await response.json()) as { artists?: LastfmMatch[] }
    const artists = data.artists ?? []
    cache.set(key, artists)
    return artists
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}
