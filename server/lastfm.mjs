/**
 * Recherche d'artistes sur Last.fm, côté serveur (la clé API ne doit jamais arriver dans le navigateur).
 * Utilisé par le relais Netlify (netlify/functions/lastfm.mjs) et par le serveur de développement
 * (vite.config.ts), à l'adresse /api/lastfm?query=…
 *
 * Renvoie, pour chaque artiste trouvé : son nom, son MBID (s'il est connu de Last.fm) et son nombre
 * d'auditeurs, qui sert à trier les résultats de la recherche par popularité.
 * Doc : https://www.last.fm/api/show/artist.search
 */

const API = 'https://ws.audioscrobbler.com/2.0/'

/** Codes d'erreur Last.fm → statut HTTP du relais. */
const ERRORS = {
  10: 500, // clé invalide
  26: 500, // clé suspendue
  29: 503, // trop de requêtes
}

/**
 * @param {string} query
 * @param {string} apiKey
 * @returns {Promise<{ name: string, mbid: string | null, listeners: number }[]>}
 */
export async function lastfmSearch(query, apiKey) {
  const url = `${API}?method=artist.search&format=json&limit=30&artist=${encodeURIComponent(query)}&api_key=${apiKey}`
  const response = await fetch(url, { headers: { 'User-Agent': 'RapDex/1.0', Accept: 'application/json' } })
  if (!response.ok) {
    throw Object.assign(new Error(`Last.fm a répondu ${response.status}`), { status: response.status === 429 ? 503 : 502 })
  }
  const data = await response.json()
  if (data.error) {
    throw Object.assign(new Error(`Last.fm : ${data.message ?? data.error}`), { status: ERRORS[data.error] ?? 502 })
  }
  const artists = data.results?.artistmatches?.artist ?? []
  return artists.map((a) => ({ name: a.name, mbid: a.mbid || null, listeners: Number(a.listeners) || 0 }))
}

/**
 * Traite une requête /api/lastfm?query=… et renvoie { status, body }.
 * 501 si la clé n'est pas configurée : l'appli trie alors sans la popularité.
 *
 * @param {URL} url
 * @param {string | undefined} apiKey
 * @returns {Promise<{ status: number, body: unknown }>}
 */
export async function handleLastfm(url, apiKey) {
  const query = url.searchParams.get('query')?.trim()
  if (!query || query.length > 100) return { status: 400, body: { error: 'Paramètre query manquant ou trop long.' } }
  if (!apiKey) return { status: 501, body: { error: 'LASTFM_API_KEY manquante.' } }
  try {
    return { status: 200, body: { artists: await lastfmSearch(query, apiKey) } }
  } catch (err) {
    return { status: err.status ?? 502, body: { error: err.message } }
  }
}
