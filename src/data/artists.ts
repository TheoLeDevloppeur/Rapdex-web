import type { Rarity } from '../lib/rarity'
import data from './artists.json'

export type Artist = {
  /** Identifiant unique. Fausses données pour l'instant : le vrai MBID MusicBrainz arrive à l'étape 4. */
  id: string
  name: string
  rarity: Rarity
}

/** 10 rappeurs de test pour construire l'écran Collection (étape 2). */
export const artists = data as Artist[]
