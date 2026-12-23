/**
 * Les services consultés par les scripts (artists.mjs, festivals.mjs) : MusicBrainz, Deezer, setlist.fm,
 * Wikidata, Wikimedia Commons, et le relais Spotify de RapDex. Chacun a son rythme, à ne pas dépasser.
 */
import { readFile } from 'node:fs/promises'
import { describedAsNotMusic } from '../src/lib/searchRanking.ts'
import { MUSIC_CLAUSE, OLDEST_YEAR, simpleName } from '../src/lib/rules.ts'

const contact = process.env.RAPDEX_CONTACT?.trim()
// En-tête HTTP : caractères simples uniquement (pas d'accents).
const USER_AGENT = contact ? `RapDex/1.0 ( ${contact} )` : 'RapDex/1.0 (artist script, hobby project)'

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Lit un fichier texte, sans l'éventuel BOM ajouté par certains éditeurs Windows. */
export const readText = async (path) => (await readFile(path, 'utf8')).replace(/^\ufeff/, '')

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
const waitDeezer = throttle(150) // 50 requêtes par 5 s
const waitSetlist = throttle(600) // 2 requêtes/s
const waitWikidata = throttle(1000)
const waitSpotify = throttle(3000)

/** fetch JSON avec réessais quand le service est débordé ou coupe la connexion. 404 → null. */
async function getJson(url, { wait, headers = {}, body }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await wait()
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      body,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(60_000),
    }).catch(() => null)
    if (!response || response.status === 429 || response.status >= 500) {
      // Attente qui s'allonge : 5 s, 10 s, 15 s, 20 s.
      await sleep(5000 * (attempt + 1))
      continue
    }
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`${new URL(url).host} : ${response.status}`)
    return response.json()
  }
  throw new Error(`${new URL(url).host} ne répond toujours pas après 5 essais`)
}

// ---------- MusicBrainz : qui est l'artiste ----------

const MUSICBRAINZ = 'https://musicbrainz.org/ws/2/artist'

/**
 * Nom → MBID. Le premier résultat n'est pas toujours le bon (« Dave » donnait Dave Matthews Band) : on
 * garde seulement les artistes dont le nom (ou un alias) est exactement celui cherché, et parmi eux le
 * plus connu (le plus de votes sur ses styles). Aucun : null, il faut préciser « Nom | MBID ».
 */
export async function findMbid(name) {
  const query = encodeURIComponent(`artist:"${name.replace(/"/g, '')}"`)
  const data = await getJson(`${MUSICBRAINZ}?fmt=json&limit=15&query=${query}`, { wait: waitMusicBrainz })
  const target = simpleName(name)
  const votes = (a) => (a.tags ?? []).reduce((sum, t) => sum + (t.count ?? 0), 0)
  const exact = (data?.artists ?? []).filter(
    (a) => simpleName(a.name) === target || (a.aliases ?? []).some((al) => simpleName(al.name) === target),
  )
  return exact.sort((a, b) => votes(b) - votes(a))[0]?.id ?? null
}

/** Fiche MusicBrainz : nom, autres noms, description, pays, mots-clés, liens Spotify et Deezer. null : disparue. */
export async function musicBrainzInfo(mbid) {
  const data = await getJson(`${MUSICBRAINZ}/${mbid}?fmt=json&inc=aliases+tags+url-rels`, { wait: waitMusicBrainz })
  if (!data) return null
  const link = (pattern) => {
    for (const relation of data.relations ?? []) {
      const id = relation.url?.resource?.match(pattern)?.[1]
      if (id) return id
    }
    return null
  }
  return {
    name: data.name,
    aliases: [...new Set((data.aliases ?? []).map((a) => a.name).filter(Boolean))].slice(0, 20),
    disambiguation: data.disambiguation?.slice(0, 300) || null,
    country: data.country || null,
    tags: (data.tags ?? []).map((t) => ({ name: t.name, count: t.count ?? 0 })).slice(0, 20),
    spotifyId: link(/open\.spotify\.com\/(?:intl-[a-z]+\/)?artist\/([A-Za-z0-9]+)/),
    deezerId: Number(link(/deezer\.com\/(?:[a-z]{2}\/)?artist\/(\d+)/)) || null,
  }
}

// ---------- Deezer : la demande (fans) ----------

/** Deezer répond 200 même en cas d'erreur : code 4 = trop de requêtes, code 800 = artiste inexistant (null). */
async function deezer(path) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const data = await getJson(`https://api.deezer.com${path}`, { wait: waitDeezer })
    if (data?.error?.code === 4) {
      await sleep(5000 * (attempt + 1))
      continue
    }
    if (data?.error?.code === 800) return null
    if (data?.error) throw new Error(`Deezer : ${data.error.message ?? data.error.type}`)
    return data
  }
  throw new Error('Deezer refuse toujours après 5 essais')
}

/**
 * Le plus suivi de ces comptes Deezer : { id, fans }, ou null si aucun n'existe. Un artiste a parfois un
 * deuxième compte presque vide, et MusicBrainz pointe dessus (Skrillex : 6 fans au lieu de 3,8 millions).
 */
export async function mostFollowed(ids) {
  let best = null
  for (const id of new Set(ids)) {
    const data = await deezer(`/artist/${id}`)
    if (data && (!best || (data.nb_fan ?? 0) > best.fans)) best = { id: data.id, fans: data.nb_fan ?? 0 }
  }
  return best
}

/** Le compte Deezer le plus suivi qui porte exactement ce nom : { id, fans }, ou null. */
export async function deezerByName(name) {
  const data = await deezer(`/search/artist?limit=25&q=${encodeURIComponent(name)}`)
  const [best] = (data?.data ?? [])
    .filter((a) => simpleName(a.name) === simpleName(name))
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))
  return best ? { id: best.id, fans: best.nb_fan ?? 0 } : null
}

// ---------- setlist.fm : l'offre (concerts) ----------

/** Au-delà (20 concerts par page), on arrête de compter (quota setlist.fm : 1 440 requêtes par jour). */
const MAX_SETLIST_PAGES = 12

/** Nombre de concerts par année glissante : [12 derniers mois, 12-24 mois, 24-36 mois], sans ceux à venir. */
export async function concertsByYear(mbid) {
  const now = new Date()
  const limits = [1, 2, 3].map((n) => {
    const d = new Date(now)
    d.setUTCFullYear(d.getUTCFullYear() - n)
    return d
  })
  const counts = [0, 0, 0]
  for (let page = 1; page <= MAX_SETLIST_PAGES; page++) {
    const data = await getJson(`https://api.setlist.fm/rest/1.0/artist/${mbid}/setlists?p=${page}`, {
      wait: waitSetlist,
      headers: { 'x-api-key': process.env.SETLISTFM_API_KEY, 'Accept-Language': 'fr' },
    })
    const setlists = data?.setlist ?? []
    for (const { eventDate } of setlists) {
      const [d, m, y] = eventDate.split('-').map(Number) // « 21-06-2026 »
      const date = new Date(Date.UTC(y, m - 1, d))
      if (date > now) continue
      const year = limits.findIndex((limit) => date >= limit)
      // Les concerts arrivent du plus récent au plus ancien.
      if (year === -1) return counts
      counts[year]++
    }
    if (setlists.length === 0 || page * data.itemsPerPage >= data.total) break
  }
  return counts
}

// ---------- Wikidata : notoriété, décès, comptes, photo ----------

const quoted = (list) => list.map((v) => `"${v}"`).join(' ')
const split = (cell) => cell?.value.split(' ').filter(Boolean) ?? []

/** Une ligne par résultat, valeurs déjà déballées. Erreur si Wikidata ne répond pas. */
async function sparql(query) {
  const data = await getJson('https://query.wikidata.org/sparql', {
    wait: waitWikidata,
    headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `query=${encodeURIComponent(query)}`,
  })
  return data?.results?.bindings ?? []
}

/**
 * Ce que Wikidata sait de ces MBID : MBID → { verdict, wikipedias, death, deezerIds, spotifyIds, photo }.
 * verdict : « not-music » (aucun métier dans la musique, ou décrit comme acteur, youtubeur…), « too-old »
 * (mort ou séparé avant OLDEST_YEAR) ou null. photo : nom du fichier Wikimedia. Pas de fiche : valeurs vides.
 */
export async function wikidataFacts(mbids) {
  const facts = new Map()
  for (let i = 0; i < mbids.length; i += 60) {
    const chunk = mbids.slice(i, i + 60)
    const [kinds, details] = [
      await sparql(`SELECT ?mbid ?music ?human ?jobs (MIN(?year) AS ?end) (SAMPLE(?d) AS ?desc) WHERE {
        VALUES ?mbid { ${quoted(chunk)} }
        ?item wdt:P434 ?mbid.
        ${MUSIC_CLAUSE}
        BIND(EXISTS { ?item wdt:P31 wd:Q5 } AS ?human)
        BIND(EXISTS { ?item wdt:P106 [] } AS ?jobs)
        OPTIONAL { ?item wdt:P570|wdt:P576 ?date. BIND(YEAR(?date) AS ?year) }
        OPTIONAL { ?item schema:description ?d FILTER(LANG(?d) = "en") }
      } GROUP BY ?mbid ?item ?music ?human ?jobs`),
      await sparql(`SELECT ?mbid ?links (MIN(?died) AS ?death) (SAMPLE(?image) AS ?photo)
          (GROUP_CONCAT(DISTINCT ?dz) AS ?deezer) (GROUP_CONCAT(DISTINCT ?sp) AS ?spotify) WHERE {
        VALUES ?mbid { ${quoted(chunk)} }
        ?item wdt:P434 ?mbid; wikibase:sitelinks ?links.
        OPTIONAL { ?item p:P570/psv:P570 [ wikibase:timeValue ?died; wikibase:timePrecision 11 ] }
        OPTIONAL { ?item wdt:P2722 ?dz }
        OPTIONAL { ?item wdt:P1902 ?sp }
        OPTIONAL { ?item wdt:P18 ?image }
      } GROUP BY ?mbid ?item ?links`),
    ]
    for (const mbid of chunk) {
      facts.set(mbid, { verdict: null, wikipedias: 0, death: null, deezerIds: [], spotifyIds: [], photo: null })
    }
    const yes = (cell) => cell?.value === 'true' || cell?.value === '1'
    /** Plusieurs fiches pour un MBID (artiste et projet) : il suffit d'une qui soit acceptable. */
    const accepted = new Set()
    for (const row of kinds) {
      const fact = facts.get(row.mbid.value)
      const end = Number(row.end?.value)
      if ((yes(row.human) && yes(row.jobs) && !yes(row.music)) || describedAsNotMusic({ disambiguation: row.desc?.value })) {
        fact.verdict ??= 'not-music'
      } else if (end > 0 && end < OLDEST_YEAR) fact.verdict ??= 'too-old'
      else accepted.add(row.mbid.value)
    }
    for (const mbid of accepted) facts.get(mbid).verdict = null
    // La fiche la plus connue d'abord : c'est elle qui donne la photo.
    for (const row of details.sort((a, b) => Number(b.links.value) - Number(a.links.value))) {
      const fact = facts.get(row.mbid.value)
      fact.wikipedias = Math.max(fact.wikipedias, Number(row.links.value))
      fact.death ??= row.death?.value.slice(0, 10) ?? null
      fact.deezerIds.push(...split(row.deezer).map(Number))
      fact.spotifyIds.push(...split(row.spotify))
      if (row.photo && !fact.photo) fact.photo = decodeURIComponent(row.photo.value.split('/').pop()).replace(/_/g, ' ')
    }
  }
  return facts
}

/** À quel MBID Wikidata rattache chaque compte Spotify (un seul : sinon pas d'avis). */
export async function spotifyOwners(spotifyIds) {
  const owners = new Map()
  for (let i = 0; i < spotifyIds.length; i += 80) {
    const rows = await sparql(`SELECT ?sp (GROUP_CONCAT(DISTINCT ?mbid) AS ?mbids) WHERE {
      VALUES ?sp { ${quoted(spotifyIds.slice(i, i + 80))} } ?item wdt:P1902 ?sp; wdt:P434 ?mbid.
    } GROUP BY ?sp`)
    for (const row of rows) {
      const mbids = split(row.mbids)
      if (mbids.length === 1) owners.set(row.sp.value, mbids[0])
    }
  }
  return owners
}

// ---------- Wikimedia Commons : photo libre de droits et son crédit ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }
/** Le texte d'un petit morceau de HTML (l'auteur est parfois un lien). */
const textOf = (html = '') =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&(\w+);/g, (all, name) => ENTITIES[name] ?? all)
    .replace(/\s+/g, ' ')
    .trim()

/** Nom de fichier → { url (640 px de large), author, license, page }. */
export async function wikimediaPhotos(files) {
  const photos = new Map()
  for (let i = 0; i < files.length; i += 50) {
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      prop: 'imageinfo',
      iiprop: 'url|extmetadata',
      iiurlwidth: '640',
      iiextmetadatafilter: 'Artist|LicenseShortName',
    })
    const titles = files.slice(i, i + 50).map((f) => `File:${f}`)
    const data = await getJson(`https://commons.wikimedia.org/w/api.php?${params}`, {
      wait: waitWikidata,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `titles=${encodeURIComponent(titles.join('|'))}`,
    })
    for (const page of Object.values(data?.query?.pages ?? {})) {
      const info = page.imageinfo?.[0]
      if (!info?.thumburl) continue
      photos.set(page.title.replace(/^File:/, ''), {
        url: info.thumburl,
        author: textOf(info.extmetadata?.Artist?.value) || 'Auteur inconnu',
        license: textOf(info.extmetadata?.LicenseShortName?.value),
        page: info.descriptionurl,
      })
    }
  }
  return photos
}

// ---------- Relais Spotify ----------

/**
 * Appels au relais par nuit, au plus. Spotify limite très vite les petites apps (en décembre 2026, ~170
 * appels en 3 minutes l'ont mis en pause 18 h, pour l'appli aussi) : les photos arrivent sur plusieurs jours.
 */
const MAX_SPOTIFY_CALLS = 40
/** Le relais ne répond qu'au site RapDex : on se présente comme lui. */
const SITE_ORIGIN = 'https://theoledevloppeur.github.io'
let spotifyCalls = 0
let spotifyPaused = !process.env.VITE_SPOTIFY_PROXY

/** Encore le droit d'appeler le relais cette nuit. */
export const spotifyAvailable = () => !spotifyPaused && spotifyCalls < MAX_SPOTIFY_CALLS

/** Un artiste Spotify par « id=… » ou « name=… » : { found, id, images }. */
export async function spotifyArtist(params) {
  spotifyCalls++
  await waitSpotify()
  const proxy = process.env.VITE_SPOTIFY_PROXY.trim().replace(/\/$/, '')
  const response = await fetch(`${proxy}/artist?${new URLSearchParams(params)}`, {
    headers: { Origin: SITE_ORIGIN, 'User-Agent': USER_AGENT },
  })
  if (!response.ok) {
    // On s'arrête tout de suite pour ne pas prolonger la pause (l'appli utilise le même relais).
    spotifyPaused = true
    throw new Error(`relais Spotify : ${response.status}, la suite demain`)
  }
  return response.json()
}
