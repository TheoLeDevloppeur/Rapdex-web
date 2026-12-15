/**
 * Qui peut avoir une carte RapDex : un artiste de musique qu'on a pu voir en concert.
 *
 * MusicBrainz a des fiches pour des gens qui ne sont pas musiciens (un discours, un livre audio :
 * Abraham Lincoln, Albert Einstein, Elizabeth II…) et pour des artistes trop anciens pour le public
 * de RapDex (20-30 ans : rien vu en concert avant 2000). On les écarte, d'après Wikidata :
 * - pas musicien : une personne dont les métiers (P106) sont renseignés et dont aucun n'est un métier
 *   de la musique (chanteur, rappeur, musicien, compositeur, DJ, producteur… et tous leurs sous-métiers) ;
 *   ou dont la description courte dit acteur, youtubeur… sans un mot de musique (Gérard Depardieu,
 *   « French actor », a « chanteur » parmi ses métiers : écarté ; « singer and actress » : gardée) ;
 * - trop ancien : décès (P570) ou fin du groupe (P576) avant OLDEST_YEAR.
 * Pas de fiche Wikidata, ou fiche sans métier : bénéfice du doute (les rappeurs qui montent n'ont
 * souvent rien sur Wikidata). Les artistes que seul Spotify connaît (« spotify:… ») sont musiciens.
 *
 * Une requête SPARQL pour toute une liste ; réponses gardées 30 jours sur le téléphone.
 */

import { describedAsNotMusic } from './searchRanking'

/**
 * Mort (ou groupe séparé) avant cette année : le public de RapDex (20-30 ans) n'a pas pu le voir en
 * concert. Même valeur dans scripts/rarity.mjs.
 */
export const OLDEST_YEAR = 2000

export type Verdict = 'ok' | 'not-music' | 'too-old'

const SPARQL = 'https://query.wikidata.org/sparql'
// L'année et la version de la règle dans le nom : si elles changent, les anciens verdicts sont oubliés.
// (v2 : description courte)
const STORE_KEY = `rapdex-eligibilite-${OLDEST_YEAR}-v2`
const KEEP_MS = 30 * 24 * 3600 * 1000
const CHUNK = 60

const isMbid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)

type Stored = Record<string, { v: Verdict; at: number }>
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

/** Le verdict déjà connu (sans rien demander à Wikidata). */
export function knownVerdict(id: string): Verdict | undefined {
  if (!isMbid(id)) return 'ok'
  return store()[id]?.v
}

/** Trop ancien d'après une date MusicBrainz (« 1865-04-15 », « 1431 »). */
export function endedTooLongAgo(end: string | null | undefined) {
  const year = Number(end?.slice(0, 4))
  return Number.isFinite(year) && year > 0 && year < OLDEST_YEAR
}

/**
 * Verdict pour chaque identifiant (MBID). Wikidata injoignable : « ok » pour ceux qu'on n'a pas pu
 * vérifier (rien n'est bloqué ni retiré par erreur), et rien n'est gardé pour eux.
 */
export async function checkArtists(ids: string[], signal?: AbortSignal): Promise<Map<string, Verdict>> {
  const result = new Map<string, Verdict>()
  const todo: string[] = []
  for (const id of new Set(ids)) {
    const known = knownVerdict(id)
    if (known) result.set(id, known)
    else todo.push(id)
  }
  for (let i = 0; i < todo.length; i += CHUNK) {
    const chunk = todo.slice(i, i + CHUNK)
    const found = await askWikidata(chunk, signal)
    if (!found) {
      for (const id of chunk) result.set(id, 'ok')
      continue
    }
    const at = Date.now()
    for (const id of chunk) {
      const v = found.get(id) ?? 'ok'
      result.set(id, v)
      store()[id] = { v, at }
    }
    save()
  }
  return result
}

/** Les verdicts d'un paquet de MBID, ou null si Wikidata n'a pas répondu. */
async function askWikidata(mbids: string[], signal?: AbortSignal): Promise<Map<string, Verdict> | null> {
  // Une ligne par fiche : musicien ou groupe ? personne avec des métiers ? année de décès / de fin ?
  // Sous-métiers sur 3 niveaux au plus (« rappeur » → « chanteur » → « musicien ») : un parcours
  // illimité (P279*) prenait plusieurs secondes.
  const sparql = `SELECT ?mbid ?item ?music ?human ?jobs (MIN(?year) AS ?end) (SAMPLE(?d) AS ?desc) WHERE {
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
    OPTIONAL { ?item wdt:P570|wdt:P576 ?date. BIND(YEAR(?date) AS ?year) }
    OPTIONAL { ?item schema:description ?d FILTER(LANG(?d) = "en") }
  } GROUP BY ?mbid ?item ?music ?human ?jobs`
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
    type Row = Partial<Record<'mbid' | 'music' | 'human' | 'jobs' | 'end' | 'desc', { value: string }>>
    const yes = (b?: { value: string }) => b?.value === 'true' || b?.value === '1'
    // Plusieurs fiches pour un MBID (artiste et projet) : il suffit d'une qui soit musicienne.
    const found = new Map<string, Verdict>()
    for (const row of (data.results?.bindings ?? []) as Row[]) {
      const mbid = row.mbid?.value
      if (!mbid) continue
      const end = Number(row.end?.value)
      const verdict: Verdict =
        (yes(row.human) && yes(row.jobs) && !yes(row.music)) || describedAsNotMusic({ disambiguation: row.desc?.value })
          ? 'not-music'
          : Number.isFinite(end) && end > 0 && end < OLDEST_YEAR
            ? 'too-old'
            : 'ok'
      const before = found.get(mbid)
      if (!before || verdict === 'ok' || (before === 'not-music' && verdict === 'too-old')) found.set(mbid, verdict)
    }
    return found
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}
