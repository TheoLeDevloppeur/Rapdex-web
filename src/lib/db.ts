import Dexie, { type Table } from 'dexie'
import type { Genre } from './genre'

/**
 * Une carte telle qu'elle est enregistrée sur le téléphone (IndexedDB).
 * La rareté n'est pas stockée : elle vient du fichier de rareté (voir rarityOf dans rarity.ts).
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
  /** Souvenir du concert (optionnel). */
  note?: string
}

/** Ce qu'il faut pour ajouter une carte : l'artiste vu en concert. */
export type NewCard = Pick<StoredCard, 'id' | 'name' | 'genre'>

export const db = new Dexie('rapdex') as Dexie & { cards: Table<StoredCard, string> }

// Version 1 du schéma : clé primaire id, index sur les dates pour trier.
// Pour changer le schéma plus tard, ajouter une db.version(2) en dessous, ne jamais modifier celle-ci.
db.version(1).stores({
  cards: 'id, unlockedAt, lastSeenAt',
})

/**
 * Ajoute la carte d'un artiste vu en concert.
 * Un artiste = une carte : s'il est déjà dans la collection, on compte un concert de plus.
 * Renvoie « new » pour une nouvelle carte, « again » pour un artiste déjà vu.
 */
export async function addCard(artist: NewCard, now = new Date()): Promise<'new' | 'again'> {
  const at = now.toISOString()
  return db.transaction('rw', db.cards, async () => {
    const existing = await db.cards.get(artist.id)
    if (existing) {
      await db.cards.update(artist.id, { timesSeen: existing.timesSeen + 1, lastSeenAt: at })
      return 'again'
    }
    await db.cards.add({ ...artist, unlockedAt: at, timesSeen: 1, lastSeenAt: at })
    return 'new'
  })
}

/** Toutes les cartes, dans l'ordre où elles ont été débloquées (la première d'abord). */
export function getCards(): Promise<StoredCard[]> {
  return db.cards.orderBy('unlockedAt').toArray()
}

export function getCard(id: string): Promise<StoredCard | undefined> {
  return db.cards.get(id)
}

export function removeCard(id: string): Promise<void> {
  return db.cards.delete(id)
}
