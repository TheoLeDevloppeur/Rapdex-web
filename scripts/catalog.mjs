#!/usr/bin/env node
/**
 * Catalogue des artistes RapDex — lancé chaque jour juste après le calcul de rareté
 * (GitHub Actions : .github/workflows/rarity.yml).
 *
 * Remplit la table Supabase « artists » (supabase/schema.sql) : tous les artistes qui peuvent avoir une
 * carte, avec leur nom, leurs autres noms, leur genre, leur pays et leur photo Spotify. La recherche de
 * l'appli la consulte d'abord (réponse immédiate), et les cartes y prennent leur photo.
 *
 * Artistes du catalogue : ceux de public/rarity.json (la liste de départ et les artistes des joueurs,
 * déjà triés par le calcul de rareté : musiciens, pas partis avant 2000), présents sur Spotify et avec
 * au moins 30 fans Deezer (même règle que src/lib/eligibility.ts).
 *
 * Sources :
 * - MusicBrainz (une fiche par artiste, relue tous les 90 jours) : autres noms, description, pays,
 *   mots-clés (genre), lien Spotify ;
 * - collections des joueurs (fonction collected_artists) : genre choisi et identifiant Spotify ;
 * - relais Spotify RapDex (worker/) : identifiant Spotify par le nom si MusicBrainz n'en a pas, et
 *   photos (relues chaque semaine).
 * Ce qui a été trouvé est gardé dans scripts/catalog.json : le calcul du jour ne refait que le nouveau.
 *
 * Variables d'environnement (lues aussi dans .env.local avec npm run catalog) :
 *   VITE_SUPABASE_URL      adresse du projet Supabase
 *   SUPABASE_SECRET_KEY    clé secrète Supabase (sb_secret_… ou l'ancienne service_role) : écrit le
 *                          catalogue. Jamais dans le site ni sur GitHub en clair (secret GitHub).
 *   VITE_SPOTIFY_PROXY     adresse du relais Spotify (https://rapdex-spotify….workers.dev)
 *   VITE_SUPABASE_PUBLISHABLE_KEY (pour collected_artists) et RAPDEX_CONTACT (optionnel)
 *
 * Options :
 *   --dry-run   tout calculer et remplir catalog.json, sans écrire dans Supabase
 */
import { readFile, writeFile } from 'node:fs/promises'

const RARITY_FILE = 'public/rarity.json'
const ARTISTS_FILE = 'scripts/artists.json'
const CACHE_FILE = 'scripts/catalog.json'

/** Même seuil que src/lib/eligibility.ts (MIN_FANS). */
const MIN_FANS = 30
const MB_MAX_AGE_MS = 90 * 24 * 3600 * 1000
/** Photos Spotify relues tous les 30 jours (elles changent rarement). */
const IMAGES_MAX_AGE_MS = 30 * 24 * 3600 * 1000
/**
 * Appels au relais Spotify par calcul, au plus. Spotify limite très vite les petites apps (en décembre
 * 2026, ~170 appels en 3 minutes l'ont mis en pause 18 h, pour l'appli aussi) : le catalogue se remplit
 * donc sur plusieurs jours, sans jamais gêner l'appli.
 */
const MAX_SPOTIFY_CALLS = 40
/** Le relais ne répond qu'au site RapDex : on se présente comme lui. */
const SITE_ORIGIN = 'https://theoledevloppeur.github.io'

const dryRun = process.argv.includes('--dry-run')
const contact = process.env.RAPDEX_CONTACT?.trim()
const USER_AGENT = contact ? `RapDex/1.0 ( ${contact} )` : 'RapDex/1.0 (catalog script, hobby project)'
const SUPABASE_URL = process.env.VITE_SUPABASE_URL?.trim()
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY?.trim()
const PUBLIC_KEY = (process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY)?.trim()
const PROXY = process.env.VITE_SPOTIFY_PROXY?.trim().replace(/\/$/, '')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const readText = async (path) => (await readFile(path, 'utf8')).replace(/^﻿/, '')
const isMbid = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
const old = (date, maxAge) => !date || Date.now() - Date.parse(date) > maxAge

/** « Angèle » → « angele », « Fred again.. » → « fredagain » (même règle que search_catalog et src/lib/catalog.ts). */
const key = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

function throttle(gapMs) {
  let next = 0
  return async () => {
    const now = Date.now()
    const at = Math.max(now, next)
    next = at + gapMs
    await sleep(at - now)
  }
}
const waitMusicBrainz = throttle(1100)
const waitSpotify = throttle(3000)
let spotifyCalls = 0

async function getJson(url, { wait, headers = {} }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await wait()
    let response
    try {
      response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers } })
    } catch {
      // Connexion coupée (MusicBrainz ferme parfois la porte quand il est débordé) : on attend et on réessaie.
      await sleep(5000 * (attempt + 1))
      continue
    }
    if (response.status === 429 || response.status === 503) {
      await sleep(5000 * (attempt + 1))
      continue
    }
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`${response.status} — ${new URL(url).host}`)
    return response.json()
  }
  throw new Error(`Toujours refusé après 4 essais : ${new URL(url).host}`)
}

// ---------- Genre (même règle que guessGenre dans src/lib/musicbrainz.ts) ----------

const RAP = /\b(rap|rapper|rappeur|rappeuse|hip[ -]?hop|trap|drill|grime)\b/i
const RAP_STRONG = /\b(rap|rapper|rappeur|rappeuse|hip[ -]?hop|mc)\b/i
const DJ = /\b(dj|electronic|electro|house|techno|edm|dance|trance|dubstep|drum and bass|producer)\b/i

function guessGenre({ name, disambiguation, tags }) {
  const text = disambiguation ?? ''
  if (/^dj\b/i.test(name)) return 'dj'
  if (RAP_STRONG.test(text)) return 'rap'
  if (DJ.test(text)) return 'dj'
  if (RAP.test(text)) return 'rap'
  for (const tag of [...(tags ?? [])].sort((a, b) => b.count - a.count)) {
    if (RAP.test(tag.name)) return 'rap'
    if (DJ.test(tag.name)) return 'dj'
  }
  return 'chant'
}

// ---------- Sources ----------

/** Fiche MusicBrainz : autres noms, description, pays, mots-clés, lien Spotify. */
async function musicBrainzInfo(mbid) {
  const data = await getJson(`https://musicbrainz.org/ws/2/artist/${mbid}?fmt=json&inc=aliases+tags+url-rels`, {
    wait: waitMusicBrainz,
  })
  if (!data) return null
  let spotifyId = null
  for (const relation of data.relations ?? []) {
    const id = relation.url?.resource?.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?artist\/([A-Za-z0-9]+)/)?.[1]
    if (id) {
      spotifyId = id
      break
    }
  }
  return {
    mbName: data.name,
    aliases: [...new Set((data.aliases ?? []).map((a) => a.name).filter(Boolean))].slice(0, 20),
    disambiguation: data.disambiguation || null,
    country: data.country || null,
    tags: (data.tags ?? []).map((t) => ({ name: t.name, count: t.count ?? 0 })).slice(0, 20),
    mbSpotifyId: spotifyId,
  }
}

async function relay(path) {
  if (!PROXY) throw new Error('VITE_SPOTIFY_PROXY manquante')
  if (spotifyCalls >= MAX_SPOTIFY_CALLS) throw new Error('assez d’appels Spotify pour aujourd’hui')
  spotifyCalls++
  await waitSpotify()
  const response = await fetch(`${PROXY}${path}`, { headers: { Origin: SITE_ORIGIN, 'User-Agent': USER_AGENT } })
  // Spotify limite les appels : on s'arrête tout de suite pour ne pas prolonger la pause (l'appli
  // utilise le même relais). La suite au prochain calcul.
  if (response.status === 429) throw new Error('Spotify en pause, la suite au prochain calcul')
  if (!response.ok) throw new Error(`relais Spotify : ${response.status}`)
  return response.json()
}

/** Artistes des collections des joueurs : { artist_id, name, genre, spotify_id }. */
async function collectedArtists() {
  if (!SUPABASE_URL || !PUBLIC_KEY) return []
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/collected_artists`, {
      method: 'POST',
      headers: { apikey: PUBLIC_KEY, 'Content-Type': 'application/json' },
      body: '{}',
    })
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
    const rows = await response.json()
    return Array.isArray(rows) ? rows : []
  } catch (err) {
    console.log(`  ! Supabase (collections) : ${err.message}`)
    return []
  }
}

/** Envoie les lignes du catalogue (par paquets de 200 ; une ligne existante est mise à jour). */
async function upsert(rows) {
  for (let i = 0; i < rows.length; i += 200) {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/artists?on_conflict=id`, {
      method: 'POST',
      headers: {
        apikey: SECRET_KEY,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(rows.slice(i, i + 200)),
    })
    if (!response.ok) throw new Error(`Supabase : ${response.status} ${await response.text()}`)
  }
}

/** Efface ces artistes du catalogue. */
async function remove(ids) {
  const list = ids.map((id) => `"${id.replace(/"/g, '')}"`).join(',')
  const response = await fetch(`${SUPABASE_URL}/rest/v1/artists?id=in.(${encodeURIComponent(list)})`, {
    method: 'DELETE',
    headers: { apikey: SECRET_KEY, Prefer: 'return=minimal' },
  })
  if (!response.ok) throw new Error(`Supabase : ${response.status} ${await response.text()}`)
}

// ---------- Programme principal ----------

async function main() {
  if (!dryRun && (!SUPABASE_URL || !SECRET_KEY)) {
    throw new Error('VITE_SUPABASE_URL ou SUPABASE_SECRET_KEY manquante (voir .env.example).')
  }
  const rarity = JSON.parse(await readText(RARITY_FILE))
  const ids = Object.keys(rarity).filter((id) => !id.startsWith('$'))
  const measured = JSON.parse(await readText(ARTISTS_FILE))
  /** Mesures du calcul de rareté, par MBID : nom suivi, fans Deezer. */
  const byMbid = new Map()
  for (const [name, entry] of Object.entries(measured)) {
    if (entry.mbid && !byMbid.has(entry.mbid)) byMbid.set(entry.mbid, { name: name.replace(/ \[[0-9a-f]{8}\]$/, ''), ...entry })
  }
  const players = new Map((await collectedArtists()).map((c) => [c.artist_id, c]))

  /** @type {Record<string, any>} */
  let cache = {}
  try {
    cache = JSON.parse(await readText(CACHE_FILE))
  } catch {
    // Premier lancement.
  }
  const save = () =>
    writeFile(CACHE_FILE, JSON.stringify(Object.fromEntries(Object.entries(cache).sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n')

  console.log(`Catalogue : ${ids.length} artistes dans ${RARITY_FILE}, ${players.size} dans les collections.`)
  let spotifyDown = false
  let mbFailures = 0
  for (const id of ids) {
    const entry = (cache[id] ??= {})
    const player = players.get(id)
    const mine = byMbid.get(id)
    entry.name = player?.name ?? mine?.mbName ?? mine?.name ?? entry.name
    if (!entry.name) continue
    if (mine?.fans !== undefined) entry.fans = mine.fans
    if (player?.genre) entry.playerGenre = player.genre
    if (player?.spotify_id) entry.playerSpotifyId = player.spotify_id
    if (id.startsWith('spotify:')) entry.spotifyId = id.slice('spotify:'.length)

    // 1. Fiche MusicBrainz (autres noms, description, pays, lien Spotify)
    if (isMbid(id) && old(entry.mbAt, MB_MAX_AGE_MS) && mbFailures < 10) {
      try {
        const info = await musicBrainzInfo(id)
        if (info) Object.assign(entry, info)
        entry.mbAt = new Date().toISOString()
        mbFailures = 0
        await save()
      } catch (err) {
        console.log(`  ! ${entry.name} (MusicBrainz) : ${err.message}`)
        mbFailures++
      }
    }

    // 2. Identifiant Spotify : fiche MusicBrainz, carte d'un joueur, sinon le même nom sur Spotify
    entry.spotifyId ??= entry.mbSpotifyId ?? entry.playerSpotifyId
    if (!entry.spotifyId && !entry.spotifyByNameAt && !spotifyDown && PROXY) {
      try {
        const found = await relay(`/artist?name=${encodeURIComponent(entry.name)}`)
        entry.spotifyByNameAt = new Date().toISOString()
        if (found.found) Object.assign(entry, { spotifyId: found.id, spotifyUrl: found.url, images: found.images, imagesAt: entry.spotifyByNameAt })
        await save()
      } catch (err) {
        console.log(`  ! ${entry.name} (Spotify) : ${err.message}`)
        spotifyDown = /pause|assez/.test(err.message)
      }
    }

    // 3. Photos Spotify, relues chaque semaine
    if (entry.spotifyId && old(entry.imagesAt, IMAGES_MAX_AGE_MS) && !spotifyDown && PROXY) {
      try {
        const found = await relay(`/artist?id=${encodeURIComponent(entry.spotifyId)}`)
        if (found.found) Object.assign(entry, { spotifyUrl: found.url, images: found.images })
        entry.imagesAt = new Date().toISOString()
        await save()
      } catch (err) {
        console.log(`  ! ${entry.name} (photos Spotify) : ${err.message}`)
        spotifyDown = /pause|assez/.test(err.message)
      }
    }
  }
  await save()

  // 4. Lignes du catalogue : seulement les artistes sur Spotify, pas les tout petits comptes
  const seenAt = new Date().toISOString()
  let rows = []
  for (const id of ids) {
    const e = cache[id]
    if (!e?.name || !e.spotifyId) continue
    if (typeof e.fans === 'number' && e.fans > 0 && e.fans < MIN_FANS) continue
    const names = [e.name, e.mbName, ...(e.aliases ?? [])].filter(Boolean)
    const keys = [...new Set(names.map(key).filter((k) => k.length > 0))]
    rows.push({
      id,
      name: e.name,
      keys,
      search: keys.join(' '),
      disambiguation: e.disambiguation?.slice(0, 300) ?? null,
      country: e.country ?? null,
      genre: e.playerGenre ?? (id.startsWith('spotify:') && !e.disambiguation ? (/^dj\b/i.test(e.name) ? 'dj' : 'rap') : guessGenre(e)),
      spotify_id: e.spotifyId,
      spotify_url: e.spotifyUrl ?? `https://open.spotify.com/artist/${e.spotifyId}`,
      images: e.images ?? [],
      fans: typeof e.fans === 'number' ? e.fans : null,
      seen_at: seenAt,
    })
  }
  // Un compte Spotify n'appartient qu'à un artiste. Deux artistes du même nom avec le même compte (le
  // groupe italien « Future » avait reçu celui du rappeur par la carte d'un joueur) : il va à celui
  // dont la fiche MusicBrainz donne ce compte, sinon au plus suivi sur Deezer. L'autre sort du catalogue.
  const bySpotify = new Map()
  for (const row of rows) bySpotify.set(row.spotify_id, [...(bySpotify.get(row.spotify_id) ?? []), row])
  const dropped = new Set()
  for (const [spotifyId, same] of bySpotify) {
    if (same.length < 2) continue
    const linked = (row) => cache[row.id].mbSpotifyId === spotifyId || row.id === `spotify:${spotifyId}`
    const [keep] = [...same].sort((a, b) => Number(linked(b)) - Number(linked(a)) || (b.fans ?? 0) - (a.fans ?? 0))
    for (const row of same) if (row !== keep) dropped.add(row.id)
    console.log(`  Compte Spotify ${spotifyId} : gardé pour ${keep.name} [${keep.id.slice(0, 8)}], retiré de ${same.length - 1} homonyme(s).`)
  }
  rows = rows.filter((row) => !dropped.has(row.id))

  const withPhoto = rows.filter((r) => r.images.length > 0).length
  console.log(`${rows.length} artistes au catalogue (${withPhoto} avec photo Spotify), ${ids.length - rows.length} sans Spotify connu.`)
  if (dryRun) return console.log('Essai : rien envoyé à Supabase.')
  await upsert(rows)
  // Homonymes retirés : effacés tout de suite (sinon ils resteraient visibles 10 jours).
  if (dropped.size > 0) await remove([...dropped])
  console.log('Catalogue envoyé à Supabase.')
}

main().catch((err) => {
  console.error(`\nErreur : ${err.message}`)
  process.exit(1)
})
