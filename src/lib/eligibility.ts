/**
 * Qui peut avoir une carte RapDex : un artiste de musique présent sur Spotify, qu'on a pu voir en concert.
 *
 * MusicBrainz a des fiches pour des gens qui ne sont pas musiciens (un discours, un livre audio :
 * Abraham Lincoln, Albert Einstein, Elizabeth II…), pour des marques, des acteurs, et pour des artistes
 * trop anciens pour le public de RapDex (20-30 ans : rien vu en concert avant 2000). On les écarte :
 * - pas musicien (Wikidata) : une personne dont les métiers (P106) sont renseignés et dont aucun n'est
 *   un métier de la musique (chanteur, rappeur, musicien, compositeur, DJ, producteur… et leurs
 *   sous-métiers) ; ou dont la description courte dit acteur, youtubeur… sans un mot de musique
 *   (Gérard Depardieu, « French actor » : écarté ; « singer and actress » : gardée) ;
 * - trop ancien (Wikidata) : décès (P570) ou fin du groupe (P576) avant OLDEST_YEAR ;
 * - pas sur Spotify : il faut une preuve que l'artiste a sa page Spotify, l'une de :
 *   1. son identifiant Spotify sur Wikidata (P1902), demandé en même temps que le reste ;
 *   2. un lien open.spotify.com/artist sur sa fiche MusicBrainz (une requête par artiste, 1 par seconde) ;
 *   3. le même nom dans les résultats Spotify de la recherche, ou un identifiant Spotify sur la carte
 *      (`onSpotify`, fourni par l'appelant ; pas gardé : c'est une correspondance par le nom).
 *   Les artistes que seul Spotify connaît (« spotify:… ») y sont forcément.
 *
 * Réponses gardées 30 jours sur le téléphone. Wikidata injoignable : rien n'est bloqué ni retiré.
 */

import { sleep, waitForSlot } from './mbSlot'
import { describedAsNotMusic } from './searchRanking'

/**
 * Mort (ou groupe séparé) avant cette année : le public de RapDex (20-30 ans) n'a pas pu le voir en
 * concert. Même valeur dans scripts/rarity.mjs.
 */
export const OLDEST_YEAR = 2000

/** `unchecked` : peut-être sur Spotify, mais pas vérifié (vérifications limitées par l'appelant). */
export type Verdict = 'ok' | 'not-music' | 'too-old' | 'not-spotify' | 'unchecked'
type WikiVerdict = 'ok' | 'not-music' | 'too-old'

const SPARQL = 'https://query.wikidata.org/sparql'
const MB_API = 'https://musicbrainz.org/ws/2/artist'
// L'année et la version de la règle dans le nom : si elles changent, les anciens verdicts sont oubliés.
// (v2 : description courte ; v3 : présence sur Spotify)
const STORE_KEY = `rapdex-eligibilite-${OLDEST_YEAR}-v3`
const KEEP_MS = 30 * 24 * 3600 * 1000
const CHUNK = 60

const isMbid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)

/** v : verdict Wikidata ; s : sur Spotify (true / false), absent tant que ce n'est pas vérifié. */
type Stored = Record<string, { v: WikiVerdict; s?: boolean; at: number }>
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
  if (!isMbid(id)) return 'ok'
  const entry = store()[id]
  if (!entry) return undefined
  if (entry.v !== 'ok') return entry.v
  if (entry.s || onSpotify) return 'ok'
  return entry.s === false ? 'not-spotify' : undefined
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
}

/**
 * Verdict pour chaque identifiant (MBID). Wikidata ou MusicBrainz injoignable : « ok » pour ceux
 * qu'on n'a pas pu vérifier (rien n'est bloqué ni retiré par erreur), et rien n'est gardé pour eux.
 */
export async function checkArtists(ids: string[], options: CheckOptions = {}): Promise<Map<string, Verdict>> {
  const {
    signal,
    onSpotify = new Set<string>(),
    maxLookups = Infinity,
    mayLookUp = () => true,
    lookupBudgetMs = Infinity,
  } = options
  const all = [...new Set(ids)]
  const result = new Map<string, Verdict>()

  // 1. Wikidata, par paquets, pour ceux qu'on n'a jamais vérifiés.
  const todo = all.filter((id) => isMbid(id) && !store()[id])
  for (let i = 0; i < todo.length; i += CHUNK) {
    const chunk = todo.slice(i, i + CHUNK)
    const found = await askWikidata(chunk, signal)
    if (!found) {
      for (const id of chunk) result.set(id, 'ok')
      continue
    }
    const at = Date.now()
    for (const id of chunk) {
      const info = found.get(id)
      store()[id] = { v: info?.verdict ?? 'ok', ...(info?.spotify ? { s: true } : {}), at }
    }
    save()
  }

  // 2. Fiches MusicBrainz, pour les musiciens sans preuve Spotify.
  let lookups = 0
  const stopAt = Date.now() + lookupBudgetMs
  for (const id of all) {
    if (result.has(id) || knownVerdict(id, onSpotify.has(id)) !== undefined) continue
    if (lookups >= maxLookups || !mayLookUp(id) || Date.now() > stopAt) continue
    lookups++
    // Pressé (recherche) : un seul essai, MusicBrainz débordé ne doit pas faire attendre.
    const hurried = lookupBudgetMs !== Infinity
    const linked = await spotifyLinkOnMusicBrainz(id, signal, hurried ? 1 : 3)
    if (linked === null) {
      // Pas de réponse : la recherche le cache (« unchecked ») ; le tri des cartes, lui, ne retire rien.
      if (!hurried) result.set(id, 'ok')
      continue
    }
    store()[id] = { ...store()[id], s: linked, at: Date.now() }
    save()
  }

  for (const id of all) {
    if (!result.has(id)) result.set(id, knownVerdict(id, onSpotify.has(id)) ?? 'unchecked')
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

/** Verdict Wikidata et identifiant Spotify d'un paquet de MBID, ou null si Wikidata n'a pas répondu. */
async function askWikidata(
  mbids: string[],
  signal?: AbortSignal,
): Promise<Map<string, { verdict: WikiVerdict; spotify: boolean }> | null> {
  // Une ligne par fiche : musicien ou groupe ? personne avec des métiers ? année de décès / de fin ?
  // identifiant Spotify ? Sous-métiers sur 3 niveaux au plus (« rappeur » → « chanteur » → « musicien ») :
  // un parcours illimité (P279*) prenait plusieurs secondes.
  const sparql = `SELECT ?mbid ?item ?music ?human ?jobs ?spotify (MIN(?year) AS ?end) (SAMPLE(?d) AS ?desc) WHERE {
    VALUES ?mbid { ${mbids.map((m) => `"${m}"`).join(' ')} }
    ?item wdt:P434 ?mbid.
    BIND(EXISTS {
      { ?item wdt:P106/wdt:P279?/wdt:P279?/wdt:P279? ?root.
        VALUES ?root { wd:Q639669 wd:Q177220 wd:Q36834 wd:Q130857 wd:Q183945 wd:Q753110 wd:Q2252262
                       wd:Q488205 wd:Q822146 wd:Q158852 wd:Q1278335 } }
      UNION { ?item wdt:P31/wdt:P279?/wdt:P279?/wdt:P279? ?group. VALUES ?group { wd:Q2088357 wd:Q215380 } }
    } AS ?music)
    BIND(EXISTS { ?item wdt:P31 wd:Q5 } AS ?human)
    BIND(EXISTS { ?item wdt:P106 [] } AS ?jobs)
    BIND(EXISTS { ?item wdt:P1902 [] } AS ?spotify)
    OPTIONAL { ?item wdt:P570|wdt:P576 ?date. BIND(YEAR(?date) AS ?year) }
    OPTIONAL { ?item schema:description ?d FILTER(LANG(?d) = "en") }
  } GROUP BY ?mbid ?item ?music ?human ?jobs ?spotify`
  try {
    const timeout = AbortSignal.timeout(6000)
    const response = await fetch(SPARQL, {
      method: 'POST',
      headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `query=${encodeURIComponent(sparql)}`,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!response.ok) return null
    const data = await response.json()
    type Row = Partial<Record<'mbid' | 'music' | 'human' | 'jobs' | 'spotify' | 'end' | 'desc', { value: string }>>
    const yes = (b?: { value: string }) => b?.value === 'true' || b?.value === '1'
    // Plusieurs fiches pour un MBID (artiste et projet) : il suffit d'une qui soit musicienne, et d'une
    // qui ait son identifiant Spotify.
    const found = new Map<string, { verdict: WikiVerdict; spotify: boolean }>()
    for (const row of (data.results?.bindings ?? []) as Row[]) {
      const mbid = row.mbid?.value
      if (!mbid) continue
      const end = Number(row.end?.value)
      const verdict: WikiVerdict =
        (yes(row.human) && yes(row.jobs) && !yes(row.music)) || describedAsNotMusic({ disambiguation: row.desc?.value })
          ? 'not-music'
          : Number.isFinite(end) && end > 0 && end < OLDEST_YEAR
            ? 'too-old'
            : 'ok'
      const before = found.get(mbid)
      const best =
        !before || verdict === 'ok' || (before.verdict === 'not-music' && verdict === 'too-old') ? verdict : before.verdict
      found.set(mbid, { verdict: best, spotify: (before?.spotify ?? false) || yes(row.spotify) })
    }
    return found
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}
