import Dexie, { type Table } from 'dexie'
import type { Genre } from './genre'
import { findPhoto, type WikiPhoto } from './photo'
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
  /** Photo Wikimedia (voir lib/photo.ts). null : cherchée, l'artiste n'en a pas. Absente : pas encore cherchée. */
  photo?: WikiPhoto | null
  /** Dernière recherche de photo : date et heure ISO (on réessaie tous les 30 jours si l'artiste n'en avait pas). */
  photoCheckedAt?: string
  /** Ta photo du concert, en JPEG réduit (data URL). Passe avant toutes les autres photos. */
  ownPhoto?: string
  /** Identifiant Spotify de l'artiste (carte ajoutée depuis la recherche) : sa photo Spotify, sans erreur d'homonyme. */
  spotifyId?: string
}

/** Ce qu'il faut pour ajouter une carte : l'artiste vu en concert (et sa photo si on l'a déjà trouvée). */
export type NewCard = Pick<StoredCard, 'id' | 'name' | 'genre' | 'photo' | 'spotifyId'>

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
      await db.cards.update(artist.id, {
        timesSeen: existing.timesSeen + 1,
        lastSeenAt: at,
        // Ancienne carte sans identifiant Spotify : on le garde s'il vient d'être trouvé.
        ...(!existing.spotifyId && artist.spotifyId ? { spotifyId: artist.spotifyId } : {}),
      })
      return 'again'
    }
    // Nouvelle carte : on fige sa rareté du moment (si l'artiste en a déjà une).
    const rarity = knownRarity(artist.id)
    const { photo, spotifyId, ...rest } = artist
    await db.cards.add({
      ...rest,
      unlockedAt: at,
      timesSeen: 1,
      lastSeenAt: at,
      ...(rarity ? { rarity, rarityFrozenAt: at } : {}),
      // Photo pas trouvée à temps (undefined) : fillMissingPhotos la cherchera plus tard.
      ...(photo !== undefined ? { photo, photoCheckedAt: at } : {}),
      ...(spotifyId ? { spotifyId } : {}),
    })
    return 'new'
  })
}

/** La carte telle qu'elle est enregistrée (avant un ajout, pour pouvoir l'annuler). */
export const getStoredCard = (id: string) => db.cards.get(id)

/**
 * Annule un ajout fait par erreur : la carte disparaît (nouvelle carte)
 * ou retrouve son état d'avant (concert en trop sur un artiste déjà vu).
 */
export async function undoAdd(id: string, previous: StoredCard | undefined) {
  if (previous) await db.cards.put(previous)
  else await db.cards.delete(id)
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
        c.photo === undefined ||
        (c.photo === null && (!c.photoCheckedAt || now.getTime() - Date.parse(c.photoCheckedAt) > MONTH)),
    )
    for (const card of todo) {
      const photo = await findPhoto(card.id)
      await db.cards.update(card.id, { photo, photoCheckedAt: new Date().toISOString() })
    }
  } catch {
    // Pas de réseau ou Wikimedia indisponible : on réessaiera au prochain lancement.
  } finally {
    filling = false
  }
}

/** Ta photo du concert (data URL), ou undefined pour la retirer et revenir à la photo Wikimedia. */
export function setOwnPhoto(id: string, ownPhoto: string | undefined) {
  return db.cards.update(id, { ownPhoto })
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
