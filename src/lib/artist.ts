import type { Genre } from './genre'
import type { WikiPhoto } from './photo'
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
  /** Photo Wikimedia (null : l'artiste n'en a pas). */
  photo?: WikiPhoto | null
  /** Ta photo du concert (data URL), affichée à la place de toutes les autres. */
  ownPhoto?: string
  /** Identifiant Spotify (photo Spotify, voir lib/spotify.ts). */
  spotifyId?: string
  /** Date de décès vérifiée par le téléphone (voir checkDeaths) ; voir aussi deathFor (rarity.ts). */
  death?: string | null
}
