#!/usr/bin/env node
/**
 * Script de rareté RapDex — lancé chaque jour (GitHub Actions : .github/workflows/rarity.yml).
 *
 * Artistes suivis : la liste scripts/seed-artists.txt + tous les artistes que les joueurs ont dans leur
 * collection (comptes Supabase, fonction collected_artists). Un artiste ajouté par un joueur reçoit donc
 * sa rareté au calcul suivant (le lendemain au plus tard).
 * Chaque artiste est mesuré au plus une fois par semaine (mesures gardées dans artists.json) : le calcul
 * quotidien ne mesure que les nouveaux, puis reclasse tout le monde.
 * Un artiste qu'on ne peut pas mesurer (introuvable sur Deezer, aucun fan, artiste que seul Spotify
 * connaît) est « commune » : peu de demande. Seule une panne passagère le laisse sans rareté.
 *
 * Rareté = demande ÷ offre
 *   demande = fans Deezer (public très français, comme celui de RapDex ; les rappeurs émergents y ont
 *             tous une page, contrairement à Wikipédia, et le chiffre bouge lentement, sans effet buzz)
 *   offre   = concerts des 3 dernières années, les plus récents comptant plus :
 *             × 1 pour les 12 derniers mois, × 0,5 pour l'année d'avant, × 0,25 pour celle d'encore avant
 *             (une pause d'un an ne rend plus un artiste rare d'un coup)
 *   score   = demande ÷ √(offre + 1)
 *             (racine carrée : on collectionne les artistes vus en concert, donc ceux qui tournent ;
 *             diviser par le nombre brut de concerts les rendait presque tous « commune »)
 * Puis classement par centiles parmi les artistes collectionnés par les joueurs : 10 % légendaire,
 * 15 % épique, 30 % rare, 45 % commune. Les autres artistes de la liste prennent la rareté du seuil
 * qu'ils atteignent.
 * Rareté figée : la première rareté donnée à un artiste ne change plus (sauf s'il devient icône) ; le
 * calcul du jour ne sert qu'aux nouveaux artistes. Tout le monde a la même rareté pour le même artiste.
 * Exception : un artiste mesuré sur le mauvais compte Deezer est reclassé une fois (voir fixDeezerAccounts).
 *
 * Artistes suivis aussi : ceux que la recherche de l'appli a fait entrer au catalogue (scripts/catalog.json,
 * « requested »), MAX_NEW_FROM_SEARCH nouveaux par calcul.
 *
 * Icône (au-dessus de légendaire, hors classement) : les monuments de la musique, dont parlent au moins
 * ICON_MIN_WIKIPEDIAS Wikipédia (Michael Jackson : 325 langues, Beyoncé 180, Rihanna 159), plus ceux
 * ajoutés à la main dans scripts/special-artists.txt (et moins ceux qu'on y retire).
 * En mémoire : artistes décédés (date de décès sur Wikidata), sauf erreur signalée dans le même fichier.
 * La carte garde sa rareté et affiche un badge.
 *
 * Toutes les sources sont gratuites et ouvertes, sauf setlist.fm qui demande une clé (gratuite).
 * - MusicBrainz : nom → MBID (l'identifiant des cartes et de setlist.fm)
 * - Deezer : la demande (nombre de fans), sans clé
 * - setlist.fm : l'offre (concerts)
 * - Wikidata : nombre de Wikipédia (icônes) et date de décès
 *
 * Entrées :  scripts/seed-artists.txt   un nom d'artiste par ligne (la liste à suivre) ;
 *                                       « Nom | MBID » pour imposer le bon artiste en cas d'homonyme
 *            scripts/special-artists.txt icônes ajoutées ou retirées à la main, décès à ignorer
 *            scripts/artists.json       cache nom → MBID, artiste Deezer, mesures (rempli automatiquement)
 * Sorties :  public/rarity.json         { "<mbid>": "legendaire", ..., "$formule": 2,
 *                                         "$deces": { "<mbid>": "2009-06-25" } } lu par l'appli
 *                                       ($formule : version du calcul, voir FORMULA)
 *            scripts/rarity-report.md   tableau pour vérifier que le classement est crédible
 *
 * Variables d'environnement (lues aussi dans .env.local avec npm run rarity) :
 *   SETLISTFM_API_KEY   clé API setlist.fm (gratuite, usage non commercial : https://www.setlist.fm/settings/api)
 *   RAPDEX_CONTACT      (optionnel) une adresse ou une URL de contact, demandée par MusicBrainz
 *   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY
 *                       (optionnel) projet Supabase des comptes : artistes collectionnés par les joueurs
 *
 * Options :
 *   --resolve-only      seulement compléter le cache (MBID) : pas besoin de clé
 *   --dry-run           calculer et écrire le rapport, sans toucher public/rarity.json (pour vérifier
 *                       le classement avant qu'il ne se fige dans les cartes)
 *   --limit=N           ne traiter que les N premiers artistes (pour tester)
 */
import { readdir, readFile, rename, writeFile } from 'node:fs/promises'

const SEED_FILE = 'scripts/seed-artists.txt'
const SPECIAL_FILE = 'scripts/special-artists.txt'
const CACHE_FILE = 'scripts/artists.json'
const OUTPUT_FILE = 'public/rarity.json'
const REPORT_FILE = 'scripts/rarity-report.md'

/** Part cumulée des artistes, du meilleur score au moins bon. */
const TIERS = [
  { rarity: 'legendaire', upTo: 0.1 }, // 10 % : assez pour avoir une vraie chance d'en obtenir une
  { rarity: 'epique', upTo: 0.25 }, // 15 %
  { rarity: 'rare', upTo: 0.55 }, // 30 %
  { rarity: 'commune', upTo: 1 },
]
/**
 * Les centiles se calculent sur les artistes que les joueurs collectionnent vraiment, pas sur la liste
 * de départ (pleine de stars qui prenaient toutes les places rares). En dessous de ce nombre d'artistes
 * collectionnés, on classe tout le monde ensemble.
 */
const MIN_PLAYER_POOL = 20
/**
 * Icône : au moins autant de Wikipédia (une par langue) parlent de l'artiste. En décembre 2026, 150
 * donne Michael Jackson, The Beatles, Lady Gaga, Queen, Beyoncé, Eminem, Lana Del Rey, Rihanna.
 */
const ICON_MIN_WIKIPEDIAS = 150
/** Notoriété et décès relus sur Wikidata une fois par semaine. */
const WIKI_MAX_AGE_MS = 7 * 24 * 3600 * 1000
/** Poids des concerts selon leur ancienneté : 12 derniers mois, année d'avant, année encore avant. */
const YEAR_WEIGHTS = [1, 0.5, 0.25]
/** Au-delà (20 concerts par page), on arrête de compter (garde le quota setlist.fm de 1 440 requêtes/jour). */
const MAX_SETLIST_PAGES = 12
/** Une mesure (fans + concerts) reste valable 6 jours : chaque artiste est remesuré une fois par semaine. */
const MEASURE_MAX_AGE_MS = 6 * 24 * 3600 * 1000
/**
 * Version du calcul, écrite dans rarity.json. Quand elle change, l'appli refige une fois la rareté
 * des cartes déjà obtenues (src/lib/db.ts, freezeRarities). 1 : vues Wikipédia ; 2 : fans Deezer ;
 * 3 : rareté figée par artiste (même calcul que 2 : les cartes prennent une fois la rareté figée de
 * leur artiste, tout le monde a ainsi la même). Au-delà, elle monte toute seule quand des artistes sont
 * reclassés : la version publiée peut donc dépasser FORMULA.
 */
const FORMULA = 3
/** Depuis cette version, le calcul est le même : les raretés déjà données sont gardées (figées). */
const SAME_CALC_SINCE = 2
/**
 * Artistes venus des recherches de l'appli (scripts/catalog.json) mesurés pour la première fois, au plus
 * par calcul (quota setlist.fm : 1 440 requêtes par jour, jusqu'à 12 par artiste). Les autres attendent.
 */
const MAX_NEW_FROM_SEARCH = 50
const CATALOG_FILE = 'scripts/catalog.json'
const FESTIVALS_DIR = 'src/data/festivals'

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
const waitDeezer = throttle(150) // Deezer : 50 requêtes par 5 s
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

// ---------- 2 et 3. Demande : fans Deezer ----------

/**
 * Appel à l'API Deezer. Deezer répond 200 même en cas d'erreur, avec { error: { code } } :
 * code 4 = trop de requêtes (on attend et on réessaie), code 800 = artiste inexistant (null).
 */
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

/** Lien Deezer officiel de la fiche MusicBrainz (« https://www.deezer.com/artist/390 » → 390), ou null. */
async function deezerIdFromMusicBrainz(mbid) {
  const data = await getJson(`https://musicbrainz.org/ws/2/artist/${mbid}?fmt=json&inc=url-rels`, {
    wait: waitMusicBrainz,
  })
  for (const relation of data?.relations ?? []) {
    const id = relation.url?.resource?.match(/deezer\.com\/(?:[a-z]{2}\/)?artist\/(\d+)/)?.[1]
    if (id) return Number(id)
  }
  return null
}

/**
 * Comptes Deezer de chaque artiste d'après Wikidata (propriété P2722) : Map MBID → [identifiants].
 * Wikidata en panne : table vide, on fait sans.
 */
async function deezerIdsFromWikidata(mbids) {
  const ids = new Map()
  for (let i = 0; i < mbids.length; i += 150) {
    const values = mbids.slice(i, i + 150).map((m) => `"${m}"`).join(' ')
    const query = `SELECT ?mbid ?deezer WHERE { VALUES ?mbid { ${values} } ?item wdt:P434 ?mbid; wdt:P2722 ?deezer }`
    try {
      await waitWikidata()
      const response = await fetch('https://query.wikidata.org/sparql', {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/sparql-results+json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: `query=${encodeURIComponent(query)}`,
      })
      if (!response.ok) throw new Error(`Wikidata : ${response.status}`)
      for (const row of (await response.json()).results.bindings) {
        const id = Number(row.deezer.value)
        if (id) ids.set(row.mbid.value, [...new Set([...(ids.get(row.mbid.value) ?? []), id])])
      }
    } catch (err) {
      console.log(`  ! ${err.message} (comptes Deezer pas vérifiés cette fois)`)
    }
  }
  return ids
}

/** Le plus suivi de ces comptes Deezer, ou null si aucun n'existe. */
async function mostFollowed(ids) {
  let best = null
  for (const id of ids) {
    const data = await deezer(`/artist/${id}`)
    if (data && (!best || (data.nb_fan ?? 0) > best.fans)) best = { deezerId: data.id, deezerName: data.name, fans: data.nb_fan ?? 0 }
  }
  return best
}

/**
 * Deezer a parfois un deuxième compte presque vide pour un même artiste, et MusicBrainz pointe dessus
 * (Skrillex : 6 fans au lieu de 3,8 millions). Quand Wikidata donne un autre compte, on garde le plus
 * suivi des deux. Jamais un compte trouvé seulement par le nom : ce serait celui d'un homonyme
 * (« Zed », 28 fans, n'est pas le « Zed » à 241 000 fans).
 * L'artiste corrigé est marqué `regrade` : sa rareté, figée sur une mauvaise mesure, est recalculée.
 */
async function fixDeezerAccounts(cache, names, wikidataIds) {
  for (const name of names) {
    const entry = cache[name]
    const others = (wikidataIds.get(entry.mbid) ?? []).filter((id) => id !== entry.deezerId)
    if (!entry.deezerId || entry.deezerVia !== 'musicbrainz' || others.length === 0) continue
    try {
      const found = await mostFollowed(others)
      if (!found || found.fans <= (entry.fans ?? 0)) continue
      console.log(`  ${name} : mauvais compte Deezer corrigé (${entry.fans ?? 0} → ${found.fans} fans)`)
      Object.assign(entry, found, { fansAt: new Date().toISOString(), regrade: true })
    } catch (err) {
      console.log(`  ! ${name} (compte Deezer) : ${err.message}`)
    }
  }
}

/**
 * L'artiste Deezer d'une fiche MusicBrainz :
 * 1. le lien Deezer de la fiche MusicBrainz ou de Wikidata (`wikidataIds`) ; s'ils donnent plusieurs
 *    comptes, le plus suivi (voir fixDeezerAccounts) ;
 * 2. sinon, l'artiste Deezer portant exactement ce nom (le plus suivi s'il y en a plusieurs),
 *    sauf pour un homonyme d'un artiste déjà suivi (« Zed [8ad166a1] ») : son nom désigne surtout
 *    l'autre, plus connu ; on le laisse sans demande plutôt que de lui donner les fans d'un autre.
 */
async function resolveDeezer(mbid, name, homonym, wikidataIds = []) {
  // MusicBrainz débordé (il refuse parfois une requête sur deux) : on passe au nom, sauf pour un homonyme
  // dont le lien est la seule façon de trouver le bon compte (il sera mesuré au prochain calcul).
  let linked = null
  try {
    linked = await deezerIdFromMusicBrainz(mbid)
  } catch (err) {
    if (homonym && wikidataIds.length === 0) throw err
  }
  const known = await mostFollowed(new Set([linked, ...wikidataIds].filter(Boolean)))
  if (known) return { ...known, deezerVia: 'musicbrainz' }
  if (homonym) return { deezerId: null }
  const data = await deezer(`/search/artist?limit=25&q=${encodeURIComponent(name)}`)
  const target = fold(name)
  const best = (data?.data ?? [])
    .filter((a) => fold(a.name) === target)
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0]
  return best ? { deezerId: best.id, deezerName: best.name, fans: best.nb_fan ?? 0, deezerVia: 'nom' } : { deezerId: null }
}

/** Nombre de fans d'un artiste Deezer déjà connu ; null s'il n'existe plus. */
async function deezerFans(id) {
  const data = await deezer(`/artist/${id}`)
  return data ? (data.nb_fan ?? 0) : null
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

// ---------- 4 bis. Icônes et décès (Wikidata) ----------

const waitWikidata = throttle(1000)

/**
 * Pour chaque MBID : { wikipedias, death } — nombre de Wikipédia qui parlent de l'artiste (0 s'il n'a
 * pas de fiche) et date de décès (« 2009-06-25 ») ou null. Par paquets de 150 MBID.
 */
async function wikidataFacts(mbids) {
  const facts = new Map(mbids.map((mbid) => [mbid, { wikipedias: 0, death: null }]))
  for (let i = 0; i < mbids.length; i += 150) {
    const chunk = mbids.slice(i, i + 150)
    const query = `SELECT ?mbid ?links ?death WHERE {
      VALUES ?mbid { ${chunk.map((m) => `"${m}"`).join(' ')} }
      ?item wdt:P434 ?mbid; wikibase:sitelinks ?links.
      OPTIONAL { ?item wdt:P570 ?death }
    }`
    let data = null
    for (let attempt = 0; attempt < 4 && !data; attempt++) {
      await waitWikidata()
      const response = await fetch('https://query.wikidata.org/sparql', {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/sparql-results+json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: `query=${encodeURIComponent(query)}`,
      })
      if (response.status === 429 || response.status >= 500) {
        await sleep(5000 * (attempt + 1))
        continue
      }
      if (!response.ok) throw new Error(`Wikidata : ${response.status}`)
      data = await response.json()
    }
    if (!data) throw new Error('Wikidata refuse toujours après 4 essais')
    // Plusieurs fiches pour un même MBID (artiste et projet) : on garde la plus connue.
    for (const row of data.results.bindings) {
      const fact = facts.get(row.mbid.value)
      fact.wikipedias = Math.max(fact.wikipedias, Number(row.links.value))
      // Date de décès précise au jour (les dates incertaines « 1950 » sont ramenées au 1er janvier).
      if (row.death?.value && /^\d{4}-\d{2}-\d{2}/.test(row.death.value)) fact.death ??= row.death.value.slice(0, 10)
    }
  }
  return facts
}

/**
 * scripts/special-artists.txt : une règle par ligne.
 *   icône : Nom            (ou « icône : Nom | MBID » pour un homonyme) — icône même sous le seuil
 *   pas icône : Nom        — jamais icône, même au-dessus du seuil
 *   pas décédé : Nom       — date de décès erronée sur Wikidata : pas de badge
 */
async function readSpecials() {
  const specials = { icons: [], notIcons: new Set(), alive: new Set(), aliveMbids: new Set() }
  let text = ''
  try {
    text = await readText(SPECIAL_FILE)
  } catch {
    return specials
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const match = line.match(/^([^:]+):(.+)$/)
    if (!match) {
      console.log(`  ! ${SPECIAL_FILE} : ligne ignorée « ${line} »`)
      continue
    }
    const rule = fold(match[1])
    const [name, mbid] = match[2].split('|').map((part) => part.trim())
    if (rule === 'icone') specials.icons.push({ name, mbid })
    else if (rule === 'pasicone') specials.notIcons.add(fold(name))
    else if (rule === 'pasdecede') {
      specials.alive.add(fold(name))
      if (mbid) specials.aliveMbids.add(mbid)
    }
    else console.log(`  ! ${SPECIAL_FILE} : règle inconnue « ${match[1].trim()} »`)
  }
  return specials
}

/** Mort ou séparé avant cette année : trop tôt pour le public de RapDex, 20-30 ans (src/lib/eligibility.ts). */
const OLDEST_YEAR = 2000

/**
 * Les MBID qui n'ont rien à faire dans RapDex, même règle que l'appli (src/lib/eligibility.ts) :
 * une personne dont aucun métier n'est dans la musique (Abraham Lincoln, Elizabeth II…) ou décrite comme
 * acteur, youtubeur… sans un mot de musique (Gérard Depardieu, « French actor »), ou un artiste
 * mort / un groupe séparé avant OLDEST_YEAR. Wikidata en panne : personne n'est écarté.
 */
/** Description courte d'un non-musicien, sans mot de musique : mêmes listes que src/lib/searchRanking.ts. */
const NOT_MUSIC =
  /\b(actor|actress|acteur|actrice|comedian|humou?rist|humoriste|politician|president|minister|king|queen|prince|princess|footballer|soccer|basketball|tennis|athlete|boxer|wrestler|racing driver|author|writer|novelist|poet|journalist|presenter|television|tv host|radio host|youtuber|vlogger|streamer|influencer|film director|filmmaker|screenwriter|painter|designer|philosopher|scientist|physicist|chef|model|businessman|businesswoman|entrepreneur|narrator|voice actor|activist|religious|priest|pope)\b/i
const MUSIC =
  /\b(singer|rapper|rap|musician|band|group|duo|trio|dj|producer|composer|songwriter|guitarist|pianist|drummer|bassist|vocalist|hip[ -]?hop|rock|pop|jazz|metal|soul|r&b|rnb|electro|electronic|techno|house|reggae|funk|orchestra|choir|mc|beatmaker|chanteur|chanteuse|rappeur|rappeuse|musicien|musicienne|groupe|music|musique)\b/i
const describedAsNotMusic = (desc) => !!desc && NOT_MUSIC.test(desc) && !MUSIC.test(desc)

async function ineligibleMbids(mbids) {
  const bad = new Set()
  for (let i = 0; i < mbids.length; i += 60) {
    const chunk = mbids.slice(i, i + 60)
    const query = `SELECT ?mbid ?music ?human ?jobs (MIN(?year) AS ?end) (SAMPLE(?d) AS ?desc) WHERE {
      VALUES ?mbid { ${chunk.map((m) => `"${m}"`).join(' ')} }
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
      await waitWikidata()
      const response = await fetch('https://query.wikidata.org/sparql', {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/sparql-results+json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: `query=${encodeURIComponent(query)}`,
      })
      if (!response.ok) throw new Error(`Wikidata : ${response.status}`)
      const data = await response.json()
      // Plusieurs fiches pour un MBID : il suffit d'une qui soit acceptable.
      const verdicts = new Map()
      for (const row of data.results.bindings) {
        const yes = (b) => b?.value === 'true' || b?.value === '1'
        const end = Number(row.end?.value)
        const ok =
          !(yes(row.human) && yes(row.jobs) && !yes(row.music)) &&
          !describedAsNotMusic(row.desc?.value) &&
          !(end > 0 && end < OLDEST_YEAR)
        verdicts.set(row.mbid.value, verdicts.get(row.mbid.value) || ok)
      }
      for (const [mbid, ok] of verdicts) if (!ok) bad.add(mbid)
    } catch (err) {
      console.log(`  ! ${err.message} (pas de tri des non-musiciens cette fois)`)
    }
  }
  return bad
}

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

/** Les artistes des boosters de festivals (src/data/festivals, voir scripts/festivals.mjs), une fois chacun. */
async function readFestivalArtists() {
  const artists = new Map()
  try {
    for (const file of (await readdir(FESTIVALS_DIR)).filter((f) => f.endsWith('.json'))) {
      const { days } = JSON.parse(await readText(`${FESTIVALS_DIR}/${file}`))
      for (const artist of days.flatMap((d) => d.stages.flatMap((s) => s.artists))) artists.set(artist.id, artist)
    }
  } catch (err) {
    console.log(`  ! Boosters de festivals : ${err.message}`)
  }
  return [...artists.values()]
}

// ---------- Programme principal ----------

/**
 * @typedef {{
 *   mbid: string|null, mbName?: string, fromPlayers?: boolean,
 *   deezerId?: number|null, deezerName?: string, fans?: number, fansAt?: string,
 *   concerts?: number[], measuredAt?: string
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
  // Icônes ajoutées à la main : suivies comme les artistes de la liste.
  const specials = await readSpecials()
  for (const { name, mbid } of specials.icons) {
    lines.push([name])
    if (mbid) pinned.set(name, mbid)
  }

  /** @type {Record<string, CacheEntry>} */
  let cache = {}
  try {
    cache = JSON.parse(await readText(CACHE_FILE))
  } catch {
    // Premier lancement : pas encore de cache.
  }
  // Écrit à côté puis remplace d'un coup : un arrêt en pleine écriture ne laisse pas un fichier coupé.
  const saveCache = async () => {
    await writeFile(`${CACHE_FILE}.tmp`, JSON.stringify(sortKeys(cache), null, 2) + '\n')
    await rename(`${CACHE_FILE}.tmp`, CACHE_FILE)
  }

  // 0. MBID imposés dans seed-artists.txt : on remplace l'ancienne association (et ses mesures).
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
  /** Artistes que seul Spotify connaît (« spotify:… ») : ni MusicBrainz, ni setlist.fm. */
  const spotifyOnly = new Set()
  /** Clés (cache) des artistes présents aujourd'hui dans au moins une collection : la base du classement. */
  const collectedKeys = new Set()
  const collected = limit === Infinity ? await collectedArtists() : []
  const mbidOf = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
  /** MBID écartés (pas musiciens, trop anciens) : leur ancienne rareté n'est pas gardée. */
  const removedIds = new Set()
  if (collected.length) {
    // Non-musiciens et artistes trop anciens ajoutés par des joueurs : ni rareté, ni place dans l'Index.
    const excluded = await ineligibleMbids(
      [...new Set([...collected.map((c) => c.artist_id), ...Object.values(cache).filter((e) => e.fromPlayers).map((e) => e.mbid)])].filter(
        (id) => id && mbidOf.test(id),
      ),
    )
    for (const [key, entry] of Object.entries(cache)) {
      if (entry.fromPlayers && excluded.has(entry.mbid)) {
        delete cache[key]
        followed.delete(key)
      }
    }
    excluded.forEach((id) => removedIds.add(id))
    if (excluded.size) console.log(`Écartés (pas musiciens ou trop anciens) : ${excluded.size} artistes des joueurs.`)
    const byMbid = new Map(Object.entries(cache).filter(([, e]) => e.mbid).map(([key, e]) => [e.mbid, key]))
    let fresh = 0
    for (const { artist_id: id, name } of collected) {
      if (id.startsWith('spotify:')) {
        spotifyOnly.add(id)
        continue
      }
      if (!mbidOf.test(id) || excluded.has(id)) continue
      let key = byMbid.get(id)
      if (!key) {
        // Même nom qu'un autre artiste suivi (homonyme) : on ajoute le début du MBID au nom.
        key = cache[name] ? `${name} [${id.slice(0, 8)}]` : name
        cache[key] = { mbid: id, mbName: name, fromPlayers: true }
        byMbid.set(id, key)
        fresh++
      }
      followed.add(key)
      collectedKeys.add(key)
    }
    console.log(`Collections des joueurs : ${collected.length} artistes, dont ${fresh} nouveaux à suivre.`)
  }

  // Artistes entrés au catalogue grâce aux recherches de l'appli (vérifiés par scripts/catalog.mjs) :
  // ils reçoivent aussi une rareté, figée comme les autres.
  if (limit === Infinity) {
    let catalog = {}
    try {
      catalog = JSON.parse(await readText(CATALOG_FILE))
    } catch {
      // Pas encore de catalogue.
    }
    const byMbid = new Map(Object.entries(cache).filter(([, e]) => e.mbid).map(([key, e]) => [e.mbid, key]))
    let fromSearch = 0
    for (const [id, entry] of Object.entries(catalog)) {
      // Compte Spotify pas prouvé (homonyme obscur qui avait le compte d'un autre, voir catalog.mjs) :
      // ni suivi ni rareté, même avant que le catalogue ne le retire.
      const unproven = entry?.requested && !entry.confirmed && !entry.mbSpotifyId && mbidOf.test(id)
      if (entry?.rejected || unproven) {
        // Sauf s'il est aussi dans une collection ou la liste de départ : il y garde sa place.
        const key = byMbid.get(id)
        if (!key || (cache[key].fromSearch && !collectedKeys.has(key))) {
          removedIds.add(id)
          if (key) followed.delete(key)
        }
        continue
      }
      if (!entry?.requested || !entry.name) continue
      if (id.startsWith('spotify:')) {
        spotifyOnly.add(id)
        continue
      }
      if (!mbidOf.test(id) || removedIds.has(id)) continue
      let key = byMbid.get(id)
      if (!key) {
        key = cache[entry.name] ? `${entry.name} [${id.slice(0, 8)}]` : entry.name
        cache[key] = { mbid: id, mbName: entry.name, fromSearch: true }
        byMbid.set(id, key)
      }
      followed.add(key)
      fromSearch++
    }
    if (fromSearch) console.log(`Venus des recherches de l'appli (catalogue) : ${fromSearch} artistes suivis.`)

    // Artistes au programme des boosters de festivals : suivis de la même façon (MAX_NEW_FROM_SEARCH
    // nouveaux par calcul), pour que leurs cartes aient une vraie rareté.
    const festivalArtists = await readFestivalArtists()
    for (const { id, name } of festivalArtists) {
      if (id.startsWith('spotify:')) {
        spotifyOnly.add(id)
        continue
      }
      if (!mbidOf.test(id) || removedIds.has(id)) continue
      let key = byMbid.get(id)
      if (!key) {
        key = cache[name] ? `${name} [${id.slice(0, 8)}]` : name
        cache[key] = { mbid: id, mbName: name, fromSearch: true }
        byMbid.set(id, key)
      }
      followed.add(key)
    }
    if (festivalArtists.length) console.log(`Boosters de festivals : ${festivalArtists.length} artistes suivis.`)
  }
  let artists = [...followed]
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

  const notFound = artists.filter((name) => name in cache && !cache[name].mbid)
  const pending = artists.filter((name) => !(name in cache))
  if (notFound.length) {
    console.log(`Introuvables sur MusicBrainz (sans rareté) : ${notFound.join(', ')}`)
    console.log('  → précise leur MBID dans seed-artists.txt : « Nom | MBID »')
  }
  if (pending.length) console.log(`À compléter au prochain calcul : ${pending.join(', ')}`)
  if (resolveOnly) return

  // 1 bis. Artistes de la liste de départ trop anciens pour le public (morts ou séparés avant
  // OLDEST_YEAR) ou pas musiciens : pas de rareté, donc pas de place dans l'Index.
  const seedMbids = [...new Set(artists.filter((name) => !cache[name]?.fromPlayers).map((name) => cache[name]?.mbid))]
  const banned = await ineligibleMbids(seedMbids.filter((id) => id && mbidOf.test(id)))
  if (banned.size) {
    const out = artists.filter((name) => banned.has(cache[name]?.mbid))
    console.log(`Écartés de la liste (pas musiciens ou partis avant ${OLDEST_YEAR}) : ${out.join(', ')}`)
    artists = artists.filter((name) => !banned.has(cache[name]?.mbid))
    banned.forEach((id) => removedIds.add(id))
  }

  // 2 à 4. Demande (fans Deezer) et offre (concerts sur 3 ans), chacune au plus une fois par semaine
  const now = Date.now()
  const recent = (date) => date && now - Date.parse(date) < MEASURE_MAX_AGE_MS
  const measurable = artists.filter((name) => cache[name]?.mbid)
  const isFresh = (e) => recent(e.fansAt) && e.fans !== undefined && (e.fans === 0 || (recent(e.measuredAt) && e.concerts))
  // Venus des recherches et jamais mesurés : MAX_NEW_FROM_SEARCH par calcul (les autres attendent).
  let newFromSearch = 0
  const todo = measurable
    .filter((name) => !isFresh(cache[name]))
    .filter((name) => !(cache[name].fromSearch && cache[name].fans === undefined) || newFromSearch++ < MAX_NEW_FROM_SEARCH)
  console.log(
    `\nFans Deezer et concerts des 3 dernières années : ` +
      `${todo.length} artistes à mesurer, ${measurable.length - todo.length} déjà mesurés cette semaine.`,
  )
  if (todo.some((name) => !recent(cache[name].measuredAt)) && !process.env.SETLISTFM_API_KEY) {
    throw new Error('Variable SETLISTFM_API_KEY manquante (mets ta clé setlist.fm dans .env.local, voir .env.example).')
  }
  // Bon compte Deezer : vérifié sur Wikidata à chaque calcul, même pour les artistes déjà mesurés.
  const wikidataDeezer = await deezerIdsFromWikidata([...new Set(measurable.map((name) => cache[name].mbid))])
  await fixDeezerAccounts(cache, measurable, wikidataDeezer)
  await saveCache()

  const failed = []
  /** Toujours en échec après le second essai : nom → raison (écrite dans le rapport). */
  const failedReasons = new Map()
  for (const [pass, names] of [
    [1, todo],
    [2, failed],
  ]) {
    if (pass === 2) {
      if (failed.length === 0) break
      // Deezer ou setlist.fm a refusé quelques artistes (trop de requêtes) : on attend et on réessaie.
      console.log(`\nNouvel essai dans 30 s pour : ${failed.join(', ')}`)
      await sleep(30_000)
    }
    for (const name of [...names]) {
      if (pass === 2) failed.splice(failed.indexOf(name), 1)
      const entry = cache[name]
      try {
        // Demande : l'artiste Deezer est cherché une fois (même nom exact), puis on relit ses fans.
        let fans = entry.deezerId ? await deezerFans(entry.deezerId) : null
        if (fans === null) {
          const found = await resolveDeezer(
            entry.mbid,
            entry.mbName ?? name,
            / \[[0-9a-f]{8}\]$/.test(name),
            wikidataDeezer.get(entry.mbid),
          )
          Object.assign(entry, found)
          fans = found.fans ?? 0
        }
        Object.assign(entry, { fans, fansAt: new Date().toISOString() })
        // Offre : concerts recomptés seulement si la dernière mesure a plus d'une semaine.
        // Aucun fan : inutile de compter les concerts, l'artiste sera « commune ».
        if (fans > 0 && !(recent(entry.measuredAt) && entry.concerts)) {
          Object.assign(entry, { concerts: await concertsByYear(entry.mbid), measuredAt: new Date().toISOString() })
        }
        await saveCache()
        console.log(
          `  ${name} : ${entry.deezerId ? `${fans.toLocaleString('fr-FR')} fans` : 'introuvable sur Deezer'}` +
            (fans > 0 ? `, concerts ${entry.concerts.join(' / ')}` : ''),
        )
      } catch (err) {
        console.log(`  ! ${name} : ${err.message}`)
        if (pass === 1) failed.push(name)
        else failedReasons.set(name, err.message)
      }
    }
  }
  if (failed.length) console.log(`Pas mesurés cette fois (ancienne mesure gardée s'il y en a une) : ${failed.join(', ')}`)

  // 4 bis. Notoriété (nombre de Wikipédia) et décès, relus une fois par semaine
  const wikiTodo = measurable.filter((name) => !(cache[name].wikiAt && now - Date.parse(cache[name].wikiAt) < WIKI_MAX_AGE_MS))
  if (wikiTodo.length) {
    console.log(`\nWikidata : notoriété et décès de ${wikiTodo.length} artistes…`)
    try {
      const facts = await wikidataFacts([...new Set(wikiTodo.map((name) => cache[name].mbid))])
      const at = new Date().toISOString()
      for (const name of wikiTodo) Object.assign(cache[name], facts.get(cache[name].mbid), { wikiAt: at })
      await saveCache()
    } catch (err) {
      // Wikidata en panne : on garde les infos de la semaine dernière.
      console.log(`  ! ${err.message} (anciennes infos gardées)`)
    }
  }
  const names = (name) => [fold(name.replace(/ \[[0-9a-f]{8}\]$/, '')), cache[name].mbName && fold(cache[name].mbName)]
  const manualIcons = new Set(specials.icons.map((i) => fold(i.name)))
  const manualIconMbids = new Set(specials.icons.map((i) => i.mbid).filter(Boolean))
  const isIcon = (name) => {
    const entry = cache[name]
    if (!entry?.mbid || names(name).some((n) => n && specials.notIcons.has(n))) return false
    return (
      (entry.wikipedias ?? 0) >= ICON_MIN_WIKIPEDIAS ||
      manualIconMbids.has(entry.mbid) ||
      names(name).some((n) => n && manualIcons.has(n))
    )
  }
  const iconNames = measurable.filter(isIcon)
  const iconMbids = new Set(iconNames.map((name) => cache[name].mbid))
  // « pas décédé » : l'appli ne met pas de ruban, même si le téléphone lit une date sur Wikidata.
  const alive = [
    ...new Set([
      ...specials.aliveMbids,
      ...measurable.filter((name) => names(name).some((n) => n && specials.alive.has(n))).map((name) => cache[name].mbid),
    ]),
  ].sort()
  const deaths = Object.fromEntries(
    measurable
      .filter((name) => cache[name].death && !names(name).some((n) => n && specials.alive.has(n)))
      .map((name) => [cache[name].mbid, cache[name].death]),
  )

  // Score de chaque artiste mesuré (mesure du jour, ou d'il y a moins d'une semaine, ou la dernière connue)
  const rows = []
  /** Mesurés mais sans demande (introuvables sur Deezer, aucun fan) : « commune ». */
  const unscored = []
  for (const name of artists) {
    const entry = cache[name]
    if (!entry?.mbid || entry.fans === undefined) continue // jamais mesuré (panne) : pas de rareté cette fois
    if (entry.fans === 0) {
      unscored.push({
        name: collectedKeys.has(name) || entry.fromPlayers ? `${name} ★` : name,
        mbid: entry.mbid,
        reason: entry.deezerId ? 'aucun fan sur Deezer' : 'introuvable sur Deezer',
      })
      continue
    }
    if (!entry.concerts) continue
    const supply = weightedSupply(entry.concerts)
    rows.push({
      name: collectedKeys.has(name) || entry.fromPlayers ? `${name} ★` : name,
      mbid: entry.mbid,
      collected: collectedKeys.has(name) || !!entry.fromPlayers,
      fans: entry.fans,
      concerts: entry.concerts,
      supply,
      score: entry.fans / Math.sqrt(supply + 1),
    })
  }
  if (rows.length === 0) throw new Error('Aucun artiste calculé : rien à écrire.')

  // 5. Classement par centiles (meilleur score = plus rare), parmi les artistes collectionnés.
  // Chaque niveau a un score minimum (celui du dernier artiste collectionné qui y entre) ; les artistes
  // de la liste qui ne sont dans aucune collection prennent le niveau du seuil qu'ils atteignent.
  rows.sort((a, b) => b.score - a.score)
  // Les icônes sont hors classement : elles ne prennent pas les places des légendaires.
  const playerPool = rows.filter((r) => r.collected && !iconMbids.has(r.mbid))
  const pool = playerPool.length >= MIN_PLAYER_POOL ? playerPool : rows.filter((r) => !iconMbids.has(r.mbid))
  const minScore = {}
  pool.forEach((row, i) => {
    const share = (i + 1) / pool.length
    const tier = TIERS.find((t) => share <= t.upTo).rarity
    minScore[tier] = row.score // trié du meilleur au moins bon : le dernier vu est le seuil
  })
  // Rareté figée : celle déjà donnée à l'artiste (rarity.json d'avant) est gardée ; le classement du
  // jour ne sert qu'aux nouveaux. Une icône reste un statut : elle passe devant.
  let previous = {}
  try {
    previous = JSON.parse(await readText(OUTPUT_FILE))
  } catch {
    // Premier calcul.
  }
  const carryOver = (Number(previous.$formule) || 1) >= SAME_CALC_SINCE
  const isTier = (r) => TIERS.some((t) => t.rarity === r)
  // « commune » faute de mesure (introuvable sur Deezer, seulement sur Spotify, homonyme sans lien) :
  // pas figée, l'artiste reçoit sa vraie rareté dès qu'il peut être mesuré. Avant cette liste ($nonMesures),
  // on la déduit : les « commune » qui ne sont toujours pas mesurables.
  const unmeasurableNow = new Set([...unscored.map((u) => u.mbid), ...spotifyOnly])
  const prevUnmeasured = new Set(
    Array.isArray(previous.$nonMesures)
      ? previous.$nonMesures
      : Object.keys(previous).filter((id) => previous[id] === 'commune' && unmeasurableNow.has(id)),
  )
  // Mesurés sur le mauvais compte Deezer (voir fixDeezerAccounts) : reclassés une fois.
  const regraded = new Set(artists.filter((name) => cache[name]?.regrade).map((name) => cache[name].mbid))
  const frozenOf = (id) =>
    carryOver && isTier(previous[id]) && !prevUnmeasured.has(id) && !regraded.has(id) ? previous[id] : undefined
  let newlyRated = 0
  for (const row of rows) {
    const computed = TIERS.find((t) => t.rarity === 'commune' || (minScore[t.rarity] !== undefined && row.score >= minScore[t.rarity])).rarity
    row.frozen = frozenOf(row.mbid)
    if (!row.frozen && !iconMbids.has(row.mbid)) newlyRated++
    row.rarity = iconMbids.has(row.mbid) ? 'icone' : (row.frozen ?? computed)
  }
  // Déjà notés mais pas recalculés aujourd'hui (mesure en panne, plus suivis…) : ils gardent leur rareté,
  // sauf les artistes écartés (pas musiciens, trop anciens) et les anciennes icônes qui ne le sont plus.
  const kept = carryOver
    ? Object.fromEntries(
        Object.entries(previous).filter(([id, r]) => !id.startsWith('$') && isTier(r) && !removedIds.has(id)),
      )
    : {}
  const scoredIds = new Set(rows.map((r) => r.mbid))
  console.log(`Rareté figée : ${rows.length - newlyRated} artistes gardent la leur, ${newlyRated} nouveaux classés.`)
  console.log(
    `Classement sur ${pool === playerPool ? `les ${pool.length} artistes collectionnés` : `les ${pool.length} artistes (pas encore assez de collections)`}.`,
  )

  // 6. Fichiers de sortie
  // Un artiste reclassé : la version monte, et chaque téléphone reprend une fois la rareté du fichier
  // pour ses cartes (src/lib/db.ts, freezeRarities).
  const changed = rows.filter((r) => regraded.has(r.mbid) && isTier(previous[r.mbid]) && previous[r.mbid] !== r.rarity)
  const version = Math.max(FORMULA, Number(previous.$formule) || 0) + (changed.length ? 1 : 0)
  if (changed.length) console.log(`Reclassés (mauvais compte Deezer) : ${changed.map((r) => `${r.name} ${previous[r.mbid]} → ${r.rarity}`).join(', ')}`)
  const rarity = sortKeys({
    ...kept,
    ...Object.fromEntries(unscored.map((u) => [u.mbid, frozenOf(u.mbid) ?? 'commune'])),
    ...Object.fromEntries([...spotifyOnly].map((id) => [id, frozenOf(id) ?? 'commune'])),
    ...Object.fromEntries(rows.map((r) => [r.mbid, r.rarity])),
    // Icône même sans mesure possible (pas sur Deezer…) : c'est la notoriété qui compte.
    ...Object.fromEntries([...iconMbids].map((mbid) => [mbid, 'icone'])),
    $formule: version,
    // « commune » par défaut (pas mesurables) : pas figées, voir frozenOf.
    $nonMesures: [
      ...new Set([
        ...[...unmeasurableNow].filter((id) => !frozenOf(id) && !iconMbids.has(id)),
        ...Object.keys(kept).filter((id) => (prevUnmeasured.has(id) || regraded.has(id)) && !scoredIds.has(id)),
      ]),
    ].sort(),
    $deces: sortKeys(deaths),
    $vivants: alive,
  })
  if (!dryRun) {
    await writeFile(OUTPUT_FILE, JSON.stringify(rarity, null, 2) + '\n')
    // Reclassés : leur nouvelle rareté est figée comme les autres.
    for (const name of artists) if (cache[name]?.regrade && scoredIds.has(cache[name].mbid)) delete cache[name].regrade
    await saveCache()
  }
  const special = {
    icons: iconNames.map((name) => `${name} (${cache[name].wikipedias ?? 0} Wikipédia)`),
    deaths: measurable
      .filter((name) => deaths[cache[name].mbid])
      .map((name) => `${name} : ${deaths[cache[name].mbid]}`),
    failures: [...failedReasons].map(([name, reason]) => `${name} : ${reason}`),
  }
  await writeFile(REPORT_FILE, report(rows, unscored, spotifyOnly.size, special))
  console.log(`Icônes : ${special.icons.join(', ') || 'aucune'}`)
  console.log(`En mémoire : ${special.deaths.join(', ') || 'personne'}`)

  const counts = [{ rarity: 'icone' }, ...TIERS].map((t) => `${rows.filter((r) => r.rarity === t.rarity).length} ${t.rarity}`).join(', ')
  console.log(
    `\n${dryRun ? `Essai (${OUTPUT_FILE} inchangé)` : OUTPUT_FILE} : ${Object.keys(rarity).length - 1} artistes ` +
      `(classés : ${counts} ; « commune » sans mesure possible : ${unscored.length + spotifyOnly.size}).`,
  )
  console.log(`Rapport : ${REPORT_FILE}`)
}

function sortKeys(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))
}

function report(rows, unscored, spotifyOnlyCount, special) {
  const date = new Date().toISOString().slice(0, 10)
  const fmt = (n) => Math.round(n).toLocaleString('fr-FR')
  const lines = [
    `# Rareté RapDex — ${date}`,
    '',
    'Score = fans Deezer ÷ √(offre + 1).',
    `Offre = concerts des 12 derniers mois × ${YEAR_WEIGHTS[0]} + de l'année d'avant × ${YEAR_WEIGHTS[1]} + de celle d'encore avant × ${YEAR_WEIGHTS[2]}.`,
    'Du plus rare au plus commun. ★ : artiste collectionné par au moins un joueur (la base du classement).',
    '',
    '| # | Artiste | Fans Deezer | Concerts (0-12 / 12-24 / 24-36 mois) | Offre | Score | Rareté |',
    '| --- | --- | ---: | :---: | ---: | ---: | --- |',
    ...rows.map(
      (r, i) =>
        `| ${i + 1} | ${r.name} | ${fmt(r.fans)} | ${r.concerts.join(' / ')} | ${r.supply} | ${fmt(r.score)} | ${r.rarity} |`,
    ),
    '',
    `## « Commune » sans mesure possible (${unscored.length + spotifyOnlyCount})`,
    '',
    ...unscored.map((u) => `- ${u.name} : ${u.reason}`),
    ...(spotifyOnlyCount ? [`- ${spotifyOnlyCount} artiste(s) connu(s) seulement de Spotify`] : []),
    '',
    `## Icônes (${special.icons.length}) : ${ICON_MIN_WIKIPEDIAS} Wikipédia ou plus, ou ajoutées dans ${SPECIAL_FILE}`,
    '',
    ...special.icons.map((line) => `- ${line}`),
    '',
    `## En mémoire (${special.deaths.length}) : date de décès sur Wikidata`,
    '',
    ...special.deaths.map((line) => `- ${line}`),
    '',
    // Raison de chaque échec : les journaux de GitHub Actions ne sont lisibles que connecté.
    ...(special.failures.length
      ? [`## Pas mesurés cette fois (${special.failures.length})`, '', ...special.failures.map((line) => `- ${line}`), '']
      : []),
  ]
  return lines.join('\n')
}

main().catch((err) => {
  console.error(`\nErreur : ${err.message}`)
  process.exit(1)
})
