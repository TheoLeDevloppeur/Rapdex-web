#!/usr/bin/env node
/**
 * Script de rareté RapDex — lancé chaque jour (GitHub Actions : .github/workflows/rarity.yml).
 *
 * Artistes suivis : la liste scripts/seed-artists.txt + tous les artistes que les joueurs ont dans leur
 * collection (comptes Supabase, fonction collected_artists). Un artiste ajouté par un joueur reçoit donc
 * sa rareté au calcul suivant (le lendemain au plus tard).
 * Chaque artiste est mesuré au plus une fois par semaine (mesures gardées dans artists.json) : le calcul
 * quotidien ne mesure que les nouveaux, puis reclasse tout le monde.
 * Un artiste qu'on ne peut pas mesurer (pas de page Wikipédia française, aucune vue, artiste que seul
 * Spotify connaît) est « commune » : peu de demande. Seule une panne passagère le laisse sans rareté.
 *
 * Rareté = demande ÷ offre
 *   demande = vues de la page Wikipédia française sur 12 mois (le public de RapDex est francophone :
 *             la page anglaise rendait légendaires toutes les stars américaines)
 *   offre   = concerts des 3 dernières années, les plus récents comptant plus :
 *             × 1 pour les 12 derniers mois, × 0,5 pour l'année d'avant, × 0,25 pour celle d'encore avant
 *             (une pause d'un an ne rend plus un artiste rare d'un coup)
 *   score   = demande ÷ (offre + 1)
 * Puis classement par centiles : 3 % légendaire, 12 % épique, 25 % rare, 60 % commune.
 *
 * Toutes les sources sont gratuites et ouvertes, sauf setlist.fm qui demande une clé (gratuite).
 * - MusicBrainz : nom → MBID, puis lien vers la fiche Wikidata de l'artiste
 * - Wikidata : titres des pages Wikipédia française et anglaise
 * - Wikipédia (API des statistiques de vues de Wikimedia) : la demande
 * - setlist.fm : l'offre (concerts)
 *
 * Entrées :  scripts/seed-artists.txt   un nom d'artiste par ligne (la liste à suivre) ;
 *                                       « Nom | MBID » pour imposer le bon artiste en cas d'homonyme
 *            scripts/artists.json       cache nom → MBID, Wikidata, pages Wikipédia (rempli automatiquement)
 * Sorties :  public/rarity.json         { "<mbid>": "legendaire", ... } lu par l'appli
 *            scripts/rarity-report.md   tableau pour vérifier que le classement est crédible
 *
 * Variables d'environnement (lues aussi dans .env.local avec npm run rarity) :
 *   SETLISTFM_API_KEY   clé API setlist.fm (gratuite, usage non commercial : https://www.setlist.fm/settings/api)
 *   RAPDEX_CONTACT      (optionnel) une adresse ou une URL de contact, demandée par MusicBrainz et Wikimedia
 *   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY
 *                       (optionnel) projet Supabase des comptes : artistes collectionnés par les joueurs
 *
 * Options :
 *   --resolve-only      seulement compléter le cache (MBID, Wikidata, pages Wikipédia) : pas besoin de clé
 *   --dry-run           calculer et écrire le rapport, sans toucher public/rarity.json (pour vérifier
 *                       le classement avant qu'il ne se fige dans les cartes)
 *   --limit=N           ne traiter que les N premiers artistes (pour tester)
 */
import { readFile, writeFile } from 'node:fs/promises'

const SEED_FILE = 'scripts/seed-artists.txt'
const CACHE_FILE = 'scripts/artists.json'
const OUTPUT_FILE = 'public/rarity.json'
const REPORT_FILE = 'scripts/rarity-report.md'

/** Part cumulée des artistes, du meilleur score au moins bon. */
const TIERS = [
  { rarity: 'legendaire', upTo: 0.03 },
  { rarity: 'epique', upTo: 0.15 },
  { rarity: 'rare', upTo: 0.4 },
  { rarity: 'commune', upTo: 1 },
]
/** Poids des concerts selon leur ancienneté : 12 derniers mois, année d'avant, année encore avant. */
const YEAR_WEIGHTS = [1, 0.5, 0.25]
/** Au-delà (20 concerts par page), on arrête de compter (garde le quota setlist.fm de 1 440 requêtes/jour). */
const MAX_SETLIST_PAGES = 12
/** Une mesure (vues + concerts) reste valable 6 jours : chaque artiste est remesuré une fois par semaine. */
const MEASURE_MAX_AGE_MS = 6 * 24 * 3600 * 1000

const args = process.argv.slice(2)
const resolveOnly = args.includes('--resolve-only')
const dryRun = args.includes('--dry-run')
const limitArg = args.find((a) => a.startsWith('--limit='))
const limit = limitArg ? Number(limitArg.split('=')[1]) : Infinity

const contact = process.env.RAPDEX_CONTACT?.trim()
// En-tête HTTP : caractères simples uniquement (pas d'accents).
const USER_AGENT = contact ? `RapDex/1.0 ( ${contact} )` : 'RapDex/1.0 (rarity script, hobby project)'

// ---------- Outils ----------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Lit un fichier texte, sans l'éventuel BOM ajouté par certains éditeurs Windows. */
const readText = async (path) => (await readFile(path, 'utf8')).replace(/^﻿/, '')

/** Un appel au plus toutes les `gapMs` millisecondes pour chaque service. */
function throttle(gapMs) {
  let next = 0
  return async () => {
    const now = Date.now()
    const at = Math.max(now, next)
    next = at + gapMs
    await sleep(at - now)
  }
}

const waitMusicBrainz = throttle(1100) // 1 requête/s
const waitWikimedia = throttle(1000) // Wikimedia limite les scripts sans contact : 1 requête/s
const waitSetlist = throttle(600) // 2 requêtes/s max

/** fetch JSON avec réessais quand le service répond « trop de requêtes » (429/503). 404 → null. */
async function getJson(url, { wait, headers = {} }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await wait()
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers } })
    if (response.status === 429 || response.status === 503) {
      // Attente qui s'allonge : 5 s, 10 s, 15 s, 20 s.
      await sleep(5000 * (attempt + 1))
      continue
    }
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} — ${new URL(url).host}`)
    return response.json()
  }
  throw new Error(`Toujours refusé après 5 essais : ${new URL(url).host}`)
}

// ---------- 1. Nom → MBID (MusicBrainz) ----------

/** « Angèle » → « angele », « Fred again.. » → « fredagain » : pour comparer des noms. */
const fold = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

/**
 * Le premier résultat n'est pas toujours le bon (« Dave » donnait Dave Matthews Band, « Tyla » un
 * rockeur anglais). On garde seulement les artistes dont le nom (ou un alias) est exactement celui
 * cherché, et parmi eux le plus connu (le plus de votes sur ses styles). Aucun nom exact : null,
 * et il faut préciser le MBID dans seed-artists.txt (« Nom | MBID »).
 */
async function resolveMbid(name) {
  const query = encodeURIComponent(`artist:"${name.replace(/"/g, '')}"`)
  const data = await getJson(`https://musicbrainz.org/ws/2/artist?fmt=json&limit=15&query=${query}`, {
    wait: waitMusicBrainz,
  })
  const target = fold(name)
  const votes = (a) => (a.tags ?? []).reduce((sum, t) => sum + (t.count ?? 0), 0)
  const exact = (data?.artists ?? []).filter(
    (a) => fold(a.name) === target || (a.aliases ?? []).some((al) => fold(al.name) === target),
  )
  const best = exact.sort((a, b) => votes(b) - votes(a))[0]
  return best ? { mbid: best.id, mbName: best.name } : { mbid: null }
}

// ---------- 2. MBID → Wikidata → pages Wikipédia ----------

/** Lien Wikidata de la fiche MusicBrainz (« https://www.wikidata.org/wiki/Q96386530 » → « Q96386530 »). */
async function resolveWikidata(mbid) {
  const data = await getJson(`https://musicbrainz.org/ws/2/artist/${mbid}?fmt=json&inc=url-rels`, {
    wait: waitMusicBrainz,
  })
  const link = data?.relations?.find((r) => r.type === 'wikidata')?.url?.resource
  return link?.match(/Q\d+$/)?.[0] ?? null
}

/** Titres des pages Wikipédia française et anglaise, 50 fiches Wikidata par requête. */
async function resolveWikipediaTitles(qids) {
  const titles = {}
  for (let i = 0; i < qids.length; i += 50) {
    const ids = qids.slice(i, i + 50).join('|')
    const data = await getJson(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=sitelinks&sitefilter=frwiki|enwiki&ids=${ids}`,
      { wait: waitWikimedia },
    )
    for (const [qid, entity] of Object.entries(data?.entities ?? {})) {
      titles[qid] = { fr: entity.sitelinks?.frwiki?.title ?? null, en: entity.sitelinks?.enwiki?.title ?? null }
    }
  }
  return titles
}

// ---------- 3. Demande : vues Wikipédia sur 12 mois ----------

const pad = (n) => String(n).padStart(2, '0')

/** Les 12 derniers mois complets : du 1er du mois il y a 12 mois au dernier jour du mois dernier. */
function lastTwelveMonths(now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)) // dernier jour du mois dernier
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1))
  const fmt = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`
  return { start: fmt(start), end: fmt(end) }
}

const PERIOD = lastTwelveMonths()

/** Vues humaines (hors robots) d'une page sur les 12 derniers mois ; 0 si la page n'a pas de données. */
async function pageViews(project, title) {
  if (!title) return 0
  const article = encodeURIComponent(title.replace(/ /g, '_'))
  const data = await getJson(
    `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${project}/all-access/user/${article}/monthly/${PERIOD.start}/${PERIOD.end}`,
    { wait: waitWikimedia },
  )
  return (data?.items ?? []).reduce((sum, item) => sum + item.views, 0)
}

// ---------- 4. Offre : concerts des 3 dernières années (setlist.fm) ----------

/** « 21-06-2026 » → Date */
const parseSetlistDate = (s) => {
  const [d, m, y] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

/**
 * Nombre de concerts par année glissante : [12 derniers mois, 12-24 mois, 24-36 mois].
 * Les concerts à venir (dates futures) ne comptent pas.
 */
async function concertsByYear(mbid) {
  const key = process.env.SETLISTFM_API_KEY
  const now = new Date()
  const yearsAgo = (n) => {
    const d = new Date(now)
    d.setUTCFullYear(d.getUTCFullYear() - n)
    return d
  }
  const limits = [yearsAgo(1), yearsAgo(2), yearsAgo(3)]

  const counts = [0, 0, 0]
  for (let page = 1; page <= MAX_SETLIST_PAGES; page++) {
    const data = await getJson(`https://api.setlist.fm/rest/1.0/artist/${mbid}/setlists?p=${page}`, {
      wait: waitSetlist,
      headers: { 'x-api-key': key, 'Accept-Language': 'fr' },
    })
    const setlists = data?.setlist ?? []
    if (setlists.length === 0) break
    let reachedOld = false
    for (const s of setlists) {
      const date = parseSetlistDate(s.eventDate)
      if (date > now) continue
      const year = limits.findIndex((limit) => date >= limit)
      if (year === -1) {
        reachedOld = true
        break
      }
      counts[year]++
    }
    // Les setlists arrivent de la plus récente à la plus ancienne.
    if (reachedOld || page * data.itemsPerPage >= data.total) break
  }
  return counts
}

/** Offre pondérée : les concerts récents comptent plus (voir YEAR_WEIGHTS). */
const weightedSupply = (counts) => counts.reduce((sum, n, i) => sum + n * YEAR_WEIGHTS[i], 0)

// ---------- 5. Artistes collectionnés par les joueurs (Supabase) ----------

/**
 * Les artistes présents dans les collections des joueurs : [{ artist_id, name }].
 * Fonction collected_artists de supabase/schema.sql (ni joueurs ni nombres, juste les artistes).
 * Renvoie [] si Supabase n'est pas configuré ou ne répond pas : le calcul se fait alors sans eux.
 */
async function collectedArtists() {
  const url = process.env.VITE_SUPABASE_URL?.trim()
  const key = (process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY)?.trim()
  if (!url || !key) {
    console.log('Supabase non configuré : seulement les artistes de seed-artists.txt.')
    return []
  }
  try {
    const response = await fetch(`${url}/rest/v1/rpc/collected_artists`, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
    })
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
    const rows = await response.json()
    return Array.isArray(rows) ? rows.filter((r) => typeof r.artist_id === 'string' && typeof r.name === 'string') : []
  } catch (err) {
    console.log(`  ! Supabase : ${err.message} (calcul sans les artistes des joueurs)`)
    return []
  }
}

// ---------- Programme principal ----------

/**
 * @typedef {{
 *   mbid: string|null, mbName?: string, wikidata?: string|null, wikiFr?: string|null, wikiEn?: string|null,
 *   fromPlayers?: boolean, views?: number, concerts?: number[], measuredAt?: string
 * }} CacheEntry
 */

async function main() {
  // Une ligne = « Nom » ou « Nom | MBID » (MBID imposé pour les homonymes).
  const lines = (await readText(SEED_FILE))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .slice(0, limit)
    .map((l) => l.split('|').map((part) => part.trim()))
  const pinned = new Map(lines.filter(([, mbid]) => mbid).map(([name, mbid]) => [name, mbid]))

  /** @type {Record<string, CacheEntry>} */
  let cache = {}
  try {
    cache = JSON.parse(await readText(CACHE_FILE))
  } catch {
    // Premier lancement : pas encore de cache.
  }
  const saveCache = () => writeFile(CACHE_FILE, JSON.stringify(sortKeys(cache), null, 2) + '\n')

  // 0. MBID imposés dans seed-artists.txt : on remplace l'ancienne association (et ses pages Wikipédia).
  for (const [name, mbid] of pinned) {
    if (cache[name]?.mbid !== mbid) {
      console.log(`MBID imposé pour ${name} : ${mbid}`)
      cache[name] = { mbid }
    }
  }

  // Les artistes suivis : la liste, ceux des joueurs déjà vus (gardés même si la carte a été retirée,
  // pour que leur rareté ne disparaisse pas), et ceux des joueurs arrivés depuis le dernier calcul.
  const seed = lines.map(([name]) => name)
  const followed = new Set(seed)
  if (limit === Infinity) {
    for (const [key, entry] of Object.entries(cache)) if (entry.fromPlayers) followed.add(key)
  }
  /** Artistes que seul Spotify connaît (« spotify:… ») : ni MusicBrainz, ni Wikipédia, ni setlist.fm. */
  const spotifyOnly = new Set()
  const collected = limit === Infinity ? await collectedArtists() : []
  if (collected.length) {
    const byMbid = new Map(Object.entries(cache).filter(([, e]) => e.mbid).map(([key, e]) => [e.mbid, key]))
    let fresh = 0
    for (const { artist_id: id, name } of collected) {
      if (id.startsWith('spotify:')) {
        spotifyOnly.add(id)
        continue
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) continue
      let key = byMbid.get(id)
      if (!key) {
        // Même nom qu'un autre artiste suivi (homonyme) : on ajoute le début du MBID au nom.
        key = cache[name] ? `${name} [${id.slice(0, 8)}]` : name
        cache[key] = { mbid: id, mbName: name, fromPlayers: true }
        byMbid.set(id, key)
        fresh++
      }
      followed.add(key)
    }
    console.log(`Collections des joueurs : ${collected.length} artistes, dont ${fresh} nouveaux à suivre.`)
  }
  const artists = [...followed]
  await saveCache()

  // 1. MBID des nouveaux artistes de la liste
  const missing = artists.filter((name) => !(name in cache))
  if (missing.length) console.log(`MusicBrainz : recherche de ${missing.length} MBID…`)
  let failuresInARow = 0
  for (const name of missing) {
    try {
      cache[name] = await resolveMbid(name)
      failuresInARow = 0
    } catch (err) {
      // MusicBrainz refuse (trop de requêtes) : on saute, ce sera retenté au prochain calcul.
      console.log(`  ! ${name} : ${err.message}`)
      if (++failuresInARow >= 3) {
        console.log("  MusicBrainz refuse trop souvent : on s'arrête là pour les MBID, la suite au prochain calcul.")
        break
      }
      continue
    }
    console.log(`  ${cache[name].mbid ? '✓' : '✗'} ${name}${cache[name].mbName && cache[name].mbName !== name ? ` (${cache[name].mbName})` : ''}`)
    // Sauvegarde au fur et à mesure : un arrêt en cours de route ne perd rien.
    await saveCache()
  }

  // 2. Lien Wikidata (via MusicBrainz) puis titres des pages Wikipédia
  const needWikidata = artists.filter((name) => cache[name]?.mbid && cache[name].wikidata === undefined)
  if (needWikidata.length) console.log(`MusicBrainz : liens Wikidata de ${needWikidata.length} artistes…`)
  failuresInARow = 0
  for (const name of needWikidata) {
    try {
      cache[name].wikidata = await resolveWikidata(cache[name].mbid)
      failuresInARow = 0
      await saveCache()
    } catch (err) {
      console.log(`  ! ${name} : ${err.message}`)
      if (++failuresInARow >= 3) break
    }
  }
  const needTitles = artists.filter((name) => cache[name]?.wikidata && cache[name].wikiFr === undefined)
  if (needTitles.length) {
    console.log(`Wikidata : pages Wikipédia de ${needTitles.length} artistes…`)
    const titles = await resolveWikipediaTitles([...new Set(needTitles.map((n) => cache[n].wikidata))])
    for (const name of needTitles) {
      const t = titles[cache[name].wikidata]
      if (t) Object.assign(cache[name], { wikiFr: t.fr, wikiEn: t.en })
    }
    await saveCache()
  }

  const notFound = artists.filter((name) => name in cache && !cache[name].mbid)
  const pending = artists.filter(
    (name) => !(name in cache) || (cache[name].mbid && (cache[name].wikidata === undefined || (cache[name].wikidata && cache[name].wikiFr === undefined))),
  )
  if (notFound.length) {
    console.log(`Introuvables sur MusicBrainz (sans rareté) : ${notFound.join(', ')}`)
    console.log('  → précise leur MBID dans seed-artists.txt : « Nom | MBID »')
  }
  if (pending.length) console.log(`À compléter au prochain calcul : ${pending.join(', ')}`)
  if (resolveOnly) return

  // 3 et 4. Demande (vues Wikipédia en français) et offre (concerts sur 3 ans), au plus une fois par semaine
  const now = Date.now()
  const measurable = artists.filter((name) => cache[name]?.mbid && cache[name].wikiFr)
  const isFresh = (e) => e.measuredAt && now - Date.parse(e.measuredAt) < MEASURE_MAX_AGE_MS && e.views !== undefined
  const todo = measurable.filter((name) => !isFresh(cache[name]))
  console.log(
    `\nVues Wikipédia (fr) du ${PERIOD.start} au ${PERIOD.end}, concerts des 3 dernières années : ` +
      `${todo.length} artistes à mesurer, ${measurable.length - todo.length} déjà mesurés cette semaine.`,
  )
  if (todo.length && !process.env.SETLISTFM_API_KEY) {
    throw new Error('Variable SETLISTFM_API_KEY manquante (mets ta clé setlist.fm dans .env.local, voir .env.example).')
  }
  const failed = []
  for (const [pass, names] of [
    [1, todo],
    [2, failed],
  ]) {
    if (pass === 2) {
      if (failed.length === 0) break
      // Wikimedia ou setlist.fm a refusé quelques artistes (trop de requêtes) : on attend et on réessaie.
      console.log(`\nNouvel essai dans 30 s pour : ${failed.join(', ')}`)
      await sleep(30_000)
    }
    for (const name of [...names]) {
      if (pass === 2) failed.splice(failed.indexOf(name), 1)
      const entry = cache[name]
      try {
        const views = await pageViews('fr.wikipedia', entry.wikiFr)
        // Aucune vue : inutile de compter les concerts, l'artiste sera « commune ».
        const concerts = views === 0 ? [0, 0, 0] : await concertsByYear(entry.mbid)
        Object.assign(entry, { views, concerts, measuredAt: new Date().toISOString() })
        await saveCache()
        console.log(`  ${name} : ${views.toLocaleString('fr-FR')} vues, concerts ${concerts.join(' / ')}`)
      } catch (err) {
        console.log(`  ! ${name} : ${err.message}`)
        if (pass === 1) failed.push(name)
      }
    }
  }
  if (failed.length) console.log(`Pas mesurés cette fois (ancienne mesure gardée s'il y en a une) : ${failed.join(', ')}`)

  // Score de chaque artiste mesuré (mesure du jour, ou d'il y a moins d'une semaine, ou la dernière connue)
  const rows = []
  /** Mesurables sans demande, ou sans page Wikipédia française : « commune ». */
  const unscored = []
  for (const name of artists) {
    const entry = cache[name]
    if (!entry?.mbid) continue
    const noFrPage = entry.wikidata === null || (entry.wikidata && entry.wikiFr === null)
    if (noFrPage || entry.views === 0) {
      unscored.push({ name: entry.fromPlayers ? `${name} ★` : name, mbid: entry.mbid, reason: noFrPage ? 'pas de page Wikipédia française' : 'aucune vue' })
      continue
    }
    if (!entry.views || !entry.concerts) continue // jamais mesuré (panne) : pas de rareté cette fois
    const supply = weightedSupply(entry.concerts)
    rows.push({
      name: entry.fromPlayers ? `${name} ★` : name,
      mbid: entry.mbid,
      views: entry.views,
      concerts: entry.concerts,
      supply,
      score: entry.views / (supply + 1),
    })
  }
  if (rows.length === 0) throw new Error('Aucun artiste calculé : rien à écrire.')

  // 5. Classement par centiles (meilleur score = plus rare)
  rows.sort((a, b) => b.score - a.score)
  rows.forEach((row, i) => {
    const share = (i + 1) / rows.length
    row.rarity = TIERS.find((t) => share <= t.upTo).rarity
  })

  // 6. Fichiers de sortie
  const rarity = sortKeys({
    ...Object.fromEntries(unscored.map((u) => [u.mbid, 'commune'])),
    ...Object.fromEntries([...spotifyOnly].map((id) => [id, 'commune'])),
    ...Object.fromEntries(rows.map((r) => [r.mbid, r.rarity])),
  })
  if (!dryRun) await writeFile(OUTPUT_FILE, JSON.stringify(rarity, null, 2) + '\n')
  await writeFile(REPORT_FILE, report(rows, unscored, spotifyOnly.size))

  const counts = TIERS.map((t) => `${rows.filter((r) => r.rarity === t.rarity).length} ${t.rarity}`).join(', ')
  console.log(
    `\n${dryRun ? `Essai (${OUTPUT_FILE} inchangé)` : OUTPUT_FILE} : ${Object.keys(rarity).length} artistes ` +
      `(classés : ${counts} ; « commune » sans mesure possible : ${unscored.length + spotifyOnly.size}).`,
  )
  console.log(`Rapport : ${REPORT_FILE}`)
}

function sortKeys(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))
}

function report(rows, unscored, spotifyOnlyCount) {
  const date = new Date().toISOString().slice(0, 10)
  const fmt = (n) => Math.round(n).toLocaleString('fr-FR')
  const lines = [
    `# Rareté RapDex — ${date}`,
    '',
    `Score = vues de la page Wikipédia française (du ${PERIOD.start} au ${PERIOD.end}) ÷ (offre + 1).`,
    `Offre = concerts des 12 derniers mois × ${YEAR_WEIGHTS[0]} + de l'année d'avant × ${YEAR_WEIGHTS[1]} + de celle d'encore avant × ${YEAR_WEIGHTS[2]}.`,
    'Du plus rare au plus commun. ★ : artiste ajouté par un joueur (hors seed-artists.txt).',
    '',
    '| # | Artiste | Vues Wikipédia (fr) | Concerts (0-12 / 12-24 / 24-36 mois) | Offre | Score | Rareté |',
    '| --- | --- | ---: | :---: | ---: | ---: | --- |',
    ...rows.map(
      (r, i) =>
        `| ${i + 1} | ${r.name} | ${fmt(r.views)} | ${r.concerts.join(' / ')} | ${r.supply} | ${fmt(r.score)} | ${r.rarity} |`,
    ),
    '',
    `## « Commune » sans mesure possible (${unscored.length + spotifyOnlyCount})`,
    '',
    ...unscored.map((u) => `- ${u.name} : ${u.reason}`),
    ...(spotifyOnlyCount ? [`- ${spotifyOnlyCount} artiste(s) connu(s) seulement de Spotify`] : []),
    '',
  ]
  return lines.join('\n')
}

main().catch((err) => {
  console.error(`\nErreur : ${err.message}`)
  process.exit(1)
})
