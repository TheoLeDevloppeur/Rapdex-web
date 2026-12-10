import Dexie, { type Table } from 'dexie'
import type { Genre } from './genre'
import { knownRarity, type Rarity } from './rarity'

/**
 * Une carte telle qu'elle est enregistrée sur le téléphone (IndexedDB).
 *
 * La rareté est figée quand on obtient la carte, comme une vraie carte à collectionner : le calcul
 * de la semaine suivante ne la change plus. Si l'artiste n'a pas encore de rareté calculée au moment
 * de l'ajout, la carte suit le fichier de rareté jusqu'à ce qu'il en ait une, puis la fige
 * (voir freezeRarities).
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
  /** Rareté figée à l'obtention. Absente tant que l'artiste n'a pas de rareté calculée. */
  rarity?: Rarity
  /** Quand la rareté a été figée : date et heure ISO. */
  rarityFrozenAt?: string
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
    // Nouvelle carte : on fige sa rareté du moment (si l'artiste en a déjà une).
    const rarity = knownRarity(artist.id)
    await db.cards.add({
      ...artist,
      unlockedAt: at,
      timesSeen: 1,
      lastSeenAt: at,
      ...(rarity ? { rarity, rarityFrozenAt: at } : {}),
    })
    return 'new'
  })
}

/**
 * Fige la rareté des cartes qui n'en ont pas encore, dès que l'artiste apparaît dans le fichier
 * de rareté (cartes obtenues avant le premier calcul, ou artiste ajouté à la liste plus tard).
 * Appelé au démarrage, après le chargement du fichier de rareté.
 */
export async function freezeRarities(now = new Date()) {
  const at = now.toISOString()
  await db.transaction('rw', db.cards, async () => {
    const cards = await db.cards.toArray()
    for (const card of cards) {
      const rarity = card.rarity ? undefined : knownRarity(card.id)
      if (rarity) await db.cards.update(card.id, { rarity, rarityFrozenAt: at })
    }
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
