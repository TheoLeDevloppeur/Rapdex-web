import type { Genre } from './genre'
import type { Rarity } from './rarity'

/** Ce qu'il faut pour dessiner une carte. */
export type Artist = {
  /** Identifiant unique : le MBID MusicBrainz de l'artiste. */
  id: string
  name: string
  /** Rap, chant ou DJ : donne la famille de couleurs de la carte. */
  genre: Genre
  /** Donne la bordure, le halo et le reflet de la carte. */
  rarity: Rarity
}
