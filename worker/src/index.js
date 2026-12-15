/**
 * Relais Spotify de RapDex (Cloudflare Workers, gratuit).
 *
 * Le site ne peut pas garder la clé secrète Spotify (tout le monde pourrait la lire) : ce petit
 * serveur la garde, demande un jeton « app seule » à Spotify et ne renvoie que le strict nécessaire
 * pour afficher une photo d'artiste : le lien de sa page Spotify et ses images.
 *
 * GET /search?q=wer      → { artists: [{ id, name, url, images }] }  (10 au plus, les plus écoutés d'abord)
 * GET /artist?id=…        → { found: true, id, name, url, images } ou { found: false }
 * GET /artist?name=Jul    → pareil, seulement si un artiste Spotify a exactement ce nom
 * images : [{ url, width }], de la plus grande à la plus petite.
 * GET /size?name=…&spotify=… → { fans, missing?, releases? } : taille de l'artiste, pour écarter les
 *   tout petits comptes et les comptes sans musique (src/lib/eligibility.ts).
 *   fans : fans Deezer du compte le plus suivi qui porte exactement ce nom (API Deezer, gratuite et
 *   sans clé) ; null avec missing: true si Deezer n'a aucun compte de ce nom, null seul si Deezer ne
 *   répond pas. releases : albums et singles sur Spotify (seulement avec `spotify`), null si Spotify
 *   ne répond pas.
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

/**
 * Spotify limite le nombre d'appels (429 « QUOTA_EXCEEDED », parfois pendant des heures).
 * Pendant ce temps, on ne l'appelle plus du tout : insister prolonge la punition.
 * Deux compteurs : la recherche (aussi utilisée pour /artist?name) et la fiche d'un artiste.
 */
const pausedUntil = { search: 0, artist: 0 }

class QuotaError extends Error {}

async function spotifyGet(url, env, kind) {
  let response = await fetch(url, { headers: { Authorization: `Bearer ${await getToken(env)}` } })
  if (response.status === 401) {
    token = null
    response = await fetch(url, { headers: { Authorization: `Bearer ${await getToken(env)}` } })
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get('Retry-After')) || 60
    pausedUntil[kind] = Date.now() + seconds * 1000
    throw new QuotaError(`Spotify limite les appels (${kind}, ${seconds} s)`)
  }
  if (response.status === 404 || response.status === 400) return null
  if (!response.ok) throw new Error(`Spotify a refusé (${response.status})`)
  return response.json()
}

/** Le strict nécessaire d'un artiste Spotify. */
const slim = (a) => ({
  id: a.id,
  name: a.name,
  url: a.external_urls?.spotify ?? `https://open.spotify.com/artist/${a.id}`,
  images: (a.images ?? []).map((i) => ({ url: i.url, width: i.width ?? 0 })),
})

/** Recherche Spotify (10 artistes au plus, classés par Spotify : les plus écoutés d'abord). */
async function searchArtists(q, env) {
  const data = await spotifyGet(
    `https://api.spotify.com/v1/search?type=artist&limit=10&market=FR&q=${encodeURIComponent(q)}`,
    env,
    'search',
  )
  return (data?.artists?.items ?? []).map(slim)
}

/** Un artiste par son identifiant Spotify (carte ajoutée depuis la recherche). */
async function artistById(id, env) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return { found: false }
  const data = await spotifyGet(`https://api.spotify.com/v1/artists/${id}`, env, 'artist')
  return data?.id ? { found: true, ...slim(data) } : { found: false }
}

/** Un artiste par son nom exact (anciennes cartes, sans identifiant Spotify). */
async function artistByName(name, env) {
  // Seulement le même nom : mieux vaut pas de photo qu'une photo de quelqu'un d'autre.
  // Spotify classe par popularité : le premier homonyme est en général celui qu'on va voir en concert.
  const match = (await searchArtists(name, env)).find((a) => fold(a.name) === fold(name) && a.images.length)
  return match ? { found: true, ...match } : { found: false }
}

/** Albums et singles d'un artiste Spotify (pas les featurings) ; null si Spotify ne répond pas. */
async function releaseCount(id, env) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return 0
  if (pausedUntil.artist > Date.now()) return null
  try {
    const data = await spotifyGet(
      `https://api.spotify.com/v1/artists/${id}/albums?include_groups=album,single&limit=1`,
      env,
      'artist',
    )
    if (!data) return 0
    return Number.isFinite(data.total) ? data.total : (data.items ?? []).length
  } catch (err) {
    console.error(err)
    return null
  }
}

/**
 * Fans Deezer du compte le plus suivi qui porte exactement ce nom (« Dua Lipa » : la vraie, pas un
 * homonyme à 50 fans). { fans: null, missing: true } : aucun compte de ce nom ; null : Deezer muet.
 * Deezer répond 200 même en cas d'erreur, avec { error: { code } }.
 */
async function deezerFans(name) {
  if (!name) return { fans: null, missing: true }
  try {
    const response = await fetch(`https://api.deezer.com/search/artist?limit=25&q=${encodeURIComponent(name)}`)
    if (!response.ok) throw new Error(`Deezer a refusé (${response.status})`)
    const data = await response.json()
    if (data.error) throw new Error(`Deezer : ${data.error.message ?? data.error.type}`)
    const same = (data.data ?? []).filter((a) => fold(a.name) === fold(name))
    if (same.length === 0) return { fans: null, missing: true }
    return { fans: Math.max(...same.map((a) => Number(a.nb_fan) || 0)) }
  } catch (err) {
    console.error(err)
    return null
  }
}

async function artistSize(name, spotify, env) {
  const [deezer, releases] = await Promise.all([
    deezerFans(name),
    spotify ? releaseCount(spotify, env) : Promise.resolve(undefined),
  ])
  return { ...(deezer ?? { fans: null }), ...(releases !== undefined ? { releases } : {}) }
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
    const id = (url.searchParams.get('id') ?? '').trim()
    const name = (url.searchParams.get('name') ?? '').trim().slice(0, 100)
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100)
    let key
    let run
    let kind

    // Taille d'un artiste : pas d'attente globale (Deezer n'a rien à voir avec le quota Spotify).
    if (request.method === 'GET' && url.pathname === '/size' && name) {
      const spotify = (url.searchParams.get('spotify') ?? '').trim()
      const sizeKey = `size:${fold(name)}:${spotify}`
      const saved = memory.get(sizeKey)
      if (saved && Date.now() - saved.at < MAX_AGE * 1000) return json(saved.body, 200, origin, MAX_AGE)
      const body = await artistSize(name, spotify, env)
      // Réponse incomplète (Deezer ou Spotify muet) : pas gardée.
      const complete = (body.fans !== null || body.missing) && body.releases !== null
      if (memory.size > 2000) memory.clear()
      if (complete) memory.set(sizeKey, { at: Date.now(), body })
      return json(body, 200, origin, complete ? MAX_AGE : 0)
    }

    if (request.method === 'GET' && url.pathname === '/artist' && id) {
      key = `id:${id}`
      kind = 'artist'
      run = () => artistById(id, env)
    } else if (request.method === 'GET' && url.pathname === '/artist' && name) {
      key = `name:${fold(name)}`
      kind = 'search'
      run = () => artistByName(name, env)
    } else if (request.method === 'GET' && url.pathname === '/search' && q) {
      key = `q:${fold(q)}`
      kind = 'search'
      run = async () => ({ artists: await searchArtists(q, env) })
    } else {
      return json({ error: 'demande inconnue' }, 404, origin)
    }

    const saved = memory.get(key)
    if (saved && Date.now() - saved.at < MAX_AGE * 1000) return json(saved.body, 200, origin, MAX_AGE)

    // Spotify nous a demandé d'attendre : on répond tout de suite, sans l'appeler.
    const wait = Math.ceil((pausedUntil[kind] - Date.now()) / 1000)
    if (wait > 0) return json({ error: 'quota', retryAfter: wait }, 429, origin)

    try {
      const body = await run()
      if (memory.size > 2000) memory.clear()
      memory.set(key, { at: Date.now(), body })
      return json(body, 200, origin, MAX_AGE)
    } catch (err) {
      console.error(err)
      if (err instanceof QuotaError) {
        return json({ error: 'quota', retryAfter: Math.ceil((pausedUntil[kind] - Date.now()) / 1000) }, 429, origin)
      }
      return json({ error: 'Spotify ne répond pas' }, 502, origin)
    }
  },
}
