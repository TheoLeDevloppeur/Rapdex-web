import Dexie, { type Table } from 'dexie'
import type { Artist } from './artist'
import type { Genre } from './genre'
import type { WikiPhoto } from './photo'
import { displayRarity, type Rarity } from './rarity'
import type { SpotifyImage } from './spotify'

/**
 * Ce que le téléphone garde (IndexedDB) : tes cartes, et une copie des artistes de la base.
 *
 * - `cards` : seulement ce qui est à toi (quand, combien de fois, ta note, ta photo). Le téléphone est la
 *   référence, avec ou sans compte ; connecté, les cartes modifiées (dirty = 1) partent sur le serveur et
 *   celles des autres téléphones arrivent (sync.ts).
 * - `artists` : nom, genre, rareté, photos… La base est la référence (artists.ts) ; la copie sert à
 *   s'afficher tout de suite, et hors ligne.
 */
export type StoredCard = {
  /** Identifiant de l'artiste. */
  id: string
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

export const db = new Dexie('rapdex') as Dexie & {
  cards: Table<StoredCard, string>
  artists: Table<StoredArtist, string>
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

/** Une carte d'avant la version 5 : elle recopiait les infos de son artiste. */
type OldCard = StoredCard & Partial<Omit<StoredArtist, 'images' | 'listed'>>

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
    await tx.table<StoredCard>('cards').bulkPut(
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
  const added = await db.transaction('rw', db.cards, db.artists, async () => {
    const list: Added[] = []
    for (const [i, artist] of artists.entries()) {
      // Une milliseconde d'écart : les cartes gardent l'ordre de la sélection (numéros #0012, #0013…).
      const at = new Date(now.getTime() + i).toISOString()
      const previous = await db.cards.get(artist.id)
      if (isLive(previous)) {
        await db.cards.update(artist.id, {
          timesSeen: previous.timesSeen + 1,
          lastSeenAt: at,
          previousSeenAt: previous.lastSeenAt,
          ...touched(at),
        })
      } else {
        // Nouvelle carte (ou carte retirée autrefois, qui repart de zéro).
        await db.cards.put({ id: artist.id, unlockedAt: at, timesSeen: 1, lastSeenAt: at, ...touched(at) })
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

// ---------- Lecture ----------

/** Une carte de la collection, avec son artiste, prête à afficher. */
export type CollectionCard = StoredCard &
  Artist & {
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
      rarity: displayRarity(artist),
      baseRarity: artist.rarity ?? 'commune',
      number: i + 1,
    }
  })
}
