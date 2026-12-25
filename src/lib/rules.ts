import type { Genre } from './genre'

/**
 * Les règles communes à l'appli et aux scripts (scripts/artists.mjs, scripts/festivals.mjs, qui lisent
 * directement ce fichier) : elles ne sont écrites qu'ici. Pas d'import autre qu'un type : Node ne
 * trouverait pas le fichier.
 */

/**
 * Moins de fans Deezer que ça : pas de carte. Seulement les comptes quasi vides : les rappeurs
 * underground restent (mesuré le 2026-12-15 : Louca Le Franc Comtois, le plus petit de l'Index, 570 ;
 * Lyele 2 024 ; Bedry 7 419 ; le compte « Larry Page » 2).
 */
export const MIN_FANS = 30

/**
 * Mort (ou groupe séparé) avant cette année : le public de RapDex (20-30 ans) n'a pas pu le voir en
 * concert.
 */
export const OLDEST_YEAR = 2000

/** Identifiant MusicBrainz (et pas « spotify:… »). */
export const isMbid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)

/** « Fred again.. » → « fredagain » : même simplification que search_catalog (supabase/schema.sql). */
export const simpleName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

/**
 * Morceau de requête Wikidata : ?item est un musicien ou un groupe de musique, sur 3 niveaux de
 * sous-classes au plus (P279* prenait des secondes).
 */
export const MUSIC_CLAUSE = `BIND(EXISTS {
      { ?item wdt:P106/wdt:P279?/wdt:P279?/wdt:P279? ?root.
        VALUES ?root { wd:Q639669 wd:Q177220 wd:Q36834 wd:Q130857 wd:Q183945 wd:Q753110 wd:Q2252262
                       wd:Q488205 wd:Q822146 wd:Q158852 wd:Q1278335 } }
      UNION { ?item wdt:P31/wdt:P279?/wdt:P279?/wdt:P279? ?group. VALUES ?group { wd:Q2088357 wd:Q215380 } }
    } AS ?music)`

const RAP = /\b(rap|rapper|rappeur|rappeuse|hip[ -]?hop|trap|drill|grime)\b/i
/** « rapper », « hip hop » : sûrement du rap. (« trap » seul ne suffit pas : DJ Snake est « EDM/trap producer ».) */
const RAP_STRONG = /\b(rap|rapper|rappeur|rappeuse|hip[ -]?hop|mc)\b/i
const DJ =
  /\b(dj|electronic|electro|house|techno|edm|dance|trance|dubstep|brostep|drum and bass|hardstyle|frenchcore|gabber|uptempo|synthwave|producer)\b/i
const ROCK = /\b(rock|metal|metalcore|punk|grunge)\b/i
/** Pop au sens large : chanson, R&B, soul, reggae, afro… « dance-pop » et « electropop » sont de la pop, pas du DJ. */
const POP =
  /pop\b|\b(r&b|rnb|soul|funk|disco|jazz|folk|reggae|dancehall|zouk|afrobeats?|chanson|vari[ée]t[ée]|singer|songwriter|chanteuse|chanteur)\b/i
/** Dans une description : « English pop singer », sans rien d'électronique. */
const POP_STRONG = /pop\b/i

type Described = {
  name: string
  disambiguation?: string | null
  tags?: { name: string; count: number }[] | null
}

/** Le genre d'un tag ; l'ordre compte : « pop rap » est du rap, « pop rock » du rock, « dance-pop » de la pop. */
const genreOfTag = (tag: string): Genre | undefined =>
  RAP.test(tag) ? 'rap' : ROCK.test(tag) ? 'rock' : POP.test(tag) ? 'chant' : DJ.test(tag) ? 'dj' : undefined

/**
 * Rap, pop, rock ou DJ d'après le nom, la description, puis les tags : le genre qui a le plus de votes en
 * tout (le tag le plus voté ne suffit pas : « dance-pop » faisait de Rihanna une DJ).
 * La description passe avant les tags : Orelsan a le tag « dubstep » mais la description « French rapper ».
 * undefined : rien ne permet de le dire.
 */
export function knownGenre(artist: Described): Genre | undefined {
  const text = artist.disambiguation ?? ''
  if (/^dj\b/i.test(artist.name)) return 'dj'
  if (RAP_STRONG.test(text)) return 'rap'
  if (ROCK.test(text)) return 'rock'
  if (POP_STRONG.test(text)) return 'chant'
  if (DJ.test(text)) return 'dj'
  if (RAP.test(text)) return 'rap'
  const votes = new Map<Genre, number>()
  for (const { name, count } of artist.tags ?? []) {
    const genre = genreOfTag(name)
    if (genre) votes.set(genre, (votes.get(genre) ?? 0) + Math.max(count, 1))
  }
  const [best] = [...votes].sort((a, b) => b[1] - a[1])
  return best?.[0] ?? (POP.test(text) ? 'chant' : undefined)
}

/** Le même, avec Pop quand rien ne permet de le dire. */
export const guessGenre = (artist: Described): Genre => knownGenre(artist) ?? 'chant'

/** Genre d'un artiste que seul Spotify connaît (aucune description) : DJ si son nom le dit, sinon rap. */
export const guessSpotifyOnly = (name: string): Genre => (/^dj\b/i.test(name) ? 'dj' : 'rap')
