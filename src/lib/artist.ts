import type { Genre } from './genre'
import type { Rarity } from './rarity'

/** Ce qu'il faut pour dessiner une carte. */
export type Artist = {
  /** Identifiant unique : le MBID MusicBrainz de l'artiste. */
  id: string
  name: string
  /** Rap, chant ou DJ : la pastille ronde de la carte, le billet et le dos de carte de la révélation. */
  genre: Genre
  /** Donne tout l'habillage de la carte : cadre, pastille, initiales, motif, halo. */
  rarity: Rarity
}
