import { fold } from './searchRanking'

/**
 * Notoriété des artistes d'après Wikidata (gratuit, sans clé).
 *
 * MusicBrainz ne connaît pas la popularité : sur « dave », il y a des centaines d'artistes qui
 * s'appellent exactement « Dave », et le rappeur anglais n'arrivait pas dans ses 15 premiers résultats.
 * Wikidata, lui, classe sa recherche par importance, et chaque fiche d'artiste donne son MBID et le
 * nombre de Wikipédia (langues) qui ont une page sur lui : une bonne mesure de notoriété.
 *
 * 1. Recherche plein texte des fiches qui ont un MBID (haswbstatement:P434).
 * 2. Pour ces fiches : MBID, nom, nombre de pages Wikipédia, pays et description (une requête SPARQL).
 *    De quoi afficher un artiste que MusicBrainz n'a pas remonté, sans redemander à MusicBrainz.
 * On ne garde que les fiches dont le nom commence par ce qui est tapé.
 * La recherche ne trouve que des mots entiers : « kendrick lam » ne donne rien ici, MusicBrainz s'en charge.
 */

export type FamousArtist = {
  mbid: string
  name: string
  /** Nombre de Wikipédia (langues) qui ont une page sur l'artiste. */
  links: number
  /** Code pays (FR, GB…) : pays d'origine, sinon nationalité. */
  country?: string
  /** Description en anglais (« British rapper ») : sert à deviner le genre. */
  description?: string
  /** La fiche Wikidata a plusieurs MBID (artiste + un de ses projets) : on ne sait pas lequel est le bon. */
  ambiguous: boolean
  /** Ses identifiants Spotify (P1902) : la recherche lui donne son compte Spotify, pas à un homonyme. */
  spotifyIds: string[]
}

/**
 * L'artiste (MBID) à qui appartient ce compte Spotify d'après Wikidata, s'il n'y en a qu'un.
 * undefined : Wikidata ne sait pas, ou plusieurs MBID (on ne sait pas lequel).
 */
export const ownerOf = (linked: SpotifyLinked | undefined) => (linked?.mbids.length === 1 ? linked.mbids[0] : undefined)

/**
 * Métiers (P106) et natures (P31) Wikidata qui font d'une fiche un artiste musical.
 * Sans ce filtre, n'importe quelle célébrité qui a un MBID passait devant (Michael Schumacher pour
 * « michael », il a enregistré un disque). Liste vérifiée sur les 165 artistes de scripts/artists.json :
 * tous reconnus. Une fiche sans aucun métier renseigné (SDM) garde le bénéfice du doute.
 */
const MUSIC_CODES = new Set([
  // chanteur, rappeur, musicien, auteur-compositeur, producteur, compositeur, DJ, auteur-compositeur-interprète
  'Q177220', 'Q2252262', 'Q639669', 'Q753110', 'Q183945', 'Q36834', 'Q130857', 'Q488205',
  // artiste interprète, parolier, chanteur pop, DJ producteur, pianiste, musicien pop, DJ de club, multi-instrumentiste
  'Q55960555', 'Q822146', 'Q60723829', 'Q3922505', 'Q486748', 'Q102277154', 'Q10816969', 'Q1327329',
  // guitariste, batteur, bassiste, vocaliste, musicien de jazz, violoniste, saxophoniste, claviériste
  'Q855091', 'Q386854', 'Q584301', 'Q2643890', 'Q15981151', 'Q1259917', 'Q12800682', 'Q1075651',
  // chef d'orchestre, chanteur d'opéra, compositeur de musique de film, musicien électronique
  'Q806349', 'Q2865819', 'Q1415090', 'Q19826506',
  // groupe de musique, duo, ensemble musical, groupe de rock, boys band, girls band
  'Q215380', 'Q9212979', 'Q2088357', 'Q5741069', 'Q216337', 'Q641066',
])

/** La fiche décrit un artiste musical (voir MUSIC_CODES). */
export function isMusicArtist(jobs: string[], kinds: string[]) {
  if (jobs.length === 0 && kinds.every((k) => k === 'Q5')) return true
  return [...jobs, ...kinds].some((code) => MUSIC_CODES.has(code))
}

const SEARCH = 'https://www.wikidata.org/w/api.php'
const SPARQL = 'https://query.wikidata.org/sparql'
/** Au-delà, on se passe de Wikidata : la recherche ne doit pas attendre. */
const TIMEOUT_MS = 4000

/**
 * Le nom commence par ce qui est tapé : « dave » ↔ « Dave Matthews Band », « angele » ↔ « Angèle ».
 * Pas « Sam & Dave », ni « Franz Schubert » pour « sch » : ils prendraient la place des bons résultats.
 */
export function nameMatches(query: string, name: string) {
  return fold(name).startsWith(fold(query))
}

/**
 * Ce que Wikidata sait d'un artiste retrouvé par son identifiant Spotify (propriété P1902).
 * mbids : tous ses MBID (plusieurs : l'artiste et un de ses projets, ou deux fiches pour un même
 * compte Spotify) ; mbid : le premier.
 */
export type SpotifyLinked = { mbid?: string; mbids: string[]; name?: string; description?: string; country?: string }

/**
 * Artistes Spotify absents de MusicBrainz : Wikidata les connaît parfois par leur identifiant Spotify,
 * avec leur MBID (pour la rareté), une description (pour le genre) et leur pays.
 * Renvoie une table identifiant Spotify → infos ; vide si Wikidata ne répond pas (on fait sans).
 */
export async function findBySpotifyIds(ids: string[], signal?: AbortSignal): Promise<Map<string, SpotifyLinked>> {
  return (await askBySpotifyIds(ids, signal)) ?? new Map()
}

/** Comme findBySpotifyIds, mais null si Wikidata n'a pas répondu (rien à conclure). */
export async function askBySpotifyIds(ids: string[], signal?: AbortSignal): Promise<Map<string, SpotifyLinked> | null> {
  const found = new Map<string, SpotifyLinked>()
  const safe = ids.filter((id) => /^[A-Za-z0-9]+$/.test(id))
  if (safe.length === 0) return found
  const sparql = `SELECT ?sid (GROUP_CONCAT(DISTINCT ?mbid) AS ?mb) (SAMPLE(?desc) AS ?description) (SAMPLE(?cc) AS ?country)
      (SAMPLE(?fr) AS ?frLabel) (SAMPLE(?en) AS ?enLabel) WHERE {
    VALUES ?sid { ${safe.map((id) => `"${id}"`).join(' ')} }
    ?item wdt:P1902 ?sid.
    OPTIONAL { ?item wdt:P434 ?mbid }
    OPTIONAL { ?item rdfs:label ?fr FILTER(LANG(?fr) = "fr") }
    OPTIONAL { ?item rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?item schema:description ?desc FILTER(LANG(?desc) = "en") }
    OPTIONAL { ?item wdt:P495|wdt:P27 ?place. ?place wdt:P297 ?cc }
  } GROUP BY ?sid`
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const response = await fetch(`${SPARQL}?format=json&query=${encodeURIComponent(sparql)}`, {
      headers: { Accept: 'application/sparql-results+json' },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!response.ok) return null
    const data = await response.json()
    type Row = Partial<Record<'sid' | 'mb' | 'description' | 'country' | 'frLabel' | 'enLabel', { value: string }>>
    for (const row of (data.results?.bindings ?? []) as Row[]) {
      if (!row.sid) continue
      const mbids = row.mb?.value.split(' ').filter(Boolean) ?? []
      found.set(row.sid.value, {
        mbid: mbids[0],
        mbids,
        name: row.frLabel?.value ?? row.enLabel?.value,
        description: row.description?.value,
        country: row.country?.value,
      })
    }
    return found
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}

/**
 * Les artistes connus dont le nom commence par ce qui est tapé.
 * Wikidata refuse parfois (trop de requêtes depuis la même connexion) : on réessaie une fois.
 * Renvoie null si Wikidata n'a pas répondu : la recherche se fait alors sans, et n'est pas gardée
 * en mémoire (la même recherche retentera Wikidata).
 */
export async function findFamousArtists(input: string, signal?: AbortSignal): Promise<FamousArtist[] | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetchFamous(input, signal)
    } catch (err) {
      if (signal?.aborted) throw err
      console.warn(`Wikidata (essai ${attempt + 1}/2) :`, err)
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
  }
  return null
}

async function fetchFamous(input: string, signal?: AbortSignal): Promise<FamousArtist[]> {
  const query = input.trim().replace(/["\\]/g, '')
  if (!query) return []
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const both = signal ? AbortSignal.any([signal, timeout]) : timeout
  const getJson = async (url: string | URL, init?: RequestInit) => {
    const response = await fetch(url, { ...init, signal: both })
    if (!response.ok) throw new Error(`${response.status} ${new URL(url).host}`)
    return response.json()
  }

  const searchUrl = new URL(SEARCH)
  for (const [k, v] of Object.entries({
    action: 'query',
    list: 'search',
    srsearch: `${query} haswbstatement:P434`,
    srlimit: '20',
    srprop: '',
    format: 'json',
    origin: '*',
  }))
    searchUrl.searchParams.set(k, v)
  const search = await getJson(searchUrl)
  if (search.error) throw new Error(`Wikidata : ${search.error.code ?? 'erreur'}`)
  const qids: string[] = (search.query?.search ?? []).map((r: { title: string }) => r.title).filter((t: string) => /^Q\d+$/.test(t))
  if (qids.length === 0) return []

  // Une ligne par fiche : ses MBID (séparés par des espaces), nom, nombre de pages, pays, description,
  // et ses métiers / natures pour écarter les célébrités qui ne sont pas musiciennes.
  const sparql = `SELECT ?item ?links (GROUP_CONCAT(DISTINCT ?mbid) AS ?mbids) (SAMPLE(?fr) AS ?frLabel)
      (SAMPLE(?en) AS ?enLabel) (SAMPLE(?desc) AS ?description) (SAMPLE(?cc) AS ?country)
      (GROUP_CONCAT(DISTINCT STRAFTER(STR(?job), "entity/")) AS ?jobs)
      (GROUP_CONCAT(DISTINCT STRAFTER(STR(?kind), "entity/")) AS ?kinds)
      (GROUP_CONCAT(DISTINCT ?sp) AS ?spotifyIds) WHERE {
    VALUES ?item { ${qids.map((q) => `wd:${q}`).join(' ')} }
    ?item wdt:P434 ?mbid; wikibase:sitelinks ?links.
    OPTIONAL { ?item rdfs:label ?fr FILTER(LANG(?fr) = "fr") }
    OPTIONAL { ?item rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?item schema:description ?desc FILTER(LANG(?desc) = "en") }
    OPTIONAL { ?item wdt:P495|wdt:P27 ?place. ?place wdt:P297 ?cc }
    OPTIONAL { ?item wdt:P106 ?job }
    OPTIONAL { ?item wdt:P31 ?kind }
    OPTIONAL { ?item wdt:P1902 ?sp }
  } GROUP BY ?item ?links`
  const data = await getJson(`${SPARQL}?format=json&query=${encodeURIComponent(sparql)}`, {
    headers: { Accept: 'application/sparql-results+json' },
  })
  type Binding = Partial<
    Record<
      'mbids' | 'links' | 'frLabel' | 'enLabel' | 'description' | 'country' | 'jobs' | 'kinds' | 'spotifyIds',
      { value: string }
    >
  >
  const codes = (b: Binding, key: 'jobs' | 'kinds' | 'spotifyIds') => b[key]?.value.split(' ').filter(Boolean) ?? []
  const found: FamousArtist[] = []
  for (const b of (data.results?.bindings ?? []) as Binding[]) {
    const fr = b.frLabel?.value
    const en = b.enLabel?.value
    const name = fr && nameMatches(query, fr) ? fr : en && nameMatches(query, en) ? en : undefined
    const mbids = b.mbids?.value.split(' ').filter(Boolean) ?? []
    if (!name || mbids.length === 0 || !isMusicArtist(codes(b, 'jobs'), codes(b, 'kinds'))) continue
    for (const mbid of mbids) {
      found.push({
        mbid,
        name,
        links: Number(b.links?.value ?? 0),
        country: b.country?.value,
        description: b.description?.value,
        ambiguous: mbids.length > 1,
        spotifyIds: codes(b, 'spotifyIds'),
      })
    }
  }
  return found
}
