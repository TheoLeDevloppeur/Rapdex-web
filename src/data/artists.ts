import type { Genre } from '../lib/genre'
import type { Rarity } from '../lib/rarity'
import data from './artists.json'

export type Artist = {
  /** Identifiant unique : le MBID MusicBrainz de l'artiste. */
  id: string
  name: string
  /** Rap, chant ou DJ : donne la couleur de la carte. */
  genre: Genre
  /** Donne la bordure, le halo et le reflet de la carte. */
  rarity: Rarity
}

/**
 * 10 artistes de test (étape 2). Ne sert plus qu'à donner des raretés de test (voir rarityOf),
 * en attendant le vrai fichier rarity.json de l'étape 7.
 */
export const artists = data as Artist[]
