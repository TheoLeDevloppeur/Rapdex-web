import Dexie, { type Table } from 'dexie'
import type { Artist } from './artist'
import { concertsFromCount, dayOf, newConcert, type Concert } from './concerts'
import type { Genre } from './genre'
import type { WikiPhoto } from './photo'
import { displayRarity, type Rarity } from './rarity'
import type { SpotifyImage } from './spotify'

/**
 * Ce que le téléphone garde (IndexedDB) : tes cartes, et une copie des artistes de la base.
 *
 * - `cards` : seulement ce qui est à toi (le carnet de concerts, ta photo). Le téléphone est la
 *   référence, avec ou sans compte ; connecté, les cartes modifiées (dirty = 1) partent sur le serveur et
 *   celles des autres téléphones arrivent (sync.ts).
 * - `artists` : nom, genre, rareté, photos… La base est la référence (artists.ts) ; la copie sert à
 *   s'afficher tout de suite, et hors ligne.
 */
export type StoredCard = {
  /** Identifiant de l'artiste. */
  id: string
  /** Carte obtenue le : date et heure ISO (« 2026-12-20T21:30:00.000Z »). Donne son numéro. */
  unlockedAt: string
  /** Dernier concert ajouté le (pas le jour du concert) : date et heure ISO. */
  lastSeenAt: string
  /** Le carnet, dans l'ordre d'ajout. Jamais vide. */
  concerts: Concert[]
  /** Ta photo du concert, en JPEG réduit (data URL). Passe avant toutes les autres photos. Reste sur ce téléphone. */
  ownPhoto?: string
  /** Dernière modification de la carte : date et heure ISO (départage deux téléphones). */
  updatedAt: string
  /** Carte retirée : date et heure ISO. On garde la trace pour que le retrait arrive sur les autres téléphones. */
  deletedAt?: string
  /** 1 : modifiée depuis le dernier envoi au serveur (nombre et pas booléen : IndexedDB n'indexe pas les booléens). */
  dirty: 0 | 1
}

export type StoredArtist = {
  id: string
  name: string
  genre: Genre
  /** Absente : pas encore calculée. */
  rarity?: Rarity | null
  death?: string | null
  spotifyId?: string
  images: SpotifyImage[]
  photo?: WikiPhoto | null
  /** Dans l'Index. Faux : pas encore vérifié par le script de nuit (tu viens de l'ajouter), ou refusé. */
  listed: boolean
}

/** Ce qu'il faut pour ajouter une carte : l'artiste vu en concert. */
export type NewCard = Pick<StoredArtist, 'id' | 'name' | 'genre' | 'spotifyId'> & { images?: SpotifyImage[] }

/**
 * Un compte connecté sur ce téléphone. Les cartes de `cards` sont celles du compte courant ; celles d'un autre
 * compte sont mises de côté ici, avec leurs photos, et reviennent quand on s'y reconnecte (sync.ts).
 */
export type StoredAccount = { id: string; current: boolean; cards: StoredCard[] }

export const db = new Dexie('rapdex') as Dexie & {
  cards: Table<StoredCard, string>
  artists: Table<StoredArtist, string>
  accounts: Table<StoredAccount, string>
}

// Pour changer le schéma, ajouter une version en dessous, ne jamais modifier les précédentes.
db.version(1).stores({ cards: 'id, unlockedAt, lastSeenAt' })

// Version 2 (comptes) : date de modification, retrait gardé en trace, carte à envoyer au serveur.
db.version(2)
  .stores({ cards: 'id, unlockedAt, lastSeenAt, dirty' })
  .upgrade((tx) =>
    tx
      .table('cards')
      .toCollection()
      .modify((card: StoredCard) => {
        card.updatedAt = card.lastSeenAt
        card.dirty = 1
      }),
  )

// Versions 3 et 4 : elles renvoyaient au serveur les décès et comptes Spotify trouvés par le téléphone (c'est
// le script de nuit qui s'en charge maintenant).
db.version(4).stores({ cards: 'id, unlockedAt, lastSeenAt, dirty' })

/** Une carte d'avant la version 6 : seulement un nombre de concerts, pas de carnet. */
type CountedCard = Omit<StoredCard, 'concerts'> & { timesSeen: number; previousSeenAt?: string; note?: string }

/** Une carte d'avant la version 5 : elle recopiait les infos de son artiste. */
type OldCard = CountedCard & Partial<Omit<StoredArtist, 'images' | 'listed'>>

// Version 5 (une seule liste d'artistes) : nom, genre, rareté, photo… passent des cartes aux artistes.
db.version(5)
  .stores({ cards: 'id, unlockedAt, lastSeenAt, dirty', artists: 'id' })
  .upgrade(async (tx) => {
    const old: OldCard[] = await tx.table('cards').toArray()
    await tx.table<StoredArtist>('artists').bulkPut(
      old
        .filter((card) => card.name && card.genre)
        .map(({ id, name, genre, rarity, death, spotifyId, photo }) => ({
          id,
          name: name!,
          genre: genre!,
          rarity,
          death,
          spotifyId,
          photo,
          images: [],
          listed: false,
        })),
    )
    await tx.table<CountedCard>('cards').bulkPut(
      old.map((c) => ({
        id: c.id,
        unlockedAt: c.unlockedAt,
        timesSeen: c.timesSeen,
        lastSeenAt: c.lastSeenAt,
        previousSeenAt: c.previousSeenAt,
        note: c.note,
        ownPhoto: c.ownPhoto,
        updatedAt: c.updatedAt,
        deletedAt: c.deletedAt,
        dirty: c.dirty,
      })),
    )
  })

// Version 6 (carnet) : chaque concert a sa date, son lieu et son souvenir. Le nombre de concerts devient la
// longueur de la liste.
db.version(6)
  .stores({ cards: 'id, unlockedAt, lastSeenAt, dirty', artists: 'id' })
  .upgrade(async (tx) => {
    const old: CountedCard[] = await tx.table('cards').toArray()
    await tx.table<StoredCard>('cards').bulkPut(
      old.map(({ timesSeen, previousSeenAt, note, ...card }) => {
        const concerts = concertsFromCount(timesSeen, card.unlockedAt, card.lastSeenAt, previousSeenAt)
        if (note) concerts[concerts.length - 1].note = note
        // L'avant-dernier jour n'est connu que de ce téléphone : à envoyer (la base a déjà le reste).
        const extra = (timesSeen > 2 && previousSeenAt) || note
        return { ...card, concerts, ...(extra && touched()) }
      }),
    )
  })

/** Ce qui reste d'une carte retirée : ni les souvenirs, ni la photo (un concert vide : la liste n'est jamais vide). */
const emptied = () => ({ concerts: [{ id: '1' }], ownPhoto: undefined })

// Version 7 : les cartes de chaque compte à part, et les cartes déjà retirées vidées de leur contenu.
db.version(7)
  .stores({ cards: 'id, unlockedAt, lastSeenAt, dirty', artists: 'id', accounts: 'id' })
  .upgrade((tx) =>
    tx
      .table<StoredCard>('cards')
      .filter((card) => !!card.deletedAt)
      .modify({ ...emptied(), dirty: 1 }),
  )

// ---------- Prévenir la synchro qu'une carte a changé ----------

const changeListeners = new Set<() => void>()

/** Appelé après chaque modification faite sur ce téléphone (sync.ts et artists.ts s'y abonnent). */
export function onLocalChange(listener: () => void) {
  changeListeners.add(listener)
  return () => changeListeners.delete(listener)
}

const changed = () => changeListeners.forEach((l) => l())

/** Ce qu'on ajoute à toute modification faite sur ce téléphone : à envoyer au serveur. */
const touched = (at = new Date().toISOString()) => ({ updatedAt: at, dirty: 1 as const })

const isLive = (card: StoredCard | undefined): card is StoredCard => !!card && !card.deletedAt

// ---------- Ajouter, annuler, retirer ----------

/** Un artiste vu en concert, avec les détails du concert s'ils sont connus (sinon : aujourd'hui). */
export type Seen = NewCard & { concert?: Omit<Concert, 'id'> }

/**
 * Ajoute la carte d'un artiste vu en concert.
 * Un artiste = une carte : s'il est déjà dans la collection, on compte un concert de plus.
 * Renvoie « new » pour une nouvelle carte, « again » pour un artiste déjà vu.
 */
export async function addCard(artist: Seen, now = new Date()): Promise<'new' | 'again'> {
  const [added] = await addCards([artist], now)
  return added.result
}

/** Un ajout qui vient d'être fait : la carte telle qu'elle était avant (rien si elle n'existait pas). */
export type Added = { id: string; result: 'new' | 'again'; previous: StoredCard | undefined }

/** Ajoute plusieurs artistes d'un coup (mode festival) : tous ou, si le téléphone refuse, aucun. */
export async function addCards(artists: Seen[], now = new Date()): Promise<Added[]> {
  const added = await db.transaction('rw', db.cards, db.artists, async () => {
    const list: Added[] = []
    for (const [i, artist] of artists.entries()) {
      // Une milliseconde d'écart : les cartes gardent l'ordre de la sélection (numéros #0012, #0013…).
      const at = new Date(now.getTime() + i).toISOString()
      const previous = await db.cards.get(artist.id)
      const concert = newConcert(artist.concert ?? { date: dayOf(now) })
      if (isLive(previous)) {
        await db.cards.update(artist.id, {
          concerts: [...previous.concerts, concert],
          lastSeenAt: at,
          ...touched(at),
        })
      } else {
        // Nouvelle carte (ou carte retirée autrefois, qui repart de zéro).
        await db.cards.put({ id: artist.id, unlockedAt: at, lastSeenAt: at, concerts: [concert], ...touched(at) })
      }
      // Pas dans la base : ses infos viennent de la recherche, en attendant le script de nuit.
      if (!(await db.artists.get(artist.id))) {
        const { id, name, genre, spotifyId, images = [] } = artist
        await db.artists.put({ id, name, genre, spotifyId, images, listed: false })
      }
      list.push({ id: artist.id, result: isLive(previous) ? 'again' : 'new', previous })
    }
    return list
  })
  changed()
  return added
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
      else await db.cards.update(id, { deletedAt: new Date().toISOString(), ...emptied(), ...touched() })
    }
  })
  changed()
}

/** Modifie le carnet d'une carte. Renvoie la carte d'avant, pour pouvoir annuler ; undefined : rien de changé. */
async function editConcerts(id: string, edit: (concerts: Concert[]) => Concert[]): Promise<StoredCard | undefined> {
  const previous = await db.transaction('rw', db.cards, async () => {
    const card = await db.cards.get(id)
    if (!isLive(card)) return undefined
    const concerts = edit(card.concerts)
    if (concerts.length === 0) return undefined
    await db.cards.update(id, { concerts, ...touched() })
    return card
  })
  if (previous) changed()
  return previous
}

/** Corrige la date, le lieu ou le souvenir d'un concert. */
export const saveConcert = (id: string, concert: Concert) =>
  editConcerts(id, (all) => all.map((c) => (c.id === concert.id ? concert : c)))

/** Retire un concert ; le dernier qui reste ne se retire pas (pour retirer la carte : removeCard). */
export const removeConcert = (id: string, concertId: string) =>
  editConcerts(id, (all) => all.filter((c) => c.id !== concertId))

/** Retire une carte de la collection : son contenu est effacé, il reste une trace pour les autres téléphones. */
export async function removeCard(id: string): Promise<void> {
  const at = new Date().toISOString()
  await db.cards.update(id, { deletedAt: at, ...emptied(), ...touched(at) })
  changed()
}

/** Ta photo du concert (data URL), ou undefined pour la retirer. Elle reste sur ce téléphone : pas d'envoi. */
export function setOwnPhoto(id: string, ownPhoto: string | undefined) {
  return db.cards.update(id, { ownPhoto })
}

// ---------- Lecture ----------

/** Une carte de la collection, avec son artiste, prête à afficher. */
export type CollectionCard = StoredCard &
  Artist & {
    /** Nombre de concerts : la longueur du carnet. */
    timesSeen: number
    /** Rareté de l'artiste, même décédé (`rarity` vaut alors « eternel »). */
    baseRarity: Rarity
    /** Numéro de la carte dans la collection : #0001 pour la première débloquée. */
    number: number
  }

/** La collection, dans l'ordre où les cartes ont été débloquées (la première d'abord). */
export async function getCards(): Promise<CollectionCard[]> {
  const cards = (await db.cards.orderBy('unlockedAt').toArray()).filter(isLive)
  const artists = await db.artists.bulkGet(cards.map((c) => c.id))
  return cards.map((card, i) => {
    // Carte arrivée d'un autre téléphone : son artiste arrive juste après (refreshArtists).
    const artist: Omit<StoredArtist, 'id'> = artists[i] ?? { name: 'Artiste', genre: 'chant', images: [], listed: false }
    return {
      ...artist,
      ...card,
      timesSeen: card.concerts.length,
      rarity: displayRarity(artist),
      baseRarity: artist.rarity ?? 'commune',
      number: i + 1,
    }
  })
}
