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
 * au moins 30 fans Deezer (même règle que src/lib/eligibility.ts). Plus, au fur et à mesure, ceux que la
 * recherche de l'appli a trouvés ailleurs (table artist_requests, voir takeRequests), revérifiés ici ;
 * scripts/rarity.mjs leur calcule ensuite une rareté.
 * Rareté : copiée de public/rarity.json, figée (la base garde la première donnée).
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
import { readdir, readFile, rename, writeFile } from 'node:fs/promises'

const RARITY_FILE = 'public/rarity.json'
const ARTISTS_FILE = 'scripts/artists.json'
const CACHE_FILE = 'scripts/catalog.json'
const FESTIVALS_DIR = 'src/data/festivals'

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

// ---------- Artistes proposés par l'appli (table artist_requests) ----------

/** Requête à la base avec la clé secrète. */
async function supabase(path, init = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SECRET_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal', ...init.headers },
  })
  if (!response.ok) throw new Error(`Supabase : ${response.status} ${await response.text()}`)
  return response.status === 204 ? null : response.json()
}

/** Artistes proposés au plus par calcul (MusicBrainz : ~1 s chacun ensuite). */
const MAX_REQUESTS = 150
/** Mort ou séparé avant cette année : même règle que src/lib/eligibility.ts et scripts/rarity.mjs. */
const OLDEST_YEAR = 2000
const waitDeezer = throttle(150)
const waitWikidata = throttle(1000)

/** Fans Deezer du compte le plus suivi qui porte exactement ce nom ; 0 si aucun ; null si Deezer muet. */
async function deezerFans(name) {
  try {
    const data = await getJson(`https://api.deezer.com/search/artist?limit=25&q=${encodeURIComponent(name)}`, { wait: waitDeezer })
    if (!data || data.error) return null
    const same = (data.data ?? []).filter((a) => key(a.name) === key(name))
    return same.length ? Math.max(...same.map((a) => Number(a.nb_fan) || 0)) : 0
  } catch {
    return null
  }
}

async function sparql(query) {
  const data = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, {
    wait: waitWikidata,
    headers: { Accept: 'application/sparql-results+json' },
  })
  return data?.results?.bindings ?? []
}

/** Description courte d'un non-musicien sans mot de musique : mêmes listes que scripts/rarity.mjs. */
const NOT_MUSIC =
  /\b(actor|actress|acteur|actrice|comedian|humou?rist|humoriste|politician|president|minister|king|queen|prince|princess|footballer|soccer|basketball|tennis|athlete|boxer|wrestler|racing driver|author|writer|novelist|poet|journalist|presenter|television|tv host|radio host|youtuber|vlogger|streamer|influencer|film director|filmmaker|screenwriter|painter|designer|philosopher|scientist|physicist|chef|model|businessman|businesswoman|entrepreneur|narrator|voice actor|activist|religious|priest|pope)\b/i
const MUSIC =
  /\b(singer|rapper|rap|musician|band|group|duo|trio|dj|producer|composer|songwriter|guitarist|pianist|drummer|bassist|vocalist|hip[ -]?hop|rock|pop|jazz|metal|soul|r&b|rnb|electro|electronic|techno|house|reggae|funk|orchestra|choir|mc|beatmaker|chanteur|chanteuse|rappeur|rappeuse|musicien|musicienne|groupe|music|musique)\b/i

/**
 * Verdict Wikidata de ces MBID : « not-music » ou « too-old » (même règle que l'appli) ; absent = rien
 * à redire (ou pas de fiche). Erreur si Wikidata ne répond pas.
 */
async function wikidataVerdicts(mbids) {
  const verdicts = new Map()
  for (let i = 0; i < mbids.length; i += 60) {
    const chunk = mbids.slice(i, i + 60)
    const rows = await sparql(`SELECT ?mbid ?music ?human ?jobs (MIN(?year) AS ?end) (SAMPLE(?d) AS ?desc) WHERE {
      VALUES ?mbid { ${chunk.map((m) => `"${m}"`).join(' ')} }
      ?item wdt:P434 ?mbid.
      BIND(EXISTS {
        { ?item wdt:P106/wdt:P279?/wdt:P279?/wdt:P279? ?root.
          VALUES ?root { wd:Q639669 wd:Q177220 wd:Q36834 wd:Q130857 wd:Q183945 wd:Q753110 wd:Q2252262
                         wd:Q488205 wd:Q822146 wd:Q158852 wd:Q1278335 } }
        UNION { ?item wdt:P31/wdt:P279?/wdt:P279?/wdt:P279? ?group. VALUES ?group { wd:Q2088357 wd:Q215380 } }
      } AS ?music)
      BIND(EXISTS { ?item wdt:P31 wd:Q5 } AS ?human)
      BIND(EXISTS { ?item wdt:P106 [] } AS ?jobs)
      OPTIONAL { ?item wdt:P570|wdt:P576 ?date. BIND(YEAR(?date) AS ?year) }
      OPTIONAL { ?item schema:description ?d FILTER(LANG(?d) = "en") }
    } GROUP BY ?mbid ?item ?music ?human ?jobs`)
    const yes = (b) => b?.value === 'true' || b?.value === '1'
    // Plusieurs fiches pour un MBID : il suffit d'une qui soit acceptable.
    const ok = new Map()
    for (const row of rows) {
      const end = Number(row.end?.value)
      const desc = row.desc?.value
      const verdict =
        (yes(row.human) && yes(row.jobs) && !yes(row.music)) || (desc && NOT_MUSIC.test(desc) && !MUSIC.test(desc))
          ? 'not-music'
          : end > 0 && end < OLDEST_YEAR
            ? 'too-old'
            : 'ok'
      const before = ok.get(row.mbid.value)
      if (!before || verdict === 'ok') ok.set(row.mbid.value, verdict)
    }
    for (const [mbid, verdict] of ok) if (verdict !== 'ok') verdicts.set(mbid, verdict)
  }
  return verdicts
}

/** À quel MBID Wikidata rattache chaque compte Spotify (un seul : sinon pas d'avis). Erreur si Wikidata muet. */
async function spotifyOwners(spotifyIds) {
  const owners = new Map()
  for (let i = 0; i < spotifyIds.length; i += 80) {
    const chunk = spotifyIds.slice(i, i + 80)
    const rows = await sparql(`SELECT ?sp (GROUP_CONCAT(DISTINCT ?mbid) AS ?mbids) WHERE {
      VALUES ?sp { ${chunk.map((s) => `"${s}"`).join(' ')} }
      ?item wdt:P1902 ?sp; wdt:P434 ?mbid.
    } GROUP BY ?sp`)
    for (const row of rows) {
      const mbids = row.mbids.value.split(' ').filter(Boolean)
      if (mbids.length === 1) owners.set(row.sp.value, mbids[0])
    }
  }
  return owners
}

/**
 * Le compte Spotify de ces MBID d'après Wikidata (un seul : sinon pas d'avis). MusicBrainz en liste parfois
 * plusieurs, et le premier peut être un compte presque vide (Gazo, Migos, Beyoncé en décembre 2026).
 */
async function wikidataAccounts(mbids) {
  const accounts = new Map()
  try {
    for (let i = 0; i < mbids.length; i += 80) {
      const chunk = mbids.slice(i, i + 80)
      const rows = await sparql(`SELECT ?mbid (GROUP_CONCAT(DISTINCT ?sp) AS ?sps) WHERE {
        VALUES ?mbid { ${chunk.map((m) => `"${m}"`).join(' ')} }
        ?item wdt:P434 ?mbid; wdt:P1902 ?sp.
      } GROUP BY ?mbid`)
      for (const row of rows) {
        const sps = row.sps.value.split(' ').filter(Boolean)
        if (sps.length === 1) accounts.set(row.mbid.value, sps[0])
      }
    }
  } catch (err) {
    console.log(`  ! Wikidata (comptes Spotify) : ${err.message}`)
  }
  return accounts
}

/**
 * Vérifie les artistes proposés par l'appli et ajoute les bons au catalogue (cache[id].requested).
 * Même règles que l'appli : musicien, sur scène depuis 2000, compte Spotify qui est le sien (pas celui
 * d'un homonyme), au moins MIN_FANS fans Deezer. Une source muette : on réessaie au prochain calcul.
 */
async function takeRequests(cache, known) {
  const requests = await supabase(
    `artist_requests?select=id,name,spotify_id,images&verdict=is.null&order=asks.desc,asked_at.asc&limit=${MAX_REQUESTS}`,
  )
  if (!requests?.length) return console.log('Artistes proposés par l’appli : aucun.')
  const verdicts = new Map()
  const todo = []
  for (const r of requests) {
    if (known.has(r.id) || cache[r.id]?.requested) verdicts.set(r.id, 'ok')
    else if (!r.spotify_id && !r.id.startsWith('spotify:')) verdicts.set(r.id, 'not-spotify')
    else todo.push(r)
  }
  let wiki
  let owners
  try {
    wiki = await wikidataVerdicts(todo.map((r) => r.id).filter(isMbid))
    owners = await spotifyOwners(todo.map((r) => r.spotify_id ?? r.id.slice('spotify:'.length)))
  } catch (err) {
    console.log(`  ! Wikidata : ${err.message} (artistes proposés vérifiés au prochain calcul)`)
    todo.length = 0
  }
  const now = new Date().toISOString()
  let mbFailures = 0
  for (const r of todo) {
    const sid = r.spotify_id ?? r.id.slice('spotify:'.length)
    const owner = owners.get(sid)
    if (wiki.has(r.id)) {
      verdicts.set(r.id, wiki.get(r.id))
      continue
    }
    if (owner && owner !== r.id) {
      verdicts.set(r.id, 'homonym')
      continue
    }
    // Le compte Spotify doit être prouvé : la recherche de l'appli donne parfois à un homonyme obscur
    // (le groupe allemand « Lorenzo ») le compte d'un autre du même nom. Preuve : Wikidata (ce compte est
    // le sien) ou le lien Spotify de sa fiche MusicBrainz (qui peut être un autre compte : c'est alors
    // celui-là qu'on garde).
    let account = r.id.startsWith('spotify:') || owner === r.id ? sid : undefined
    if (!account) {
      if (mbFailures >= 5) continue // MusicBrainz débordé : la suite au prochain calcul.
      let info
      try {
        info = await musicBrainzInfo(r.id)
        mbFailures = 0
      } catch (err) {
        console.log(`  ! ${r.name} (MusicBrainz) : ${err.message}`)
        mbFailures++
        continue
      }
      if (info) cache[r.id] = { ...cache[r.id], ...info, mbAt: now }
      account = info?.mbSpotifyId ?? undefined
      if (!account) {
        verdicts.set(r.id, 'unconfirmed')
        continue
      }
    }
    const fans = await deezerFans(r.name)
    if (fans === null) continue // Deezer muet : la suite au prochain calcul.
    if (fans < MIN_FANS) {
      verdicts.set(r.id, 'too-small')
      continue
    }
    verdicts.set(r.id, 'ok')
    cache[r.id] = {
      ...cache[r.id],
      name: r.name,
      requested: true,
      confirmed: true,
      requestedAt: now,
      fans,
      spotifyId: account,
      requestSpotifyId: sid,
      // Photos vues par l'appli (si c'est bien ce compte) : affichées tout de suite, relues dans 30 jours.
      ...(account === sid && Array.isArray(r.images) && r.images.length ? { images: r.images, imagesAt: now } : {}),
    }
    delete cache[r.id].rejected // Refusé il y a plus de 30 jours, prouvé depuis.
  }
  const byVerdict = new Map()
  for (const [id, verdict] of verdicts) byVerdict.set(verdict, [...(byVerdict.get(verdict) ?? []), id])
  for (const [verdict, ids] of byVerdict) {
    if (!dryRun) {
      const list = ids.map((id) => `"${id}"`).join(',')
      await supabase(`artist_requests?id=in.(${encodeURIComponent(list)})`, {
        method: 'PATCH',
        body: JSON.stringify({ verdict, checked_at: now }),
      })
    }
  }
  const summary = [...byVerdict].map(([verdict, ids]) => `${ids.length} ${verdict}`).join(', ')
  console.log(`Artistes proposés par l’appli : ${requests.length} (${summary || 'pas encore vérifiés'}).`)
}

/** Les artistes des boosters de festivals : identifiant → { name, genre, spotifyId }. */
async function festivalArtists() {
  const artists = new Map()
  try {
    for (const file of (await readdir(FESTIVALS_DIR)).filter((f) => f.endsWith('.json'))) {
      const { days } = JSON.parse(await readText(`${FESTIVALS_DIR}/${file}`))
      for (const artist of days.flatMap((d) => d.stages.flatMap((s) => s.artists))) artists.set(artist.id, artist)
    }
  } catch (err) {
    console.log(`  ! Boosters de festivals : ${err.message}`)
  }
  return artists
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

/**
 * Défige dans la base les artistes dont la rareté n'est plus celle de rarity.json (reclassés après une
 * erreur de compte Deezer, voir scripts/rarity.mjs) : sans ça, artists_keep_rarity garderait l'ancienne.
 * « commune » sans date = pas figée ; l'envoi qui suit y met la bonne rareté.
 */
async function unfreezeChanged(rows) {
  for (const rarity of new Set(rows.map((r) => r.rarity).filter(Boolean))) {
    const ids = rows.filter((r) => r.rarity === rarity).map((r) => `"${r.id}"`)
    for (let i = 0; i < ids.length; i += 100) {
      const list = encodeURIComponent(ids.slice(i, i + 100).join(','))
      await supabase(`artists?rarity=neq.${rarity}&rarity_frozen_at=not.is.null&id=in.(${list})`, {
        method: 'PATCH',
        body: JSON.stringify({ rarity: 'commune', rarity_frozen_at: null }),
      })
    }
  }
}

// ---------- Programme principal ----------

async function main() {
  if (!dryRun && (!SUPABASE_URL || !SECRET_KEY)) {
    throw new Error('VITE_SUPABASE_URL ou SUPABASE_SECRET_KEY manquante (voir .env.example).')
  }
  const rarity = JSON.parse(await readText(RARITY_FILE))
  const rated = Object.keys(rarity).filter((id) => !id.startsWith('$'))
  /** « commune » faute de mesure : pas figée (voir scripts/rarity.mjs). */
  const unmeasured = new Set(Array.isArray(rarity.$nonMesures) ? rarity.$nonMesures : [])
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
  // Écrit à côté puis remplace d'un coup : un arrêt en pleine écriture ne laisse pas un fichier coupé.
  const save = async () => {
    const sorted = Object.fromEntries(Object.entries(cache).sort(([a], [b]) => a.localeCompare(b)))
    await writeFile(`${CACHE_FILE}.tmp`, JSON.stringify(sorted, null, 2) + '\n')
    await rename(`${CACHE_FILE}.tmp`, CACHE_FILE)
  }

  // Artistes trouvés par la recherche de l'appli, vérifiés ici : ils entrent au catalogue.
  if (SUPABASE_URL && SECRET_KEY) {
    try {
      await takeRequests(cache, new Set(rated))
      await save()
    } catch (err) {
      console.log(`  ! Artistes proposés : ${err.message}`)
    }
  }
  // Artistes des boosters de festivals (scripts/festivals.mjs) : déjà vérifiés, avec leur compte Spotify.
  const festivals = await festivalArtists()
  for (const [id, { name }] of festivals) (cache[id] ??= {}).name ??= name
  const ids = [...new Set([...rated, ...Object.keys(cache).filter((id) => cache[id].requested), ...festivals.keys()])]

  console.log(
    `Catalogue : ${rated.length} artistes dans ${RARITY_FILE}, ${ids.length - rated.length} venus des recherches, ` +
      `${players.size} dans les collections.`,
  )
  const accounts = await wikidataAccounts(ids.filter(isMbid))
  // Comptes des boosters : vérifiés à la main, ils passent devant tout le reste.
  for (const [id, { spotifyId }] of festivals) accounts.set(id, spotifyId)
  let spotifyDown = false
  let mbFailures = 0
  /** Venus des recherches dont le compte Spotify n'est pas prouvé : retirés du catalogue. */
  const unconfirmed = new Set()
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

    // 1 bis. Venus des recherches avant la preuve du compte Spotify (décembre 2026) : prouvé par la fiche
    // MusicBrainz, sinon retirés du catalogue (homonymes obscurs qui avaient le compte d'un autre).
    if (entry.requested && !entry.confirmed && isMbid(id) && entry.mbAt) {
      if (entry.mbSpotifyId) {
        if (entry.spotifyId !== entry.mbSpotifyId) {
          // Photos de l'autre compte : relues sur le bon.
          Object.assign(entry, { spotifyId: entry.mbSpotifyId, images: [] })
          delete entry.imagesAt
        }
        entry.confirmed = true
      } else {
        Object.assign(entry, { requested: false, rejected: 'unconfirmed' })
        unconfirmed.add(id)
        console.log(`  ${entry.name} [${id.slice(0, 8)}] : compte Spotify pas prouvé, retiré du catalogue.`)
        continue
      }
    }

    // 2. Identifiant Spotify : Wikidata, fiche MusicBrainz, carte d'un joueur, sinon le même nom sur Spotify
    const account = accounts.get(id)
    const doubtful = !entry.spotifyId || entry.spotifyId === entry.mbSpotifyId || festivals.has(id)
    if (account && entry.spotifyId !== account && doubtful) {
      if (entry.spotifyId) console.log(`  ${entry.name} : compte Spotify corrigé.`)
      // Photos de l'autre compte : relues sur le bon.
      Object.assign(entry, { spotifyId: account, images: [] })
      delete entry.imagesAt
      delete entry.spotifyUrl
    }
    entry.spotifyId ??= entry.mbSpotifyId ?? entry.playerSpotifyId ?? entry.requestSpotifyId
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
    if (!e?.name || !e.spotifyId || unconfirmed.has(id)) continue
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
      genre: e.playerGenre ?? festivals.get(id)?.genre ?? (id.startsWith('spotify:') && !e.disambiguation ? (/^dj\b/i.test(e.name) ? 'dj' : 'rap') : guessGenre(e)),
      spotify_id: e.spotifyId,
      spotify_url: e.spotifyUrl ?? `https://open.spotify.com/artist/${e.spotifyId}`,
      images: e.images ?? [],
      fans: typeof e.fans === 'number' ? e.fans : null,
      // Rareté figée (voir scripts/rarity.mjs) ; la base garde la première donnée (artists_keep_rarity).
      // Pas encore calculée (artiste venu d'une recherche) : arrive au calcul suivant.
      rarity: typeof rarity[id] === 'string' ? rarity[id] : null,
      // « commune » faute de mesure : sans date, donc pas figée (voir artists_keep_rarity).
      rarity_frozen_at: typeof rarity[id] === 'string' && !unmeasured.has(id) ? seenAt : null,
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
    const linked = (row) =>
      accounts.get(row.id) === spotifyId || cache[row.id].mbSpotifyId === spotifyId || row.id === `spotify:${spotifyId}`
    const [keep] = [...same].sort((a, b) => Number(linked(b)) - Number(linked(a)) || (b.fans ?? 0) - (a.fans ?? 0))
    for (const row of same) if (row !== keep) dropped.add(row.id)
    console.log(`  Compte Spotify ${spotifyId} : gardé pour ${keep.name} [${keep.id.slice(0, 8)}], retiré de ${same.length - 1} homonyme(s).`)
  }
  rows = rows.filter((row) => !dropped.has(row.id))

  const withPhoto = rows.filter((r) => r.images.length > 0).length
  console.log(`${rows.length} artistes au catalogue (${withPhoto} avec photo Spotify), ${ids.length - rows.length} sans Spotify connu.`)
  if (dryRun) return console.log('Essai : rien envoyé à Supabase.')
  await unfreezeChanged(rows)
  await upsert(rows)
  // Homonymes retirés : effacés tout de suite (sinon ils resteraient visibles 10 jours).
  unconfirmed.forEach((id) => dropped.add(id))
  if (dropped.size > 0) await remove([...dropped])
  if (unconfirmed.size > 0) {
    // Proposables de nouveau dans 30 jours (la fiche MusicBrainz aura peut-être son lien Spotify).
    const list = [...unconfirmed].map((id) => `"${id}"`).join(',')
    await supabase(`artist_requests?id=in.(${encodeURIComponent(list)})`, {
      method: 'PATCH',
      body: JSON.stringify({ verdict: 'unconfirmed', checked_at: new Date().toISOString() }),
    })
  }
  console.log('Catalogue envoyé à Supabase.')
}

main().catch((err) => {
  console.error(`\nErreur : ${err.message}`)
  process.exit(1)
})
