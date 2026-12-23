import { useLiveQuery } from 'dexie-react-hooks'
import { db, getCards, type CollectionCard, type StoredArtist } from './db'

export type { CollectionCard }

/**
 * La collection, mise à jour automatiquement à chaque ajout ou retrait.
 * Vaut undefined pendant le premier chargement (pour ne pas afficher l'état vide par erreur).
 */
export const useCards = (): CollectionCard[] | undefined => useLiveQuery(getCards, [])

/** Tous les artistes de l'Index, par identifiant (copie de la base, voir artists.ts). */
export const useIndex = (): Map<string, StoredArtist> | undefined =>
  useLiveQuery(async () => new Map((await db.artists.toArray()).filter((a) => a.listed).map((a) => [a.id, a])), [])
