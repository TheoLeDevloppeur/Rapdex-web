import Dexie, { type Table } from 'dexie'
import { checkArtists, knownVerdict } from './eligibility'
import { findOnSpotify } from './spotify'
import type { Genre } from './genre'
import { guessGenre } from './musicbrainz'
import { findArtistInfo, findDeath, type WikiPhoto } from './photo'
import { isUnmeasured, knownRarity, rarityFormula, type Rarity } from './rarity'
import { askBySpotifyIds, ownerOf } from './wikidataFame'

const isMbid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)

/**
 * Une carte telle qu'elle est enregistrée sur le téléphone (IndexedDB).
 *
 * La rareté est figée quand on obtient la carte, comme une vraie carte à collectionner : le calcul
 * de la semaine suivante ne la change plus. Si l'artiste n'a pas encore de rareté calculée au moment
 * de l'ajout, la carte suit le fichier de rareté jusqu'à ce qu'il en ait une, puis la fige
 * (voir freezeRarities).
 *
 * Le téléphone reste la référence, avec ou sans compte. Connecté (compte Discord), les cartes
 * modifiées (dirty = 1) partent sur le serveur et celles des autres téléphones arrivent (voir sync.ts).
 */
export type StoredCard = {
  /** Identifiant unique de l'artiste (MBID MusicBrainz à partir de l'étape 4). */
  id: string
  name: string
  genre: Genre
  /** Premier concert : date et heure ISO (« 2026-12-20T21:30:00.000Z »). */
  unlockedAt: string
  /** Nombre de concerts de cet artiste. */
  timesSeen: number
  /** Dernier concert : date et heure ISO. */
  lastSeenAt: string
  /** Le concert d'avant le dernier, pour retrouver sa date si on retire le dernier. Reste sur ce téléphone. */
  previousSeenAt?: string
  /** Souvenir du concert (optionnel). */
  note?: string
  /** Rareté figée à l'obtention. Absente tant que l'artiste n'a pas de rareté calculée. */
  rarity?: Rarity
  /** Quand la rareté a été figée : date et heure ISO. */
  rarityFrozenAt?: string
  /** Photo Wikimedia (voir lib/photo.ts). null : cherchée, l'artiste n'en a pas. Absente : pas encore cherchée. */
  photo?: WikiPhoto | null
  /** Dernière recherche de photo : date et heure ISO (on réessaie tous les 30 jours si l'artiste n'en avait pas). */
  photoCheckedAt?: string
  /** Ta photo du concert, en JPEG réduit (data URL). Passe avant toutes les autres photos. Reste sur ce téléphone. */
  ownPhoto?: string
  /** Identifiant Spotify de l'artiste (carte ajoutée depuis la recherche) : sa photo Spotify, sans erreur d'homonyme. */
  spotifyId?: string
  /**
   * Date de décès de l'artiste lue sur Wikidata (« 2026-10-04 ») : ruban « En mémoire » sur la carte.
   * null : vérifié, vivant. Absente : pas encore vérifié. Reste sur ce téléphone (voir checkDeaths).
   */
  death?: string | null
  /** Dernière vérification du décès : date et heure ISO. */
  deathCheckedAt?: string
  /** Dernière modification de la carte : date et heure ISO (départage deux téléphones). */
  updatedAt: string
  /** Carte retirée : date et heure ISO. On garde la trace pour que le retrait arrive sur les autres téléphones. */
  deletedAt?: string
  /** 1 : modifiée depuis le dernier envoi au serveur (nombre et pas booléen : IndexedDB n'indexe pas les booléens). */
  dirty: 0 | 1
}

/** Ce qu'il faut pour ajouter une carte : l'artiste vu en concert (et sa photo si on l'a déjà trouvée). */
export type NewCard = Pick<StoredCard, 'id' | 'name' | 'genre' | 'photo' | 'spotifyId' | 'death'>

export const db = new Dexie('rapdex') as Dexie & { cards: Table<StoredCard, string> }

// Version 1 du schéma : clé primaire id, index sur les dates pour trier.
// Pour changer le schéma, ajouter une version en dessous, ne jamais modifier les précédentes.
db.version(1).stores({
  cards: 'id, unlockedAt, lastSeenAt',
})

// Version 2 (comptes) : date de modification, retrait gardé en trace, carte à envoyer au serveur.
db.version(2)
  .stores({
    cards: 'id, unlockedAt, lastSeenAt, dirty',
  })
  .upgrade((tx) =>
    tx
      .table('cards')
      .toCollection()
      .modify((card: StoredCard) => {
        card.updatedAt = card.lastSeenAt
        card.dirty = 1
      }),
  )

// Version 3 (décès envoyés au serveur) : les décès déjà trouvés par ce téléphone partent au serveur,
// pour que tes amis voient ces cartes en « Éternel ».
db.version(3)
  .stores({
    cards: 'id, unlockedAt, lastSeenAt, dirty',
  })
  .upgrade((tx) =>
    tx
      .table('cards')
      .toCollection()
      .modify((card: StoredCard) => {
        if (typeof card.death === 'string') {
          card.updatedAt = new Date().toISOString()
          card.dirty = 1
        }
      }),
  )

// Version 4 (identifiants Spotify envoyés au serveur) : ceux trouvés par ce téléphone restaient sur
// lui ; ils partent au serveur, pour que tes amis voient la photo Spotify de ces cartes.
db.version(4)
  .stores({
    cards: 'id, unlockedAt, lastSeenAt, dirty',
  })
  .upgrade((tx) =>
    tx
      .table('cards')
      .toCollection()
      .modify((card: StoredCard) => {
        if (card.spotifyId) {
          card.updatedAt = new Date().toISOString()
          card.dirty = 1
        }
      }),
  )

// ---------- Prévenir la synchro qu'une carte a changé ----------

const changeListeners = new Set<() => void>()

/** Appelé après chaque modification faite sur ce téléphone (sync.ts s'y abonne). */
export function onLocalChange(listener: () => void) {
  changeListeners.add(listener)
  return () => changeListeners.delete(listener)
}

const changed = () => changeListeners.forEach((l) => l())

/** Ce qu'on ajoute à toute modification faite sur ce téléphone : à envoyer au serveur. */
const touched = (at = new Date().toISOString()) => ({ updatedAt: at, dirty: 1 as const })

const isLive = (card: StoredCard | undefined): card is StoredCard => !!card && !card.deletedAt

// ---------- Ajouter, annuler, retirer ----------

/**
 * Ajoute la carte d'un artiste vu en concert.
 * Un artiste = une carte : s'il est déjà dans la collection, on compte un concert de plus.
 * Renvoie « new » pour une nouvelle carte, « again » pour un artiste déjà vu.
 */
export async function addCard(artist: NewCard, now = new Date()): Promise<'new' | 'again'> {
  const [added] = await addCards([artist], now)
  return added.result
}

/** Un ajout qui vient d'être fait : la carte telle qu'elle était avant (rien si elle n'existait pas). */
export type Added = { id: string; result: 'new' | 'again'; previous: StoredCard | undefined }

/** Ajoute plusieurs artistes d'un coup (mode festival) : tous ou, si le téléphone refuse, aucun. */
export async function addCards(artists: NewCard[], now = new Date()): Promise<Added[]> {
  const added = await db.transaction('rw', db.cards, async () => {
    const list: Added[] = []
    for (const [i, artist] of artists.entries()) {
      // Une milliseconde d'écart : les cartes gardent l'ordre de la sélection (numéros #0012, #0013…).
      const at = new Date(now.getTime() + i).toISOString()
      const previous = await db.cards.get(artist.id)
      list.push({ id: artist.id, result: await putArtist(artist, previous, at), previous })
    }
    return list
  })
  changed()
  return added
}

async function putArtist(artist: NewCard, existing: StoredCard | undefined, at: string): Promise<'new' | 'again'> {
  if (isLive(existing)) {
    await db.cards.update(artist.id, {
      timesSeen: existing.timesSeen + 1,
      lastSeenAt: at,
      previousSeenAt: existing.lastSeenAt,
      // Ancienne carte sans identifiant Spotify : on le garde s'il vient d'être trouvé.
      ...(!existing.spotifyId && artist.spotifyId ? { spotifyId: artist.spotifyId } : {}),
      ...touched(at),
    })
    return 'again'
  }
  // Nouvelle carte (ou carte retirée autrefois, qui repart de zéro) : on fige sa rareté du moment.
  const rarity = knownRarity(artist.id)
  const { photo, spotifyId, death, ...rest } = artist
  await db.cards.put({
    ...rest,
    unlockedAt: at,
    timesSeen: 1,
    lastSeenAt: at,
    ...(rarity ? { rarity, rarityFrozenAt: at } : {}),
    // Photo pas trouvée à temps (undefined) : fillMissingPhotos la cherchera plus tard.
    ...(photo !== undefined ? { photo, photoCheckedAt: at } : {}),
    ...(spotifyId ? { spotifyId } : {}),
    // Décès pas vérifié à temps (undefined) : checkDeaths le vérifiera plus tard.
    ...(death !== undefined ? { death, deathCheckedAt: at } : {}),
    ...touched(at),
  })
  return 'new'
}

/** La carte telle qu'elle est enregistrée (avant un ajout, pour pouvoir l'annuler). Peut être une carte retirée. */
export const getStoredCard = (id: string) => db.cards.get(id)

/**
 * Annule un ajout fait par erreur : la carte disparaît (nouvelle carte)
 * ou retrouve son état d'avant (concert en trop sur un artiste déjà vu).
 */
export const undoAdd = (id: string, previous: StoredCard | undefined) => undoAdds([{ id, previous }])

/** Annule tout un ajout du mode festival. */
export async function undoAdds(added: Pick<Added, 'id' | 'previous'>[]) {
  await db.transaction('rw', db.cards, async () => {
    for (const { id, previous } of added) {
      if (previous) await db.cards.put({ ...previous, ...touched() })
      else await db.cards.update(id, { deletedAt: new Date().toISOString(), ...touched() })
    }
  })
  changed()
}

/**
 * Retire le dernier concert d'un artiste vu plusieurs fois ; la carte reste (pour la retirer : removeCard).
 * Renvoie la carte telle qu'elle était, pour pouvoir annuler, ou undefined s'il n'y a qu'un concert.
 */
export async function removeConcert(id: string): Promise<StoredCard | undefined> {
  const previous = await db.transaction('rw', db.cards, async () => {
    const card = await db.cards.get(id)
    if (!isLive(card) || card.timesSeen < 2) return undefined
    const timesSeen = card.timesSeen - 1
    await db.cards.update(id, {
      timesSeen,
      // Il ne reste que le premier concert : sa date est celle de la carte. Date inconnue : on garde la dernière.
      lastSeenAt: timesSeen === 1 ? card.unlockedAt : (card.previousSeenAt ?? card.lastSeenAt),
      previousSeenAt: undefined,
      ...touched(),
    })
    return card
  })
  if (previous) changed()
  return previous
}

/** Retire une carte de la collection (gardée en trace pour les autres téléphones). */
export async function removeCard(id: string): Promise<void> {
  const at = new Date().toISOString()
  await db.cards.update(id, { deletedAt: at, ...touched(at) })
  changed()
}

/** Ta photo du concert (data URL), ou undefined pour la retirer. Elle reste sur ce téléphone : pas d'envoi. */
export function setOwnPhoto(id: string, ownPhoto: string | undefined) {
  return db.cards.update(id, { ownPhoto })
}

/**
 * Ancienne carte sans identifiant Spotify dont on vient de trouver l'artiste par son nom :
 * on garde l'identifiant, pour ne plus refaire de recherche Spotify (Spotify limite les appels).
 * Envoyé au serveur : tes amis voient ainsi la photo Spotify de la carte (ils ne cherchent pas
 * Spotify par le nom, pour économiser les appels).
 */
export async function linkSpotifyId(name: string, spotifyId: string) {
  const same = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
  const count = await db.cards
    .filter((c) => !c.spotifyId && same(c.name) === same(name))
    .modify({ spotifyId, ...touched() })
  if (count > 0) changed()
}

// ---------- Tâches de fond ----------

/**
 * Fige la rareté des cartes qui n'en ont pas encore, dès que l'artiste apparaît dans le fichier
 * de rareté (cartes obtenues avant le premier calcul, ou artiste ajouté à la liste plus tard).
 * Appelé au démarrage, après le chargement du fichier de rareté.
 */
export async function freezeRarities(now = new Date()) {
  const at = now.toISOString()
  // Nouveau calcul de rareté (2 : fans Deezer ; 3 : rareté figée par artiste) : une seule fois sur ce
  // téléphone, les cartes déjà figées reprennent la rareté du fichier, celle de leur artiste, la même pour
  // tout le monde. Les autres téléphones la reçoivent par la synchro (la carte est marquée modifiée).
  const formula = rarityFormula()
  const recompute = formula > appliedFormula()
  let any = false
  await db.transaction('rw', db.cards, async () => {
    const cards = await db.cards.toArray()
    for (const card of cards) {
      if (card.deletedAt) continue
      // Figée « commune » alors que l'artiste ne l'est que faute de mesure : la carte suit de nouveau le
      // fichier, et prendra sa vraie rareté dès que l'artiste sera mesuré.
      if (card.rarity === 'commune' && isUnmeasured(card.id)) {
        await db.cards.update(card.id, { rarity: undefined, rarityFrozenAt: undefined, ...touched(at) })
        any = true
        continue
      }
      if (recompute && card.rarity) {
        const rarity = knownRarity(card.id)
        // Artiste pas (encore) dans le nouveau fichier : la carte suit le fichier jusqu'à ce qu'il y soit.
        await db.cards.update(card.id, { rarity, rarityFrozenAt: rarity ? at : undefined, ...touched(at) })
        any = true
        continue
      }
      // Icône : ce n'est pas une cote qui bouge mais un statut. Une carte déjà figée (Michael Jackson
      // en légendaire) devient icône quand l'artiste le devient.
      const becameIcon = card.rarity && card.rarity !== 'icone' && knownRarity(card.id) === 'icone'
      const rarity = card.rarity && !becameIcon ? undefined : knownRarity(card.id)
      if (rarity) {
        await db.cards.update(card.id, { rarity, rarityFrozenAt: at, ...touched(at) })
        any = true
      }
    }
  })
  if (recompute) setAppliedFormula(formula)
  if (any) changed()
}

/** Dernière version du calcul de rareté appliquée aux cartes de ce téléphone. */
const FORMULA_KEY = 'rapdex-rarity-formula'
function appliedFormula() {
  try {
    return Number(localStorage.getItem(FORMULA_KEY)) || 1
  } catch {
    return 1
  }
}
function setAppliedFormula(version: number) {
  try {
    localStorage.setItem(FORMULA_KEY, String(version))
  } catch {
    // Stockage indisponible (navigation privée) : on refigera au prochain lancement, sans dégât.
  }
}

const MONTH = 30 * 24 * 3600 * 1000
let filling = false

/**
 * Cherche la photo Wikimedia des cartes qui n'en ont pas encore : cartes d'avant les photos,
 * ajoutées sans réseau, ou artiste sans photo il y a plus de 30 jours (Wikidata s'enrichit).
 * Une carte à la fois, en arrière-plan ; s'arrête à la première erreur (pas de réseau).
 */
export async function fillMissingPhotos(now = new Date()) {
  if (filling || !navigator.onLine) return
  filling = true
  try {
    const cards = await db.cards.toArray()
    const todo = cards.filter(
      (c) =>
        !c.deletedAt &&
        (c.photo === undefined ||
          (c.photo === null && (!c.photoCheckedAt || now.getTime() - Date.parse(c.photoCheckedAt) > MONTH))),
    )
    for (const card of todo) {
      // Même lecture de la fiche Wikidata : on vérifie le décès au passage.
      const { photo, death } = await findArtistInfo(card.id)
      const at = new Date().toISOString()
      // Une photo trouvée part aussi sur le serveur ; « toujours pas de photo » et le décès restent ici.
      await db.cards.update(card.id, {
        photo,
        photoCheckedAt: at,
        death,
        deathCheckedAt: at,
        ...(photo ? touched(at) : {}),
      })
      if (photo) changed()
    }
  } catch {
    // Pas de réseau ou Wikimedia indisponible : on réessaiera au prochain lancement.
  } finally {
    filling = false
  }
}

/** Un artiste vivant est revérifié une fois par semaine (un décès doit vite apparaître sur sa carte). */
const DEATH_RECHECK_MS = 7 * 24 * 3600 * 1000
let checkingDeaths = false

/**
 * Vérifie sur Wikidata si les artistes de la collection sont décédés : cartes jamais vérifiées, et
 * artistes vivants vérifiés il y a plus d'une semaine. Le ruban apparaît ainsi pour tous les artistes,
 * même ceux que le calcul de rareté ne suit pas (rarity.json a aussi les décès des artistes suivis).
 * Une carte à la fois, en arrière-plan ; s'arrête à la première erreur (pas de réseau). Reste sur ce
 * téléphone : rien n'est envoyé au serveur.
 */
export async function checkDeaths(now = new Date()) {
  if (checkingDeaths || !navigator.onLine) return
  checkingDeaths = true
  try {
    const cards = await db.cards.toArray()
    const todo = cards.filter(
      (c) =>
        !c.deletedAt &&
        !c.id.startsWith('spotify:') &&
        typeof c.death !== 'string' &&
        (!c.deathCheckedAt || now.getTime() - Date.parse(c.deathCheckedAt) > DEATH_RECHECK_MS),
    )
    for (const card of todo) {
      const death = await findDeath(card.id)
      const at = new Date().toISOString()
      // Décès trouvé : envoyé au serveur, pour que la carte soit « Éternel » chez tes amis aussi.
      await db.cards.update(card.id, { death, deathCheckedAt: at, ...(typeof death === 'string' ? touched(at) : {}) })
      if (typeof death === 'string') changed()
    }
  } catch {
    // Pas de réseau ou Wikidata indisponible : on réessaiera au prochain lancement.
  } finally {
    checkingDeaths = false
  }
}

let sorting = false

/**
 * Retire les cartes qui n'ont rien à faire dans un RapDex (ajoutées avant la règle) : pas un artiste
 * de musique, plus sur scène depuis avant 2000, ou absent de Spotify (voir eligibility.ts). Le retrait
 * part au serveur comme un retrait à la main. Wikidata ou MusicBrainz injoignable : rien n'est retiré.
 * Avant de retirer une carte « pas sur Spotify », dernière chance : on cherche son nom exact sur
 * Spotify (un appel par carte, une seule fois : trouvé, la carte garde l'identifiant Spotify).
 * Renvoie les noms des cartes retirées, et s'il reste des cartes pas encore vérifiées (à refaire).
 */
export async function removeIneligibleCards(): Promise<{ removed: string[]; pending: boolean }> {
  if (sorting || !navigator.onLine) return { removed: [], pending: false }
  sorting = true
  try {
    const cards = (await db.cards.toArray()).filter(isLive)
    const onSpotify = new Set(cards.filter((c) => c.spotifyId).map((c) => c.id))
    const verdicts = await checkArtists(
      cards.map((c) => ({ id: c.id, name: c.name })),
      { onSpotify },
    )
    let pending = cards.some((c) => knownVerdict(c.id, onSpotify.has(c.id)) === undefined)
    const wrong: StoredCard[] = []
    for (const card of cards) {
      const verdict = verdicts.get(card.id) ?? 'ok'
      if (verdict === 'ok' || verdict === 'unchecked') continue
      if (verdict === 'not-spotify') {
        try {
          const found = await findOnSpotify(card.name)
          if (found) {
            await db.cards.update(card.id, { spotifyId: found.id, ...touched() })
            changed()
            continue
          }
        } catch {
          // Spotify ne répond pas : on garde la carte, on réessaiera.
          pending = true
          continue
        }
      }
      wrong.push(card)
    }
    if (wrong.length > 0) {
      const at = new Date().toISOString()
      await db.cards.bulkUpdate(wrong.map((c) => ({ key: c.id, changes: { deletedAt: at, ...touched(at) } })))
      changed()
    }
    return { removed: wrong.map((c) => c.name), pending }
  } catch {
    return { removed: [], pending: true }
  } finally {
    sorting = false
  }
}

// ---------- Compte Spotify d'un homonyme ----------

/** Réponses de Wikidata (compte Spotify → son artiste), gardées 30 jours : une question par compte. */
const OWNERS_KEY = 'rapdex-spotify-proprietaires'
const OWNERS_MAX_AGE_MS = 30 * 24 * 3600 * 1000
const OWNERS_CHUNK = 50
let fixingOwners = false

/**
 * Cartes qui portent le compte Spotify d'un autre artiste du même nom : la recherche donnait le compte
 * Spotify (et la photo) au premier résultat de ce nom (le groupe italien « Future » avait celui du
 * rappeur Future). Wikidata dit à quel artiste (MBID) appartient chaque compte Spotify : la carte
 * passe à cet artiste, c'est lui que sa photo montrait. Si tu as déjà sa carte, les deux sont
 * fusionnées (concerts additionnés, premier concert le plus ancien) ; sinon la carte change d'artiste.
 * Renvoie les noms des cartes corrigées.
 */
export async function fixSpotifyOwners(): Promise<string[]> {
  if (fixingOwners || !navigator.onLine) return []
  fixingOwners = true
  try {
    let owners: Record<string, { o: string | null; t: number }> = {}
    try {
      owners = JSON.parse(localStorage.getItem(OWNERS_KEY) ?? '{}')
    } catch {
      owners = {}
    }
    const now = Date.now()
    // Cartes MusicBrainz avec un compte Spotify, et cartes « spotify:… » (un artiste que la recherche
    // ne connaissait que par Spotify, alors qu'il a une fiche MusicBrainz : Diam's en double).
    const sidOf = (c: StoredCard) => c.spotifyId ?? (c.id.startsWith('spotify:') ? c.id.slice('spotify:'.length) : undefined)
    const cards = (await db.cards.toArray()).filter((c) => isLive(c) && sidOf(c) && (isMbid(c.id) || c.id.startsWith('spotify:')))
    const toAsk = [...new Set(cards.map((c) => sidOf(c)!))].filter((sid) => !(now - (owners[sid]?.t ?? 0) < OWNERS_MAX_AGE_MS))
    const infos = new Map<string, { name?: string; description?: string }>()
    for (let i = 0; i < toAsk.length; i += OWNERS_CHUNK) {
      const chunk = toAsk.slice(i, i + OWNERS_CHUNK)
      const found = await askBySpotifyIds(chunk)
      if (!found) break // Wikidata muet : on réessaiera au prochain lancement.
      for (const sid of chunk) {
        owners[sid] = { o: ownerOf(found.get(sid)) ?? null, t: now }
        infos.set(sid, { name: found.get(sid)?.name, description: found.get(sid)?.description })
      }
    }
    try {
      localStorage.setItem(OWNERS_KEY, JSON.stringify(owners))
    } catch {
      // Stockage plein : on redemandera.
    }

    const fixed: string[] = []
    for (const card of cards) {
      const sid = sidOf(card)!
      const owner = owners[sid]?.o
      if (!owner || owner === card.id) continue
      // Nom et description du bon artiste ; demandés à Wikidata cette fois-ci seulement (sinon : ceux de la carte).
      const { name: rightName, description } = infos.get(sid) ?? {}
      await db.transaction('rw', db.cards, async () => {
        const at = new Date().toISOString()
        const target = await db.cards.get(owner)
        if (isLive(target)) {
          await db.cards.update(owner, {
            timesSeen: target.timesSeen + card.timesSeen,
            unlockedAt: card.unlockedAt < target.unlockedAt ? card.unlockedAt : target.unlockedAt,
            lastSeenAt: card.lastSeenAt > target.lastSeenAt ? card.lastSeenAt : target.lastSeenAt,
            note: target.note ?? card.note,
            ownPhoto: target.ownPhoto ?? card.ownPhoto,
            spotifyId: target.spotifyId ?? sid,
            ...touched(at),
          })
        } else {
          // La carte change d'artiste : sa rareté, sa photo Wikimedia et son décès sont ceux du bon.
          const rarity = knownRarity(owner)
          const { rarity: _r, rarityFrozenAt: _f, photo: _p, photoCheckedAt: _pc, death: _d, deathCheckedAt: _dc, deletedAt: _x, ...rest } = card
          await db.cards.put({
            ...rest,
            id: owner,
            name: rightName ?? card.name,
            spotifyId: sid,
            genre: description ? guessGenre({ name: card.name, disambiguation: description }) : card.genre,
            ...(rarity ? { rarity, rarityFrozenAt: at } : {}),
            ...touched(at),
          })
        }
        await db.cards.update(card.id, { deletedAt: at, ...touched(at) })
      })
      fixed.push(card.name)
    }
    if (fixed.length > 0) changed()
    return fixed
  } catch {
    return []
  } finally {
    fixingOwners = false
  }
}

// ---------- Lecture ----------

/** Toutes les cartes de la collection, dans l'ordre où elles ont été débloquées (la première d'abord). */
export async function getCards(): Promise<StoredCard[]> {
  return (await db.cards.orderBy('unlockedAt').toArray()).filter(isLive)
}

export async function getCard(id: string): Promise<StoredCard | undefined> {
  const card = await db.cards.get(id)
  return isLive(card) ? card : undefined
}
