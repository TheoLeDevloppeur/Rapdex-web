/**
 * Relais Spotify de RapDex (Cloudflare Workers, gratuit).
 *
 * Le site ne peut pas garder la clé secrète Spotify (tout le monde pourrait la lire) : ce petit
 * serveur la garde, demande un jeton « app seule » à Spotify et ne renvoie que le strict nécessaire
 * pour afficher une photo d'artiste : le lien de sa page Spotify et ses images.
 *
 * GET /artist?name=Werenoi
 *   → { found: true, name, url, images: [{ url, width }] }   (images de la plus grande à la plus petite)
 *   → { found: false }                                        (pas d'artiste Spotify avec exactement ce nom)
 *
 * Ne répond qu'au site RapDex (en ligne et en local). Secrets : SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET
 * (`npx wrangler secret put …` en ligne, fichier .dev.vars en local).
 */

const ALLOWED_ORIGINS = new Set([
  'https://theoledevloppeur.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
])

/** Une réponse est gardée 1 jour (navigateur et mémoire du relais) : peu d'appels à Spotify, données fraîches. */
const MAX_AGE = 24 * 3600
const memory = new Map()

let token = null
let tokenExpiresAt = 0

async function getToken(env) {
  if (token && Date.now() < tokenExpiresAt) return token
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`)}`,
    },
    body: 'grant_type=client_credentials',
  })
  if (!response.ok) throw new Error(`jeton Spotify refusé (${response.status})`)
  const data = await response.json()
  token = data.access_token
  // On le renouvelle une minute avant qu'il expire.
  tokenExpiresAt = Date.now() + (data.expires_in - 60) * 1000
  return token
}

/** « Bu$hi » ↔ « BU$HI », « Angèle » ↔ « angele » : même nom une fois simplifié. */
const fold = (s) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}$]+/gu, ' ')
    .trim()

async function findArtist(name, env) {
  const url = `https://api.spotify.com/v1/search?type=artist&limit=10&market=FR&q=${encodeURIComponent(name)}`
  let response = await fetch(url, { headers: { Authorization: `Bearer ${await getToken(env)}` } })
  if (response.status === 401) {
    token = null
    response = await fetch(url, { headers: { Authorization: `Bearer ${await getToken(env)}` } })
  }
  if (!response.ok) throw new Error(`recherche Spotify refusée (${response.status})`)
  const items = (await response.json()).artists?.items ?? []
  // Seulement le même nom : mieux vaut pas de photo qu'une photo de quelqu'un d'autre.
  // Spotify classe par popularité : le premier homonyme est en général celui qu'on va voir en concert.
  const match = items.find((a) => fold(a.name) === fold(name) && a.images?.length)
  if (!match) return { found: false }
  return {
    found: true,
    name: match.name,
    url: match.external_urls?.spotify ?? `https://open.spotify.com/artist/${match.id}`,
    images: match.images.map((i) => ({ url: i.url, width: i.width ?? 0 })),
  }
}

function json(body, status, origin, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
    },
  })
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') ?? ''
    if (!ALLOWED_ORIGINS.has(origin)) return new Response('Réservé à RapDex', { status: 403 })
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET', Vary: 'Origin' },
      })
    }

    const url = new URL(request.url)
    if (request.method !== 'GET' || url.pathname !== '/artist') return json({ error: 'introuvable' }, 404, origin)
    const name = (url.searchParams.get('name') ?? '').trim().slice(0, 100)
    if (!name) return json({ error: 'nom manquant' }, 400, origin)

    const key = fold(name)
    const saved = memory.get(key)
    if (saved && Date.now() - saved.at < MAX_AGE * 1000) return json(saved.body, 200, origin, MAX_AGE)

    try {
      const body = await findArtist(name, env)
      if (memory.size > 2000) memory.clear()
      memory.set(key, { at: Date.now(), body })
      return json(body, 200, origin, MAX_AGE)
    } catch (err) {
      console.error(err)
      return json({ error: 'Spotify ne répond pas' }, 502, origin)
    }
  },
}
