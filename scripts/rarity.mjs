#!/usr/bin/env node
/**
 * Script de rareté RapDex — à lancer une fois par semaine (GitHub Actions : .github/workflows/rarity.yml).
 *
 * Rareté = demande ÷ offre = auditeurs Last.fm ÷ (concerts des 12 derniers mois sur setlist.fm + 1)
 * Puis classement par centiles : 3 % légendaire, 12 % épique, 25 % rare, 60 % commune.
 *
 * Entrées :  scripts/seed-artists.txt   un nom d'artiste par ligne (la liste à suivre)
 *            scripts/artists.json       cache nom → MBID (rempli automatiquement via MusicBrainz)
 * Sorties :  public/rarity.json         { "<mbid>": "legendaire", ... } lu par l'appli
 *            scripts/rarity-report.md   tableau pour vérifier que le classement est crédible
 *
 * Variables d'environnement :
 *   LASTFM_API_KEY      clé API Last.fm (gratuite : https://www.last.fm/api/account/create)
 *   SETLISTFM_API_KEY   clé API setlist.fm (gratuite, usage non commercial : https://www.setlist.fm/settings/api)
 *   RAPDEX_CONTACT      (optionnel) une adresse ou une URL de contact, demandée par MusicBrainz dans le User-Agent
 *
 * Options :
 *   --resolve-only      seulement trouver les MBID des nouveaux artistes (pas besoin des clés)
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
/** Au-delà, on arrête de compter les concerts (garde le quota setlist.fm de 1 440 requêtes/jour). */
const MAX_SETLIST_PAGES = 10

const args = process.argv.slice(2)
const resolveOnly = args.includes('--resolve-only')
const limitArg = args.find((a) => a.startsWith('--limit='))
const limit = limitArg ? Number(limitArg.split('=')[1]) : Infinity

const contact = process.env.RAPDEX_CONTACT?.trim()
const USER_AGENT = contact ? `RapDex/1.0 ( ${contact} )` : 'RapDex/1.0'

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
const waitLastfm = throttle(250) // 5 requêtes/s max
const waitSetlist = throttle(600) // 2 requêtes/s max

/** fetch JSON avec réessais quand le service répond « trop de requêtes » (429/503). */
async function getJson(url, { wait, headers = {} }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await wait()
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers } })
    if (response.status === 429 || response.status === 503) {
      await sleep(2000 * (attempt + 1))
      continue
    }
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} — ${url.replace(/api_key=[^&]+/, 'api_key=…')}`)
    return response.json()
  }
  throw new Error(`Toujours refusé après 5 essais : ${new URL(url).host}`)
}

// ---------- 1. Nom → MBID (MusicBrainz) ----------

async function resolveMbid(name) {
  const query = encodeURIComponent(`artist:"${name.replace(/"/g, '')}"`)
  const data = await getJson(`https://musicbrainz.org/ws/2/artist?fmt=json&limit=3&query=${query}`, {
    wait: waitMusicBrainz,
  })
  const best = data?.artists?.[0]
  return best && best.score >= 90 ? { mbid: best.id, mbName: best.name } : { mbid: null }
}

// ---------- 2. Demande : auditeurs Last.fm ----------

async function lastfmListeners(artist) {
  const key = process.env.LASTFM_API_KEY
  const base = `https://ws.audioscrobbler.com/2.0/?method=artist.getinfo&format=json&api_key=${key}`
  // Par MBID d'abord ; Last.fm ne les connaît pas tous, alors on retente par le nom.
  let data = await getJson(`${base}&mbid=${artist.mbid}`, { wait: waitLastfm })
  if (!data?.artist) {
    data = await getJson(`${base}&autocorrect=1&artist=${encodeURIComponent(artist.name)}`, { wait: waitLastfm })
  }
  const listeners = Number(data?.artist?.stats?.listeners)
  return Number.isFinite(listeners) ? listeners : null
}

// ---------- 3. Offre : concerts des 12 derniers mois (setlist.fm) ----------

/** « 21-06-2026 » → Date */
const parseSetlistDate = (s) => {
  const [d, m, y] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

async function concertsLastYear(mbid) {
  const key = process.env.SETLISTFM_API_KEY
  const now = new Date()
  const cutoff = new Date(now)
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1)

  let count = 0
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
      if (date < cutoff) {
        reachedOld = true
        break
      }
      if (date <= now) count++
    }
    // Les setlists arrivent de la plus récente à la plus ancienne.
    if (reachedOld || page * data.itemsPerPage >= data.total) break
  }
  return count
}

// ---------- Programme principal ----------

async function main() {
  const seed = (await readText(SEED_FILE))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .slice(0, limit)

  /** @type {Record<string, {mbid: string|null, mbName?: string}>} */
  let cache = {}
  try {
    cache = JSON.parse(await readText(CACHE_FILE))
  } catch {
    // Premier lancement : pas encore de cache.
  }

  // 1. MBID des nouveaux artistes
  const missing = seed.filter((name) => !(name in cache))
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
        console.log('  MusicBrainz refuse trop souvent : on s\'arrête là pour les MBID, la suite au prochain calcul.')
        break
      }
      continue
    }
    console.log(`  ${cache[name].mbid ? '✓' : '✗'} ${name}${cache[name].mbName && cache[name].mbName !== name ? ` (${cache[name].mbName})` : ''}`)
    // Sauvegarde au fur et à mesure : un arrêt en cours de route ne perd rien.
    await writeFile(CACHE_FILE, JSON.stringify(sortKeys(cache), null, 2) + '\n')
  }
  const notFound = seed.filter((name) => name in cache && !cache[name].mbid)
  const pending = seed.filter((name) => !(name in cache))
  if (notFound.length) console.log(`Introuvables sur MusicBrainz (donc « commune ») : ${notFound.join(', ')}`)
  if (pending.length) console.log(`MBID à chercher au prochain calcul : ${pending.length} artistes`)
  if (resolveOnly) return

  for (const name of ['LASTFM_API_KEY', 'SETLISTFM_API_KEY']) {
    if (!process.env[name]) throw new Error(`Variable ${name} manquante (voir l'en-tête du script).`)
  }

  // 2 et 3. Demande et offre pour chaque artiste
  const rows = []
  for (const name of seed) {
    const mbid = cache[name]?.mbid
    if (!mbid) continue
    try {
      const listeners = await lastfmListeners({ mbid, name })
      if (listeners === null) {
        console.log(`  ? ${name} : inconnu de Last.fm, ignoré`)
        continue
      }
      const concerts = await concertsLastYear(mbid)
      const score = listeners / (concerts + 1)
      rows.push({ name, mbid, listeners, concerts, score })
      console.log(`  ${name} : ${listeners.toLocaleString('fr-FR')} auditeurs, ${concerts} concerts → ${Math.round(score).toLocaleString('fr-FR')}`)
    } catch (err) {
      console.log(`  ! ${name} : ${err.message}`)
    }
  }
  if (rows.length === 0) throw new Error('Aucun artiste calculé : rien à écrire.')

  // 4. Classement par centiles (meilleur score = plus rare)
  rows.sort((a, b) => b.score - a.score)
  rows.forEach((row, i) => {
    const share = (i + 1) / rows.length
    row.rarity = TIERS.find((t) => share <= t.upTo).rarity
  })

  // 5. Fichiers de sortie
  const rarity = sortKeys(Object.fromEntries(rows.map((r) => [r.mbid, r.rarity])))
  await writeFile(OUTPUT_FILE, JSON.stringify(rarity, null, 2) + '\n')
  await writeFile(REPORT_FILE, report(rows))

  const counts = TIERS.map((t) => `${rows.filter((r) => r.rarity === t.rarity).length} ${t.rarity}`).join(', ')
  console.log(`\n${OUTPUT_FILE} : ${rows.length} artistes (${counts}).`)
}

function sortKeys(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))
}

function report(rows) {
  const date = new Date().toISOString().slice(0, 10)
  const fmt = (n) => Math.round(n).toLocaleString('fr-FR')
  const lines = [
    `# Rareté RapDex — ${date}`,
    '',
    'Score = auditeurs Last.fm ÷ (concerts des 12 derniers mois + 1). Du plus rare au plus commun.',
    '',
    '| # | Artiste | Auditeurs | Concerts (12 mois) | Score | Rareté |',
    '| --- | --- | ---: | ---: | ---: | --- |',
    ...rows.map((r, i) => `| ${i + 1} | ${r.name} | ${fmt(r.listeners)} | ${r.concerts} | ${fmt(r.score)} | ${r.rarity} |`),
    '',
  ]
  return lines.join('\n')
}

main().catch((err) => {
  console.error(`\nErreur : ${err.message}`)
  process.exit(1)
})
