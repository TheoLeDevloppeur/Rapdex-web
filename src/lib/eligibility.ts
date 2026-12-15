/**
 * Qui peut avoir une carte RapDex : un artiste de musique présent sur Spotify, qu'on a pu voir en concert.
 *
 * MusicBrainz et Spotify ont des fiches pour des gens qui ne sont pas musiciens (un discours, un livre
 * audio, une pub : Abraham Lincoln, Michael Robotham, Nespresso…), et MusicBrainz pour des artistes trop
 * anciens pour le public de RapDex (20-30 ans : rien vu en concert avant 2000). On les écarte :
 * - pas musicien (Wikidata, fiche de l'artiste) : une personne dont les métiers (P106) sont renseignés
 *   et dont aucun n'est un métier de la musique (chanteur, rappeur, musicien, compositeur, DJ,
 *   producteur… et leurs sous-métiers) ; ou dont la description courte dit acteur, youtubeur… sans un
 *   mot de musique (Gérard Depardieu, « French actor » : écarté ; « singer and actress » : gardée) ;
 * - pas musicien (Wikidata, par le nom exact) : seulement pour un artiste que seul Spotify connaît
 *   (ni MusicBrainz ni Wikidata), si la fiche la plus connue qui porte exactement ce nom est une
 *   personne qui n'est pas musicienne, une marque, une entreprise ou un produit (« Nespresso »,
 *   « Michael Robotham »). Sauf s'il a au moins NAME_OVERRIDE_FANS fans Deezer : c'est alors un vrai
 *   artiste qui partage son nom (« Sasso » est aussi un cardinal et une boisson Coca-Cola). Une fiche
 *   MusicBrainz, elle, est déjà celle d'un artiste de musique : pas de contrôle par le nom ;
 * - trop ancien (Wikidata) : décès (P570) ou fin du groupe (P576) avant OLDEST_YEAR ;
 * - pas sur Spotify : il faut une preuve que l'artiste a sa page Spotify, l'une de :
 *   1. son identifiant Spotify sur Wikidata (P1902), demandé en même temps que le reste ;
 *   2. un lien open.spotify.com/artist sur sa fiche MusicBrainz (une requête par artiste, 1 par seconde) ;
 *   3. le même nom dans les résultats Spotify de la recherche, ou un identifiant Spotify sur la carte
 *      (`onSpotify`, fourni par l'appelant ; pas gardé : c'est une correspondance par le nom).
 *   Les artistes que seul Spotify connaît (« spotify:… ») y sont forcément.
 * - tout petit compte : moins de MIN_FANS fans sur Deezer (compte Deezer le plus suivi qui porte
 *   exactement ce nom, via le relais). Absent de Deezer : gardé (bénéfice du doute) ;
 * - sans musique : artiste que seul Spotify connaît, sans album ni single à son nom (via le relais).
 *
 * Réponses gardées 30 jours sur le téléphone. Wikidata, MusicBrainz ou le relais injoignable : rien
 * n'est bloqué ni retiré.
 */

import { sleep, waitForSlot } from './mbSlot'
import { describedAsNotMusic } from './searchRanking'
import { fetchArtistSize } from './spotify'

/**
 * Moins de fans Deezer que ça : pas de carte. Seulement les comptes quasi vides : les rappeurs
 * underground restent (mesuré le 2026-12-15 : Louca Le Franc Comtois, le plus petit de l'Index, 570 ;
 * Lyele 2 024 ; Bedry 7 419 ; le compte « Larry Page » 2).
 */
export const MIN_FANS = 30

/**
 * Au moins autant de fans Deezer : le contrôle par le nom ne compte plus (vrai artiste qui porte le nom
 * d'une marque ou d'une personne connue). Les marques en ont bien moins : Nespresso 143, Google 1 130.
 */
const NAME_OVERRIDE_FANS = 5000

/**
 * Mort (ou groupe séparé) avant cette année : le public de RapDex (20-30 ans) n'a pas pu le voir en
 * concert. Même valeur dans scripts/rarity.mjs.
 */
export const OLDEST_YEAR = 2000

/** `unchecked` : peut-être bon, mais pas vérifié (vérifications limitées par l'appelant). */
export type Verdict = 'ok' | 'not-music' | 'too-old' | 'not-spotify' | 'too-small' | 'no-release' | 'unchecked'
type WikiVerdict = 'ok' | 'not-music' | 'too-old'

/** Un artiste à vérifier : son identifiant (MBID ou « spotify:… ») et son nom. */
export type ArtistRef = { id: string; name?: string }

const SPARQL = 'https://query.wikidata.org/sparql'
const MB_API = 'https://musicbrainz.org/ws/2/artist'
// L'année et la version de la règle dans le nom : si elles changent, les anciens verdicts sont oubliés.
// (v2 : description courte ; v3 : présence sur Spotify ; v4 : artistes que seul Spotify connaît, nom exact ;
// v6 : fans Deezer et sorties Spotify ; v7 : nom exact seulement pour les artistes que seul Spotify connaît)
const STORE_KEY = `rapdex-eligibilite-${OLDEST_YEAR}-${MIN_FANS}-v7`
const KEEP_MS = 30 * 24 * 3600 * 1000
const CHUNK = 60
const NAME_CHUNK = 30

const isMbid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
const spotifyIdOf = (id: string) => (id.startsWith('spotify:') ? id.slice('spotify:'.length) : undefined)
const checkable = (id: string) => isMbid(id) || spotifyIdOf(id) !== undefined

/**
 * v : verdict Wikidata ; s : sur Spotify (true / false) ; f : fans Deezer (-1 : absent de Deezer) ;
 * r : sorties Spotify ; n : le nom est d'abord celui d'un non-musicien (voir NAME_OVERRIDE_FANS).
 * s, f, r absents tant que ce n'est pas vérifié.
 */
type Stored = Record<string, { v: WikiVerdict; s?: boolean; f?: number; r?: number; n?: boolean; at: number }>
let stored: Stored | null = null

function store(): Stored {
  if (stored) return stored
  stored = {}
  try {
    const data = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Stored
    const now = Date.now()
    for (const [id, entry] of Object.entries(data)) if (now - entry.at < KEEP_MS) stored[id] = entry
  } catch {
    // Illisible : on repart de zéro.
  }
  return stored
}

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store()))
  } catch {
    // Stockage plein ou interdit : la mémoire suffit.
  }
}

/**
 * Le verdict déjà connu, sans rien demander à personne ; undefined s'il reste quelque chose à vérifier.
 * `onSpotify` : l'appelant sait que l'artiste est sur Spotify (voir preuve 3 en haut du fichier).
 */
export function knownVerdict(id: string, onSpotify = false): Verdict | undefined {
  if (!checkable(id)) return 'ok'
  const entry = store()[id]
  if (!entry) return undefined
  if (entry.v !== 'ok') return entry.v
  if (!(entry.s || onSpotify || spotifyIdOf(id))) return entry.s === false ? 'not-spotify' : undefined
  if (entry.r === 0) return 'no-release'
  if (entry.f === undefined) return undefined
  // -1 : absent de Deezer, gardé.
  if (entry.f >= 0 && entry.f < MIN_FANS) return 'too-small'
  if (entry.n && entry.f < NAME_OVERRIDE_FANS) return 'not-music'
  return 'ok'
}

/**
 * Musicien pas encore mesuré (fans Deezer) : sur Spotify, ou sans réponse de MusicBrainz sur ce point
 * (`noProof` : les fans servent alors de preuve, voir checkArtists étape 3).
 */
function needsSize(id: string, onSpotify: boolean, noProof: boolean) {
  const entry = store()[id]
  return !!entry && entry.v === 'ok' && (!!(entry.s || onSpotify || spotifyIdOf(id)) || noProof) && entry.f === undefined
}

/** Trop ancien d'après une date MusicBrainz (« 1865-04-15 », « 1431 »). */
export function endedTooLongAgo(end: string | null | undefined) {
  const year = Number(end?.slice(0, 4))
  return Number.isFinite(year) && year > 0 && year < OLDEST_YEAR
}

export type CheckOptions = {
  signal?: AbortSignal
  /** Identifiants dont l'appelant sait qu'ils sont sur Spotify (résultats Spotify, carte liée). */
  onSpotify?: Set<string>
  /**
   * Combien de fiches MusicBrainz on peut ouvrir pour y chercher le lien Spotify (1 par seconde) ;
   * sans limite par défaut. Les autres restent `unchecked`.
   */
  maxLookups?: number
  /** Seulement pour ces identifiants (dans l'ordre de la liste) ; tous par défaut. */
  mayLookUp?: (id: string) => boolean
  /** Temps total pour ces fiches (ms) : après, plus de nouvelle fiche ouverte. Sans limite par défaut. */
  lookupBudgetMs?: number
  /** Mesurer les artistes pas encore mesurés (fans Deezer) ; oui par défaut. Sinon `unchecked`. */
  checkSize?: boolean
}

/** Mesures (relais → Deezer) en même temps, au plus. */
const SIZE_PARALLEL = 4

/**
 * Verdict pour chaque artiste. Wikidata ou MusicBrainz injoignable : « ok » pour ceux qu'on n'a pas pu
 * vérifier (rien n'est bloqué ni retiré par erreur), et rien n'est gardé pour eux.
 */
export async function checkArtists(artists: ArtistRef[], options: CheckOptions = {}): Promise<Map<string, Verdict>> {
  const {
    signal,
    onSpotify = new Set<string>(),
    maxLookups = Infinity,
    mayLookUp = () => true,
    lookupBudgetMs = Infinity,
    checkSize = true,
  } = options
  const nameOf = new Map<string, string | undefined>()
  for (const a of artists) if (!nameOf.get(a.id)) nameOf.set(a.id, a.name)
  const all = [...nameOf.keys()]
  const result = new Map<string, Verdict>()
  const at = Date.now()

  // 1. La fiche Wikidata de l'artiste (par son MBID, ou son identifiant Spotify), par paquets.
  //    Fiche MusicBrainz sans fiche Wikidata : un artiste de musique, rien de plus à demander à Wikidata.
  /** Connus seulement de Spotify, sans fiche Wikidata : vérifiés par leur nom (étape 2). */
  const nameless: string[] = []
  for (const [property, ids] of [
    ['P434', all.filter((id) => isMbid(id) && !store()[id])],
    ['P1902', all.filter((id) => spotifyIdOf(id) && !store()[id])],
  ] as const) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK)
      const keyOf = (id: string) => (property === 'P434' ? id : spotifyIdOf(id)!)
      const found = await askWikidata(property, chunk.map(keyOf), signal)
      if (!found) {
        for (const id of chunk) result.set(id, 'ok')
        continue
      }
      for (const id of chunk) {
        const info = found.get(keyOf(id))
        if (!info && property === 'P1902') nameless.push(id)
        else store()[id] = { v: info?.verdict ?? 'ok', ...(info?.spotify || property === 'P1902' ? { s: true } : {}), at }
      }
      save()
    }
  }

  // 2. Connus seulement de Spotify : la fiche la plus connue qui porte exactement leur nom. Le verdict
  //    ne compte qu'avec les fans Deezer (voir knownVerdict et NAME_OVERRIDE_FANS).
  const names = [...new Set(nameless.map((id) => nameOf.get(id)?.trim()).filter((n): n is string => !!n))]
  const nameVerdicts = new Map<string, WikiVerdict>()
  let namesFailed = false
  for (let i = 0; i < names.length; i += NAME_CHUNK) {
    const found = await askWikidataByName(names.slice(i, i + NAME_CHUNK), signal)
    if (!found) namesFailed = true
    else for (const [name, v] of found) nameVerdicts.set(name, v)
  }
  for (const id of nameless) {
    const name = nameOf.get(id)?.trim()
    if (name && namesFailed && !nameVerdicts.has(name)) {
      result.set(id, 'ok')
      continue
    }
    const notMusicName = !!name && nameVerdicts.get(name) === 'not-music'
    store()[id] = { v: 'ok', s: true, ...(notMusicName ? { n: true } : {}), at }
  }
  if (nameless.length) save()

  // 3. Fiches MusicBrainz, pour les musiciens sans preuve Spotify.
  let lookups = 0
  const stopAt = Date.now() + lookupBudgetMs
  /** MusicBrainz n'a pas répondu : les fans Deezer servent de preuve (étape 4). */
  const noProof = new Set<string>()
  for (const id of all) {
    if (!isMbid(id) || result.has(id) || store()[id]?.v !== 'ok' || store()[id]?.s !== undefined || onSpotify.has(id)) continue
    if (lookups >= maxLookups || !mayLookUp(id) || Date.now() > stopAt) continue
    lookups++
    // Pressé (recherche) : un seul essai, MusicBrainz débordé ne doit pas faire attendre.
    const hurried = lookupBudgetMs !== Infinity
    const linked = await spotifyLinkOnMusicBrainz(id, signal, hurried ? 1 : 3)
    if (linked === null) {
      // Pas de réponse : la recherche se fie aux fans Deezer ; le tri des cartes, lui, ne retire rien.
      if (hurried) noProof.add(id)
      else result.set(id, 'ok')
      continue
    }
    store()[id] = { ...store()[id], s: linked, at: Date.now() }
    save()
  }

  // 4. Taille : fans Deezer, et sorties Spotify pour ceux que seul Spotify connaît.
  const toMeasure = checkSize
    ? all.filter((id) => !result.has(id) && !!nameOf.get(id)?.trim() && needsSize(id, onSpotify.has(id), noProof.has(id)))
    : []
  for (let i = 0; i < toMeasure.length; i += SIZE_PARALLEL) {
    await Promise.all(
      toMeasure.slice(i, i + SIZE_PARALLEL).map(async (id) => {
        const size = await fetchArtistSize({ name: nameOf.get(id)!, spotifyId: spotifyIdOf(id) }, signal)
        // Pas de réponse (relais muet ou pas encore redéployé, Deezer ou Spotify muet) : rien n'est
        // gardé ; bloqué seulement si son nom est d'abord celui d'un non-musicien (Nespresso).
        if (!size || (size.fans === null && !size.missing) || size.releases === null) {
          return void result.set(id, store()[id]?.n ? 'not-music' : 'ok')
        }
        store()[id] = {
          ...store()[id],
          f: size.fans ?? -1,
          ...(typeof size.releases === 'number' ? { r: size.releases } : {}),
          at: Date.now(),
        }
      }),
    )
    save()
  }

  for (const id of all) {
    if (result.has(id)) continue
    const known = knownVerdict(id, onSpotify.has(id))
    if (known) result.set(id, known)
    // Pas de preuve Spotify (MusicBrainz muet), mais des fans Deezer : un artiste actif, on le montre.
    else if (noProof.has(id)) result.set(id, (store()[id]?.f ?? -1) >= MIN_FANS ? 'ok' : 'unchecked')
    else result.set(id, 'unchecked')
  }
  return result
}

/** Le lien Spotify de la fiche MusicBrainz : true / false, ou null si MusicBrainz n'a pas répondu. */
async function spotifyLinkOnMusicBrainz(mbid: string, signal: AbortSignal | undefined, attempts: number): Promise<boolean | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await sleep(1500 * attempt, signal)
    await waitForSlot(signal)
    try {
      const response = await fetch(`${MB_API}/${mbid}?fmt=json&inc=url-rels`, {
        signal,
        headers: { Accept: 'application/json' },
      })
      // Fiche supprimée ou fusionnée : rien ne prouve qu'il est sur Spotify.
      if (response.status === 404) return false
      if (response.status === 503) continue
      if (!response.ok) return null
      const data = (await response.json()) as { relations?: { url?: { resource?: string } }[] }
      return (data.relations ?? []).some((r) => /open\.spotify\.com\/artist\//.test(r.url?.resource ?? ''))
    } catch (err) {
      if (signal?.aborted) throw err
      // Refus sans en-tête CORS : le navigateur n'y voit qu'une erreur réseau. On réessaie.
    }
  }
  return null
}

/** Musicien ou groupe de musique, sur 3 niveaux de sous-classes au plus (P279* prenait des secondes). */
const MUSIC_CLAUSE = `BIND(EXISTS {
      { ?item wdt:P106/wdt:P279?/wdt:P279?/wdt:P279? ?root.
        VALUES ?root { wd:Q639669 wd:Q177220 wd:Q36834 wd:Q130857 wd:Q183945 wd:Q753110 wd:Q2252262
                       wd:Q488205 wd:Q822146 wd:Q158852 wd:Q1278335 } }
      UNION { ?item wdt:P31/wdt:P279?/wdt:P279?/wdt:P279? ?group. VALUES ?group { wd:Q2088357 wd:Q215380 } }
    } AS ?music)`

const yes = (b?: { value: string }) => b?.value === 'true' || b?.value === '1'

/** Wikidata est souvent lent : 10 s par essai, et un deuxième essai si le premier échoue. */
async function sparql(query: string, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    try {
      const timeout = AbortSignal.timeout(10_000)
      const response = await fetch(SPARQL, {
        method: 'POST',
        headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `query=${encodeURIComponent(query)}`,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      if (!response.ok) throw new Error(`Wikidata : ${response.status}`)
      const data = await response.json()
      return (data.results?.bindings ?? []) as Partial<Record<string, { value: string }>>[]
    } catch (err) {
      if (signal?.aborted || attempt >= 1) throw err
      await sleep(1000, signal)
    }
  }
}

/**
 * Verdict et identifiant Spotify des fiches Wikidata trouvées par MBID (P434) ou identifiant Spotify
 * (P1902) ; null si Wikidata n'a pas répondu. Absent de la réponse : pas de fiche.
 */
async function askWikidata(
  property: 'P434' | 'P1902',
  keys: string[],
  signal?: AbortSignal,
): Promise<Map<string, { verdict: WikiVerdict; spotify: boolean }> | null> {
  // Une ligne par fiche : musicien ou groupe ? personne avec des métiers ? année de décès / de fin ?
  // identifiant Spotify ?
  const query = `SELECT ?key ?item ?music ?human ?jobs ?spotify (MIN(?year) AS ?end) (SAMPLE(?d) AS ?desc) WHERE {
    VALUES ?key { ${keys.map((k) => JSON.stringify(k)).join(' ')} }
    ?item wdt:${property} ?key.
    ${MUSIC_CLAUSE}
    BIND(EXISTS { ?item wdt:P31 wd:Q5 } AS ?human)
    BIND(EXISTS { ?item wdt:P106 [] } AS ?jobs)
    BIND(EXISTS { ?item wdt:P1902 [] } AS ?spotify)
    OPTIONAL { ?item wdt:P570|wdt:P576 ?date. BIND(YEAR(?date) AS ?year) }
    OPTIONAL { ?item schema:description ?d FILTER(LANG(?d) = "en") }
  } GROUP BY ?key ?item ?music ?human ?jobs ?spotify`
  try {
    // Plusieurs fiches pour un identifiant (artiste et projet) : il suffit d'une qui soit musicienne, et
    // d'une qui ait son identifiant Spotify.
    const found = new Map<string, { verdict: WikiVerdict; spotify: boolean }>()
    for (const row of await sparql(query, signal)) {
      const key = row.key?.value
      if (!key) continue
      const end = Number(row.end?.value)
      const verdict: WikiVerdict =
        (yes(row.human) && yes(row.jobs) && !yes(row.music)) || describedAsNotMusic({ disambiguation: row.desc?.value })
          ? 'not-music'
          : Number.isFinite(end) && end > 0 && end < OLDEST_YEAR
            ? 'too-old'
            : 'ok'
      const before = found.get(key)
      const best =
        !before || verdict === 'ok' || (before.verdict === 'not-music' && verdict === 'too-old') ? verdict : before.verdict
      found.set(key, { verdict: best, spotify: (before?.spotify ?? false) || yes(row.spotify) })
    }
    return found
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}

/**
 * Pour chaque nom : « not-music » si la fiche Wikidata la plus connue (nombre de Wikipédia) parmi celles
 * qui portent exactement ce nom est une personne qui n'est pas musicienne, une marque, une entreprise ou
 * un produit ; « ok » sinon (musicien le plus connu, ou rien de tel). null si Wikidata n'a pas répondu.
 */
async function askWikidataByName(names: string[], signal?: AbortSignal): Promise<Map<string, WikiVerdict> | null> {
  const labels = names.flatMap((n) => ['en', 'fr', 'mul'].map((lang) => `${JSON.stringify(n)}@${lang}`)).join(' ')
  // Entreprise, marque, produit, marque déposée, société, entreprise commerciale.
  const query = `SELECT ?label ?item ?music ?person ?thing ?links WHERE {
    VALUES ?label { ${labels} }
    ?item rdfs:label ?label; wikibase:sitelinks ?links.
    ${MUSIC_CLAUSE}
    BIND(EXISTS { ?item wdt:P31 wd:Q5; wdt:P106 [] } AS ?person)
    BIND(EXISTS { ?item wdt:P31/wdt:P279?/wdt:P279? ?k.
                  VALUES ?k { wd:Q4830453 wd:Q431289 wd:Q2424752 wd:Q167270 wd:Q783794 wd:Q6881511 } } AS ?thing)
  }`
  try {
    /** Par nom : la fiche qui compte la plus connue (musicienne ou non). */
    const best = new Map<string, { links: number; music: boolean }>()
    for (const row of await sparql(query, signal)) {
      const name = row.label?.value
      if (!name) continue
      const music = yes(row.music)
      const notMusic = !music && (yes(row.person) || yes(row.thing))
      if (!music && !notMusic) continue
      const links = Number(row.links?.value) || 0
      const before = best.get(name)
      // À égalité, le musicien l'emporte.
      if (!before || links > before.links || (links === before.links && music)) best.set(name, { links, music })
    }
    return new Map(names.map((n) => [n, best.get(n) && !best.get(n)!.music ? 'not-music' : 'ok']))
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}
