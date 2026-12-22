#!/usr/bin/env node
/**
 * Boosters de festivals : prépare le programme d'un festival pour l'appli (npm run festivals).
 * À lancer à la main quand on ajoute un festival ou qu'on corrige sa liste.
 *
 * Entrée :  scripts/festivals/<festival>.txt     le programme (format expliqué en haut de chaque fichier)
 * Sortie :  src/data/festivals/<festival>.json   ce que l'appli affiche (src/lib/editions.ts)
 *
 * Chaque artiste est donné avec son identifiant (MBID, ou « spotify:… »), jamais trouvé par son nom ici :
 * un petit nom de festival a souvent un homonyme. Même règle que l'appli (src/lib/eligibility.ts) : sans
 * identifiant, sans compte Spotify ou avec moins de MIN_FANS fans Deezer, il n'est pas dans le booster.
 *
 * Ce que le catalogue sait déjà (scripts/catalog.json) n'est pas redemandé, ni ce qui est déjà dans le
 * fichier de sortie. Un service muet : l'artiste est signalé, relancer le script le complète.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'

const SOURCE_DIR = 'scripts/festivals'
const OUTPUT_DIR = 'src/data/festivals'
/** Même seuil que src/lib/eligibility.ts. */
const MIN_FANS = 30
const USER_AGENT = 'RapDex/1.0 (festival script, hobby project)'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const readText = async (path) => (await readFile(path, 'utf8')).replace(/^\ufeff/, '')
const key = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

async function getJson(url, gapMs) {
  // MusicBrainz refuse souvent quatre demandes sur cinq (503, « réessayez dans 1 s ») : on insiste, sans aller plus vite.
  for (let attempt = 0; attempt < 25; attempt++) {
    await sleep(attempt === 0 ? gapMs : Math.max(gapMs, 1100))
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null)
    if (response?.ok) return response.json()
    if (response?.status === 404) return null
  }
  throw new Error(`pas de réponse de ${new URL(url).host}`)
}

// Genre : même règle que guessGenre dans src/lib/musicbrainz.ts et scripts/catalog.mjs.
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

/** Une ligne d'artiste : « Nom | identifiant | genre | identifiant Spotify » (les deux derniers facultatifs). */
function parse(text) {
  const info = {}
  const days = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('==')) days.push({ name: line.slice(2).trim(), stages: [] })
    else if (line.startsWith('--')) days.at(-1).stages.push({ name: line.slice(2).trim(), artists: [] })
    else if (days.length === 0) {
      const [label, ...value] = line.split(':')
      info[label.trim()] = value.join(':').trim()
    } else {
      const [name, id, genre, spotifyId] = line.split('|').map((part) => part.trim())
      days.at(-1).stages.at(-1).artists.push({ name, id, genre, spotifyId })
    }
  }
  return { info, days }
}

/**
 * Le compte Spotify de ces artistes d'après Wikidata (un seul : sinon pas d'avis). Passe avant MusicBrainz,
 * qui en liste parfois plusieurs, le premier presque vide (Gazo, DA Uzi, Ty Dolla $ign).
 */
async function wikidataAccounts(mbids) {
  const accounts = new Map()
  for (let i = 0; i < mbids.length; i += 80) {
    const values = mbids.slice(i, i + 80).map((m) => `"${m}"`).join(' ')
    const query = `SELECT ?mbid (GROUP_CONCAT(DISTINCT ?sp) AS ?sps) WHERE {
      VALUES ?mbid { ${values} } ?item wdt:P434 ?mbid; wdt:P1902 ?sp. } GROUP BY ?mbid`
    const data = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, 1000)
    for (const row of data.results.bindings) {
      const sps = row.sps.value.split(' ').filter(Boolean)
      if (sps.length === 1) accounts.set(row.mbid.value, sps[0])
    }
  }
  return accounts
}

/** L'artiste prêt pour l'appli, ou la raison de son absence (une phrase). */
async function check(artist, catalog, before, accounts) {
  const { id, name } = artist
  if (!id) return 'pas identifié'
  const known = catalog[id]
  let spotifyId =
    artist.spotifyId || (id.startsWith('spotify:') ? id.slice('spotify:'.length) : (accounts.get(id) ?? known?.spotifyId))
  let genre = artist.genre || known?.playerGenre || (known?.mbAt ? guessGenre(known) : undefined)
  if (before.has(id)) {
    const old = before.get(id)
    return { id, name, genre: genre ?? old.genre, spotifyId: spotifyId ?? old.spotifyId }
  }
  if (!spotifyId || !genre) {
    const data = await getJson(`https://musicbrainz.org/ws/2/artist/${id}?fmt=json&inc=tags+url-rels`, 1100)
    if (!data) return 'fiche MusicBrainz introuvable'
    for (const relation of data.relations ?? []) {
      spotifyId ??= relation.url?.resource?.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?artist\/([A-Za-z0-9]+)/)?.[1]
    }
    genre ??= guessGenre({ name, disambiguation: data.disambiguation, tags: data.tags })
  }
  if (!spotifyId) return 'pas de compte Spotify connu'
  if (known?.fans === undefined) {
    const data = await getJson(`https://api.deezer.com/search/artist?limit=25&q=${encodeURIComponent(name)}`, 150)
    const same = (data?.data ?? []).filter((a) => key(a.name) === key(name))
    const fans = Math.max(...same.map((a) => a.nb_fan ?? 0))
    // Absent de Deezer : gardé (bénéfice du doute), comme dans l'appli.
    if (same.length > 0 && fans < MIN_FANS) return `trop petit compte (${fans} fans)`
  }
  return { id, name, genre, spotifyId }
}

const catalog = JSON.parse(await readText('scripts/catalog.json'))
await mkdir(OUTPUT_DIR, { recursive: true })
for (const file of (await readdir(SOURCE_DIR)).filter((f) => f.endsWith('.txt'))) {
  const id = file.replace('.txt', '')
  const output = `${OUTPUT_DIR}/${id}.json`
  const { info, days } = parse(await readText(`${SOURCE_DIR}/${file}`))
  let previous = { days: [] }
  try {
    previous = JSON.parse(await readText(output))
  } catch {
    // Nouveau festival.
  }
  const before = new Map(previous.days.flatMap((d) => d.stages.flatMap((s) => s.artists)).map((a) => [a.id, a]))
  const listed = days.flatMap((d) => d.stages.flatMap((s) => s.artists)).map((a) => a.id)
  const accounts = await wikidataAccounts([...new Set(listed.filter((i) => i && !i.startsWith('spotify:')))])
  const absent = []
  let kept = 0
  for (const day of days) {
    for (const stage of day.stages) {
      const artists = []
      for (const artist of stage.artists) {
        const result = await check(artist, catalog, before, accounts).catch((err) => err.message)
        if (typeof result === 'string') absent.push(`${artist.name} : ${result}`)
        else artists.push(result)
      }
      stage.artists = artists
      kept += artists.length
    }
    day.stages = day.stages.filter((s) => s.artists.length > 0)
  }
  const edition = {
    id,
    name: info.nom,
    title: info.titre,
    year: info.annee,
    dates: info.dates,
    place: info.lieu,
    color: info.couleur,
    decor: info.dessin,
    days,
  }
  await writeFile(output, JSON.stringify(edition, null, 1) + '\n')
  console.log(`${info.nom} : ${kept} passages gardés, ${absent.length} absents.`)
  for (const line of absent) console.log(`  - ${line}`)
}
