#!/usr/bin/env node
/**
 * Script de rareté RapDex — à lancer une fois par semaine (GitHub Actions : .github/workflows/rarity.yml).
 *
 * Rareté = demande ÷ offre
 *        = vues Wikipédia sur 12 mois (pages française + anglaise) ÷ (concerts des 12 derniers mois + 1)
 * Puis classement par centiles : 3 % légendaire, 12 % épique, 25 % rare, 60 % commune.
 *
 * Toutes les sources sont gratuites et ouvertes, sauf setlist.fm qui demande une clé (gratuite).
 * - MusicBrainz : nom → MBID, puis lien vers la fiche Wikidata de l'artiste
 * - Wikidata : titres des pages Wikipédia française et anglaise
 * - Wikipédia (API des statistiques de vues de Wikimedia) : la demande
 * - setlist.fm : l'offre (concerts)
 *
 * Entrées :  scripts/seed-artists.txt   un nom d'artiste par ligne (la liste à suivre)
 *            scripts/artists.json       cache nom → MBID, Wikidata, pages Wikipédia (rempli automatiquement)
 * Sorties :  public/rarity.json         { "<mbid>": "legendaire", ... } lu par l'appli
 *            scripts/rarity-report.md   tableau pour vérifier que le classement est crédible
 *
 * Variables d'environnement (lues aussi dans .env.local avec npm run rarity) :
 *   SETLISTFM_API_KEY   clé API setlist.fm (gratuite, usage non commercial : https://www.setlist.fm/settings/api)
 *   RAPDEX_CONTACT      (optionnel) une adresse ou une URL de contact, demandée par MusicBrainz et Wikimedia
 *
 * Options :
 *   --resolve-only      seulement compléter le cache (MBID, Wikidata, pages Wikipédia) : pas besoin de clé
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
const waitWikimedia = throttle(400) // Wikimedia limite les scripts sans contact : on reste prudent
const waitSetlist = throttle(600) // 2 requêtes/s max

/** fetch JSON avec réessais quand le service répond « trop de requêtes » (429/503). 404 → null. */
async function getJson(url, { wait, headers = {} }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await wait()
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers } })
    if (response.status === 429 || response.status === 503) {
      await sleep(2000 * (attempt + 1))
      continue
    }
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} — ${new URL(url).host}`)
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

// ---------- 4. Offre : concerts des 12 derniers mois (setlist.fm) ----------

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

  /** @type {Record<string, {mbid: string|null, mbName?: string, wikidata?: string|null, wikiFr?: string|null, wikiEn?: string|null}>} */
  let cache = {}
  try {
    cache = JSON.parse(await readText(CACHE_FILE))
  } catch {
    // Premier lancement : pas encore de cache.
  }
  const saveCache = () => writeFile(CACHE_FILE, JSON.stringify(sortKeys(cache), null, 2) + '\n')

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
  const needWikidata = seed.filter((name) => cache[name]?.mbid && cache[name].wikidata === undefined)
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
  const needTitles = seed.filter((name) => cache[name]?.wikidata && cache[name].wikiFr === undefined)
  if (needTitles.length) {
    console.log(`Wikidata : pages Wikipédia de ${needTitles.length} artistes…`)
    const titles = await resolveWikipediaTitles([...new Set(needTitles.map((n) => cache[n].wikidata))])
    for (const name of needTitles) {
      const t = titles[cache[name].wikidata]
      if (t) Object.assign(cache[name], { wikiFr: t.fr, wikiEn: t.en })
    }
    await saveCache()
  }

  const notFound = seed.filter((name) => name in cache && !cache[name].mbid)
  const noWiki = seed.filter((name) => cache[name]?.mbid && cache[name].wikidata !== undefined && !cache[name].wikiFr && !cache[name].wikiEn)
  const pending = seed.filter((name) => !(name in cache) || (cache[name].mbid && cache[name].wikidata === undefined))
  if (notFound.length) console.log(`Introuvables sur MusicBrainz (donc « commune ») : ${notFound.join(', ')}`)
  if (noWiki.length) console.log(`Sans page Wikipédia (donc « commune ») : ${noWiki.join(', ')}`)
  if (pending.length) console.log(`À compléter au prochain calcul : ${pending.length} artistes`)
  if (resolveOnly) return

  if (!process.env.SETLISTFM_API_KEY) {
    throw new Error('Variable SETLISTFM_API_KEY manquante (mets ta clé setlist.fm dans .env.local, voir .env.example).')
  }

  // 3 et 4. Demande (vues Wikipédia) et offre (concerts) pour chaque artiste
  console.log(`\nVues Wikipédia du ${PERIOD.start} au ${PERIOD.end}, concerts des 12 derniers mois :`)
  const rows = []
  const failed = []
  const todo = seed.filter((name) => cache[name]?.mbid && (cache[name].wikiFr || cache[name].wikiEn))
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
        const viewsFr = await pageViews('fr.wikipedia', entry.wikiFr)
        const viewsEn = await pageViews('en.wikipedia', entry.wikiEn)
        const views = viewsFr + viewsEn
        if (views === 0) {
          console.log(`  ? ${name} : aucune vue Wikipédia, ignoré`)
          continue
        }
        const concerts = await concertsLastYear(entry.mbid)
        const score = views / (concerts + 1)
        rows.push({ name, mbid: entry.mbid, views, concerts, score })
        console.log(`  ${name} : ${views.toLocaleString('fr-FR')} vues, ${concerts} concerts → ${Math.round(score).toLocaleString('fr-FR')}`)
      } catch (err) {
        console.log(`  ! ${name} : ${err.message}`)
        if (pass === 1) failed.push(name)
      }
    }
  }
  if (failed.length) console.log(`Toujours refusés (« commune » cette semaine) : ${failed.join(', ')}`)
  if (rows.length === 0) throw new Error('Aucun artiste calculé : rien à écrire.')

  // 5. Classement par centiles (meilleur score = plus rare)
  rows.sort((a, b) => b.score - a.score)
  rows.forEach((row, i) => {
    const share = (i + 1) / rows.length
    row.rarity = TIERS.find((t) => share <= t.upTo).rarity
  })

  // 6. Fichiers de sortie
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
    `Score = vues Wikipédia (fr + en, du ${PERIOD.start} au ${PERIOD.end}) ÷ (concerts des 12 derniers mois + 1).`,
    'Du plus rare au plus commun.',
    '',
    '| # | Artiste | Vues Wikipédia | Concerts (12 mois) | Score | Rareté |',
    '| --- | --- | ---: | ---: | ---: | --- |',
    ...rows.map((r, i) => `| ${i + 1} | ${r.name} | ${fmt(r.views)} | ${r.concerts} | ${fmt(r.score)} | ${r.rarity} |`),
    '',
  ]
  return lines.join('\n')
}

main().catch((err) => {
  console.error(`\nErreur : ${err.message}`)
  process.exit(1)
})
