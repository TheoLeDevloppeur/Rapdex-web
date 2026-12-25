#!/usr/bin/env node
/**
 * Le script de nuit de RapDex (GitHub Actions : .github/workflows/artists.yml ; à la main : npm run artists).
 * Il tient à jour la table Supabase « artists » (supabase/schema.sql), la seule liste d'artistes de
 * l'appli : l'Index, la recherche, les raretés et les photos en viennent. Rien n'est gardé ailleurs.
 *
 * 1. Nouveaux artistes : scripts/seed-artists.txt, les festivals (src/data/festivals), et ceux que l'appli
 *    propose (table artist_requests : trouvés par une recherche, ou ajoutés à une collection), vérifiés ici.
 * 2. Fiches : Wikidata chaque semaine (décès, notoriété, comptes, photo libre), MusicBrainz tous les
 *    90 jours (autres noms, pays, genre), photos Spotify tous les 30 jours.
 * 3. Mesures, chaque semaine : fans Deezer et concerts setlist.fm.
 * 4. Ceux qui n'ont pas droit à une carte sortent de la liste et vont dans artist_requests, avec la raison.
 * 5. Raretés.
 *
 * Rareté = demande ÷ offre
 *   demande = fans Deezer (public très français, comme celui de RapDex, et le chiffre bouge lentement)
 *   offre   = concerts des 3 dernières années : × 1 pour les 12 derniers mois, × 0,5 puis × 0,25 avant
 *   score   = demande ÷ √(offre + 1)   (racine : on collectionne ceux qui tournent, donc pas trop punis)
 * Puis classement par centiles parmi les artistes collectionnés : 10 % légendaire, 15 % épique, 30 % rare.
 * Les autres prennent la rareté du seuil qu'ils atteignent.
 * Rareté figée : la première donnée ne change plus. Trois exceptions : devenir icône, « commune » faute de
 * mesure (rarity_frozen_at vide), et une mesure faite sur le mauvais compte Deezer.
 * Icône : au moins ICON_MIN_WIKIPEDIAS Wikipédia en parlent, ou ajoutée dans scripts/special-artists.txt.
 *
 * Variables d'environnement (lues aussi dans .env.local avec npm run artists) :
 *   VITE_SUPABASE_URL, SUPABASE_SECRET_KEY   la base, et sa clé SECRÈTE (jamais dans le site)
 *   SETLISTFM_API_KEY                        https://www.setlist.fm/settings/api
 *   VITE_SPOTIFY_PROXY, RAPDEX_CONTACT       (optionnels) relais Spotify ; contact pour MusicBrainz
 * Option : --dry-run   tout calculer sans rien écrire dans la base
 */
import { appendFile, readdir } from 'node:fs/promises'
import { guessGenre, guessSpotifyOnly, isMbid, knownGenre, MIN_FANS, simpleName } from '../src/lib/rules.ts'
import { importOldFiles } from './import/import.mjs'
import {
  concertsByYear,
  deezerByName,
  findMbid,
  mostFollowed,
  musicBrainzInfo,
  readText,
  spotifyArtist,
  spotifyAvailable,
  spotifyOwners,
  wikidataFacts,
  wikimediaPhotos,
} from './sources.mjs'

/** Part cumulée des artistes, du meilleur score au moins bon. */
const TIERS = [
  { rarity: 'legendaire', upTo: 0.1 },
  { rarity: 'epique', upTo: 0.25 },
  { rarity: 'rare', upTo: 0.55 },
  { rarity: 'commune', upTo: 1 },
]
/** En dessous de ce nombre d'artistes collectionnés, on classe tout le monde ensemble. */
const MIN_PLAYER_POOL = 20
/** En décembre 2026, 150 donne Michael Jackson, The Beatles, Lady Gaga, Queen, Beyoncé, Eminem, Lana Del Rey, Rihanna. */
const ICON_MIN_WIKIPEDIAS = 150
const YEAR_WEIGHTS = [1, 0.5, 0.25]
const DAY = 24 * 3600 * 1000
/** Un peu moins d'une semaine : le script tombe chaque nuit à la même heure. */
const WEEKLY = 6.5 * DAY
const MUSICBRAINZ_AGE = 90 * DAY
const IMAGES_AGE = 30 * DAY
/** Artistes mesurés pour la première fois, par nuit (quota setlist.fm). Ceux des collections passent toujours. */
const MAX_NEW = 50
/** Artistes proposés vérifiés par nuit. Un refus est revu 30 jours plus tard si l'artiste est reproposé. */
const MAX_REQUESTS = 150
/** À augmenter quand les règles de genre (rules.ts) changent : chaque artiste est reclassé une fois. */
const GENRE_RULES = 2

const dryRun = process.argv.includes('--dry-run')
const DB = process.env.VITE_SUPABASE_URL?.trim()
const SECRET = process.env.SUPABASE_SECRET_KEY?.trim()

const now = new Date().toISOString()
const older = (date, age) => !date || Date.now() - Date.parse(date) > age
const spotifyIdOf = (id) => (id.startsWith('spotify:') ? id.slice('spotify:'.length) : null)
/** Lignes du résumé (page du calcul dans l'onglet Actions de GitHub). */
const summary = []
const log = (line) => {
  console.log(line)
  summary.push(line)
}

// ---------- La base ----------

async function db(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${DB}/rest/v1/${path}`, {
    method,
    body: body && JSON.stringify(body),
    headers: { apikey: SECRET, 'Content-Type': 'application/json', Prefer: 'return=minimal', ...headers },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Supabase : ${response.status} ${text}`)
  return text ? JSON.parse(text) : null
}
const write = (path, options) => (dryRun ? null : db(path, options))

const COLUMNS = [
  'id', 'name', 'keys', 'disambiguation', 'country', 'genre', 'spotify_id', 'images', 'photo', 'death', 'fans',
  'deezer_id', 'concerts', 'wikipedias', 'rarity', 'rarity_frozen_at', 'notes',
]

/** Tous les artistes, par identifiant (la base répond par pages de 1 000 au plus). */
async function loadArtists() {
  const artists = new Map()
  for (let offset = 0; ; offset += 1000) {
    const rows = await db(`artists?select=${COLUMNS}&order=id&limit=1000&offset=${offset}`)
    for (const row of rows) artists.set(row.id, row)
    if (rows.length < 1000) return artists
  }
}

/**
 * La base accepte « rock » (dernier schema.sql lancé). Sinon il est écrit « chant » (Pop) en attendant : une
 * seule ligne refusée ferait échouer tout l'envoi.
 */
let rockReady = false
async function readGenres() {
  rockReady = ((await db('rpc/artist_genres', { method: 'POST', body: {} }).catch(() => null)) ?? []).includes('rock')
  if (!rockReady) log('! Genres : lance supabase/schema.sql dans Supabase pour avoir le rock')
}
const storedGenre = (genre) => (genre === 'rock' && !rockReady ? 'chant' : genre)

/** Ce qui est dans la base, pour n'envoyer que les lignes changées. */
const saved = new Map()
const line = (artist) => JSON.stringify(COLUMNS.map((column) => artist[column] ?? null))

async function save(artists) {
  const changed = [...artists.values()].filter((a) => a.genre && saved.get(a.id) !== line(a))
  for (let i = 0; i < changed.length; i += 200) {
    const batch = changed.slice(i, i + 200)
    await write('artists?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: batch.map((a) => ({
        ...Object.fromEntries(COLUMNS.map((column) => [column, a[column] ?? null])),
        genre: storedGenre(a.genre),
      })),
    })
    for (const a of batch) saved.set(a.id, line(a))
  }
}

const inList = (ids) => `in.(${encodeURIComponent(ids.map((id) => `"${id}"`).join(','))})`

async function deleteFrom(table, ids) {
  for (let i = 0; i < ids.length; i += 100) await write(`${table}?id=${inList(ids.slice(i, i + 100))}`, { method: 'DELETE' })
}

/** Pas de carte : l'artiste quitte la liste, la raison est gardée avec les demandes. */
async function refuse(artists, refused) {
  if (refused.size === 0) return
  const rows = [...refused].map(([id, verdict]) => {
    const a = artists.get(id)
    return { id, name: a.name, genre: storedGenre(a.genre), spotify_id: a.spotify_id, images: a.images, verdict, checked_at: now }
  })
  await write('artist_requests?on_conflict=id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: rows,
  })
  await deleteFrom('artists', [...refused.keys()].filter((id) => saved.has(id)))
  for (const [id, verdict] of refused) {
    log(`- Pas de carte : ${artists.get(id).name} (${verdict})`)
    artists.delete(id)
  }
}

// ---------- 1. Nouveaux artistes ----------

const blank = (id, name, more = {}) => ({
  id, name, keys: [], disambiguation: null, country: null, genre: null, spotify_id: spotifyIdOf(id), images: [],
  photo: null, death: null, fans: null, deezer_id: null, concerts: null, wikipedias: null, rarity: null,
  rarity_frozen_at: null, notes: {}, ...more,
})

/** Lignes utiles d'un fichier texte (sans commentaires). */
const linesOf = async (path) =>
  (await readText(path)).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))

/** scripts/special-artists.txt : icônes ajoutées ou retirées à la main, décès à ignorer. */
async function readSpecials() {
  const rules = { icone: [], pasicone: [], pasdecede: [] }
  for (const raw of await linesOf('scripts/special-artists.txt')) {
    const [, rule, value] = raw.match(/^([^:]+):(.+)$/) ?? []
    const list = rules[simpleName(rule ?? '')]
    if (!list) {
      log(`! special-artists.txt, ligne ignorée : ${raw}`)
      continue
    }
    const [name, id] = value.split('|').map((part) => part.trim())
    list.push({ name, id })
  }
  const matches = (list) => (artist) => list.some((r) => (r.id ? r.id === artist.id : simpleName(r.name) === simpleName(artist.name)))
  return { icons: rules.icone, isIcon: matches(rules.icone), notIcon: matches(rules.pasicone), alive: matches(rules.pasdecede) }
}

/** La liste de départ et les icônes : « Nom », ou « Nom | MBID » pour imposer le bon artiste. */
async function addSeeds(artists, icons) {
  const seeds = (await linesOf('scripts/seed-artists.txt')).map((l) => {
    const [name, id] = l.split('|').map((part) => part.trim())
    return { name, id }
  })
  const known = new Set([...artists.values()].flatMap((a) => (a.notes.seed ? [a.notes.seed] : [])))
  // Déjà refusés (Edith Piaf, trop ancienne…) : pas la peine de les rechercher chaque nuit.
  const refused = await db('artist_requests?select=id,name&verdict=not.is.null&limit=1000')
  const refusedIds = new Set(refused.map((r) => r.id))
  const refusedNames = new Set(refused.map((r) => simpleName(r.name)))
  for (const seed of [...seeds, ...icons]) {
    if (seed.id ? artists.has(seed.id) || refusedIds.has(seed.id) : known.has(seed.name) || refusedNames.has(simpleName(seed.name))) continue
    try {
      const id = seed.id || (await findMbid(seed.name))
      if (!id) log(`! ${seed.name} : introuvable sur MusicBrainz, précise « Nom | MBID » dans seed-artists.txt`)
      else if (artists.has(id)) artists.get(id).notes.seed = seed.name
      else if (!refusedIds.has(id)) artists.set(id, blank(id, seed.name, { notes: { seed: seed.name } }))
    } catch (err) {
      log(`! ${seed.name} : ${err.message}`)
    }
  }
}

/** Les artistes des boosters de festivals, vérifiés à la main (scripts/festivals.mjs) : id → { genre, spotifyId }. */
async function addFestivals(artists) {
  const festivals = new Map()
  for (const file of (await readdir('src/data/festivals')).filter((f) => f.endsWith('.json'))) {
    const { days } = JSON.parse(await readText(`src/data/festivals/${file}`))
    for (const a of days.flatMap((d) => d.stages.flatMap((s) => s.artists))) festivals.set(a.id, a)
  }
  for (const [id, { name, genre }] of festivals) if (!artists.has(id)) artists.set(id, blank(id, name, { genre }))
  return festivals
}

/**
 * Les artistes proposés par l'appli. Même règles que l'appli (src/lib/eligibility.ts), et le compte Spotify
 * doit être prouvé, par Wikidata ou la fiche MusicBrainz : la recherche donne parfois à un homonyme obscur
 * le compte d'un autre. Déjà dans une collection : le téléphone l'a vérifié à l'ajout, on est moins strict.
 * Une source muette : on réessaie la nuit suivante.
 */
async function takeRequests(artists, collected) {
  const requests = await db(`artist_requests?select=*&verdict=is.null&order=asks.desc,asked_at&limit=${MAX_REQUESTS}`)
  if (requests.length === 0) return
  let facts
  let owners
  try {
    facts = await wikidataFacts(requests.map((r) => r.id).filter(isMbid))
    owners = await spotifyOwners(requests.map((r) => r.spotify_id ?? spotifyIdOf(r.id)).filter(Boolean))
  } catch (err) {
    return log(`! Artistes proposés : ${err.message}, vérifiés la nuit prochaine`)
  }
  const verdicts = new Map()
  const accepted = []
  for (const r of requests) {
    const mine = collected.has(r.id)
    const sid = r.spotify_id ?? spotifyIdOf(r.id)
    const owner = owners.get(sid)
    try {
      if (facts.get(r.id)?.verdict) verdicts.set(r.id, facts.get(r.id).verdict)
      else if (!sid && !mine) verdicts.set(r.id, 'not-spotify')
      else if (owner && owner !== r.id) verdicts.set(r.id, 'homonym')
      else {
        const info = isMbid(r.id) ? await musicBrainzInfo(r.id) : null
        const account = owner === r.id || spotifyIdOf(r.id) ? sid : (info?.spotifyId ?? (mine ? sid : null))
        if (!account && !mine) verdicts.set(r.id, 'unconfirmed')
        else {
          const artist = blank(r.id, r.name, {
            genre: r.genre,
            spotify_id: account,
            // Photos vues par l'appli, si c'est bien ce compte : affichées tout de suite.
            images: account === sid ? r.images : [],
          })
          if (account === sid && r.images.length) artist.notes.imagesAt = now
          if (info) applyMusicBrainz(artist, info)
          if (!isMbid(r.id) && !mine) {
            const deezer = await deezerByName(r.name)
            if (!deezer || deezer.fans < MIN_FANS) {
              verdicts.set(r.id, 'too-small')
              continue
            }
          }
          artists.set(r.id, artist)
          accepted.push(r.id)
        }
      }
    } catch (err) {
      log(`! ${r.name} : ${err.message}`)
    }
  }
  for (const verdict of new Set(verdicts.values())) {
    const ids = [...verdicts].filter(([, v]) => v === verdict).map(([id]) => id)
    await write(`artist_requests?id=${inList(ids)}`, { method: 'PATCH', body: { verdict, checked_at: now } })
  }
  log(`- Artistes proposés : ${accepted.length} acceptés, ${verdicts.size} refusés, ${requests.length - accepted.length - verdicts.size} à revoir`)
}

// ---------- 2. Fiches ----------

function applyMusicBrainz(artist, info) {
  const { name, aliases, disambiguation, country, tags, spotifyId, deezerId } = info
  // Le nom reste celui déjà affiché (« Gims »), sauf une simple différence d'écriture d'un nouvel artiste.
  if (!saved.has(artist.id)) artist.name = name
  Object.assign(artist, { disambiguation, country })
  Object.assign(artist.notes, { mbName: name, aliases, tags, mbSpotifyId: spotifyId, mbDeezerId: deezerId, mbAt: now })
}

async function refreshWikidata(artists, specials) {
  const todo = [...artists.values()].filter((a) => isMbid(a.id) && older(a.notes.wikiAt, WEEKLY))
  if (todo.length === 0) return
  try {
    const facts = await wikidataFacts(todo.map((a) => a.id))
    const files = [...new Set([...facts.values()].map((f) => f.photo).filter(Boolean))]
    const photos = await wikimediaPhotos(files)
    for (const a of todo) {
      const { verdict, wikipedias, death, deezerIds, spotifyIds, photo } = facts.get(a.id)
      Object.assign(a, { wikipedias, death: specials.alive(a) ? null : death, photo: photos.get(photo) ?? a.photo })
      Object.assign(a.notes, { wikiAt: now, verdict, wdDeezerIds: deezerIds, wdSpotifyIds: spotifyIds })
    }
  } catch (err) {
    log(`! ${err.message} (anciennes infos Wikidata gardées)`)
  }
}

/** Fiche MusicBrainz, genre, compte et photos Spotify, noms de recherche. */
async function refreshCards(artists, festivals, order) {
  let failures = 0
  for (const a of order) {
    if (isMbid(a.id) && older(a.notes.mbAt, MUSICBRAINZ_AGE) && failures < 10) {
      try {
        const info = await musicBrainzInfo(a.id)
        if (info) applyMusicBrainz(a, info)
        else a.notes.mbAt = now
        failures = 0
      } catch (err) {
        log(`! ${a.name} : ${err.message}`)
        failures++
      }
    }
    const { mbSpotifyId, wdSpotifyIds = [] } = a.notes
    // Compte Spotify : celui vérifié à la main (festival), sinon Wikidata s'il n'en donne qu'un (MusicBrainz
    // en liste parfois un autre, presque vide : Gazo, Migos), sinon MusicBrainz.
    const account =
      festivals.get(a.id)?.spotifyId ??
      (wdSpotifyIds.length === 1 && (!a.spotify_id || a.spotify_id === mbSpotifyId) ? wdSpotifyIds[0] : (a.spotify_id ?? mbSpotifyId))
    if (account && account !== a.spotify_id) {
      Object.assign(a, { spotify_id: account, images: [] })
      delete a.notes.imagesAt
    }
    // Deviné une fois ; une correction faite à la main dans la base reste.
    if (!a.genre && (a.notes.mbAt || !isMbid(a.id))) {
      a.genre = festivals.get(a.id)?.genre ?? (isMbid(a.id) ? guessGenre({ ...a, tags: a.notes.tags }) : guessSpotifyOnly(a.name))
    }
    // Règles de genre changées : reclassé une fois, seulement si quelque chose dit son genre.
    if (rockReady && a.genre && a.notes.genreRules !== GENRE_RULES && (a.notes.mbAt || !isMbid(a.id))) {
      const genre = festivals.get(a.id)?.genre ?? (isMbid(a.id) ? knownGenre({ ...a, tags: a.notes.tags }) : undefined)
      if (genre && genre !== a.genre) {
        log(`- Genre : ${a.name}, ${a.genre} → ${genre}`)
        a.genre = genre
      }
      a.notes.genreRules = GENRE_RULES
    }
    a.keys = [...new Set([a.name, a.notes.mbName, ...(a.notes.aliases ?? [])].filter(Boolean).map(simpleName).filter(Boolean))]
  }
  await save(artists)
  for (const a of order) {
    if (!spotifyAvailable()) break
    const byName = !a.spotify_id && !a.notes.spotifyByNameAt
    if (!byName && !(a.spotify_id && older(a.notes.imagesAt, IMAGES_AGE))) continue
    try {
      const found = await spotifyArtist(byName ? { name: a.name } : { id: a.spotify_id })
      if (found.found) Object.assign(a, { spotify_id: found.id, images: found.images })
      a.notes[byName ? 'spotifyByNameAt' : 'imagesAt'] = now
      if (byName && found.found) a.notes.imagesAt = now
    } catch (err) {
      log(`! ${err.message}`)
    }
  }
}

// ---------- 3. Mesures ----------

/**
 * Le compte Deezer d'un artiste et ses fans. Seulement un compte que MusicBrainz ou Wikidata lui attribue
 * (le plus suivi, voir mostFollowed), à défaut celui du même nom — sauf si un autre artiste de la liste
 * porte ce nom : ce serait lui donner les fans de l'autre (« Zed »).
 */
async function measureFans(a, homonym) {
  const proven = [a.notes.mbDeezerId, ...(a.notes.wdDeezerIds ?? [])].filter(Boolean)
  const best =
    (await mostFollowed([...proven, ...(a.deezer_id ? [a.deezer_id] : [])])) ?? (homonym ? null : await deezerByName(a.name))
  // Beaucoup plus de fans sur un autre compte : l'ancien n'était pas le bon, sa rareté non plus.
  if (a.deezer_id && best && best.id !== a.deezer_id && best.fans > 2 * (a.fans ?? 0)) {
    log(`- ${a.name} : mauvais compte Deezer corrigé (${a.fans ?? 0} → ${best.fans} fans)`)
    a.rarity_frozen_at = null
  }
  Object.assign(a, { deezer_id: best?.id ?? null, fans: best?.fans ?? 0 })
  a.notes.fansAt = now
}

async function measure(artists, order, collected) {
  const names = new Map()
  for (const a of order) names.set(simpleName(a.name), (names.get(simpleName(a.name)) ?? 0) + 1)
  let fresh = 0
  const todo = order.filter(
    (a) =>
      (older(a.notes.fansAt, WEEKLY) || (isMbid(a.id) && a.fans > 0 && older(a.notes.concertsAt, WEEKLY))) &&
      (a.notes.fansAt || a.concerts || collected.has(a.id) || fresh++ < MAX_NEW),
  )
  console.log(`Mesures : ${todo.length} artistes sur ${order.length}.`)
  let done = 0
  for (const a of todo) {
    try {
      if (older(a.notes.fansAt, WEEKLY)) await measureFans(a, names.get(simpleName(a.name)) > 1)
      if (isMbid(a.id) && a.fans > 0 && older(a.notes.concertsAt, WEEKLY)) {
        a.concerts = await concertsByYear(a.id)
        a.notes.concertsAt = now
      }
    } catch (err) {
      log(`! ${a.name} : ${err.message}`)
    }
    // Un arrêt en route ne perd presque rien.
    if (++done % 25 === 0) await save(artists)
  }
  const waiting = order.filter((a) => !a.notes.fansAt).length
  log(`- Mesurés cette nuit : ${done}${waiting ? `, encore ${waiting} à mesurer les prochaines nuits` : ''}`)
}

// ---------- 4. Qui n'a pas droit à une carte ----------

function findRefused(artists, festivals, collected) {
  const refused = new Map()
  for (const a of artists.values()) {
    if (a.notes.verdict) refused.set(a.id, a.notes.verdict)
    // Programmés dans un festival (vérifiés à la main) ou déjà en carte (vérifiés à l'ajout) : gardés.
    else if (festivals.has(a.id) || collected.has(a.id)) continue
    else if (a.notes.fansAt && a.fans > 0 && a.fans < MIN_FANS) refused.set(a.id, 'too-small')
    else if (!a.spotify_id && a.notes.mbAt && a.notes.spotifyByNameAt) refused.set(a.id, 'not-spotify')
  }
  // Un compte Spotify n'a qu'un artiste : celui à qui Wikidata ou MusicBrainz le donne, sinon le plus suivi.
  const accounts = new Map()
  for (const a of artists.values()) {
    if (a.spotify_id && !refused.has(a.id)) accounts.set(a.spotify_id, [...(accounts.get(a.spotify_id) ?? []), a])
  }
  const proof = (a) =>
    Number(festivals.has(a.id) || !isMbid(a.id) || a.notes.mbSpotifyId === a.spotify_id || !!a.notes.wdSpotifyIds?.includes(a.spotify_id))
  for (const same of accounts.values()) {
    // Une fiche MusicBrainz passe avant « spotify:… » : elle peut être mesurée.
    const [, ...others] = same.sort((a, b) => proof(b) - proof(a) || Number(isMbid(b.id)) - Number(isMbid(a.id)) || (b.fans ?? 0) - (a.fans ?? 0))
    for (const a of others) refused.set(a.id, 'homonym')
  }
  return refused
}

// ---------- 5. Raretés ----------

function rate(artists, collected, specials) {
  const isIcon = (a) => !specials.notIcon(a) && ((a.wikipedias ?? 0) >= ICON_MIN_WIKIPEDIAS || specials.isIcon(a))
  const scoreOf = (a) => a.fans / Math.sqrt(a.concerts.reduce((sum, n, i) => sum + n * YEAR_WEIGHTS[i], 0) + 1)
  const ranked = [...artists.values()].filter((a) => a.fans > 0 && a.concerts && !isIcon(a)).sort((a, b) => scoreOf(b) - scoreOf(a))
  const players = ranked.filter((a) => collected.has(a.id))
  const pool = players.length >= MIN_PLAYER_POOL ? players : ranked
  // Chaque niveau a un score minimum : celui du dernier artiste du classement qui y entre.
  const minScore = {}
  pool.forEach((a, i) => {
    minScore[TIERS.find((t) => (i + 1) / pool.length <= t.upTo).rarity] = scoreOf(a)
  })
  for (const a of artists.values()) {
    const before = a.rarity
    if (isIcon(a)) {
      if (before !== 'icone') Object.assign(a, { rarity: 'icone', rarity_frozen_at: now })
    } else if (a.rarity_frozen_at && before && before !== 'icone') continue
    else if (a.fans > 0 && a.concerts) {
      const score = scoreOf(a)
      const tier = TIERS.find((t) => t.rarity === 'commune' || score >= (minScore[t.rarity] ?? Infinity))
      Object.assign(a, { rarity: tier.rarity, rarity_frozen_at: now })
    }
    // Pas mesurable (absent de Deezer, connu seulement de Spotify) : commune, sans la figer.
    else if (a.notes.fansAt) Object.assign(a, { rarity: 'commune', rarity_frozen_at: null })
    if (a.rarity !== before) log(`- Rareté : ${a.name}, ${before ?? 'nouveau'} → ${a.rarity}`)
  }
  const counts = ['icone', ...TIERS.map((t) => t.rarity)].map((r) => `${[...artists.values()].filter((a) => a.rarity === r).length} ${r}`)
  log(`- Total : ${artists.size} artistes (${counts.join(', ')})`)
}

// ---------- Programme principal ----------

async function main() {
  for (const name of ['VITE_SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SETLISTFM_API_KEY']) {
    if (!process.env[name]?.trim()) throw new Error(`${name} manquante (voir .env.example)`)
  }
  await readGenres()
  const artists = await loadArtists()
  for (const a of artists.values()) saved.set(a.id, line(a))
  const collected = new Set(await db('rpc/collected_ids', { method: 'POST', body: {} }))
  await importOldFiles(artists, blank)

  try {
    const specials = await readSpecials()
    await addSeeds(artists, specials.icons)
    const festivals = await addFestivals(artists)
    await takeRequests(artists, collected)
    // Les artistes que quelqu'un a en carte d'abord, puis les plus suivis.
    const order = [...artists.values()].sort(
      (a, b) => Number(collected.has(b.id)) - Number(collected.has(a.id)) || (b.fans ?? 0) - (a.fans ?? 0),
    )
    await refreshWikidata(artists, specials)
    await refreshCards(artists, festivals, order)
    await measure(artists, order, collected)
    await refuse(artists, findRefused(artists, festivals, collected))
    rate(artists, collected, specials)
  } finally {
    await save(artists)
    // Ceux qui sont maintenant dans la liste n'ont plus rien à faire dans les demandes.
    const waiting = await db('artist_requests?select=id&limit=1000&verdict=is.null')
    await deleteFrom('artist_requests', waiting.map((r) => r.id).filter((id) => saved.has(id) && artists.has(id)))
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `# Artistes RapDex\n\n${summary.join('\n')}\n`)
  }
  if (dryRun) console.log('Essai : rien écrit dans la base.')
}

main().catch((err) => {
  console.error(`\nErreur : ${err.message}`)
  process.exit(1)
})
