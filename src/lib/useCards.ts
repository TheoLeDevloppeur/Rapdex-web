import { useLiveQuery } from 'dexie-react-hooks'
import type { Artist } from '../data/artists'
import { getCards, type StoredCard } from './db'
import { rarityOf } from './rarity'

/** Une carte de la collection, prête à afficher. */
export type CollectionCard = StoredCard &
  Artist & {
    /** Numéro de la carte dans la collection : #001 pour la première débloquée. */
    number: number
  }

/**
 * La collection, mise à jour automatiquement à chaque ajout ou retrait.
 * Vaut undefined pendant le premier chargement (pour ne pas afficher l'état vide par erreur).
 */
export function useCards(): CollectionCard[] | undefined {
  return useLiveQuery(async () => {
    const cards = await getCards()
    return cards.map((card, i) => ({ ...card, rarity: rarityOf(card.id), number: i + 1 }))
  }, [])
}
