import type { Genre } from '../lib/genre'
import type { Rarity } from '../lib/rarity'
import data from './artists.json'

export type Artist = {
  /** Identifiant unique. Fausses données pour l'instant : le vrai MBID MusicBrainz arrive à l'étape 4. */
  id: string
  name: string
  /** Rap, chant ou DJ : donne la couleur de la carte. */
  genre: Genre
  /** Donne la bordure, le halo et le reflet de la carte. */
  rarity: Rarity
}

/** 10 artistes de test pour construire l'écran Collection (étape 2). */
export const artists = data as Artist[]
