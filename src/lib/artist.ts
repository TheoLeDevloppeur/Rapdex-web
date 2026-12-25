import type { Genre } from './genre'
import type { WikiPhoto } from './photo'
import type { Rarity } from './rarity'
import type { SpotifyImage } from './spotify'

/** Ce qu'il faut pour dessiner une carte. */
export type Artist = {
  /** Identifiant unique : le MBID MusicBrainz, ou « spotify:… » pour un artiste que seul Spotify connaît. */
  id: string
  name: string
  /** Rap, pop, rock ou DJ : la pastille ronde de la carte, le billet et le dos de carte de la révélation. */
  genre: Genre
  /** Rareté affichée (displayRarity) : tout l'habillage de la carte (cadre, pastille, initiales, motif, halo). */
  rarity: Rarity
  spotifyId?: string
  /** Photos Spotify, de la plus grande à la plus petite. */
  images?: SpotifyImage[]
  /** Photo Wikimedia, à défaut de photo Spotify. */
  photo?: WikiPhoto | null
  /** Ta photo du concert (data URL), affichée à la place de toutes les autres. */
  ownPhoto?: string
  /** Date de décès (« 2009-06-25 ») : la carte est alors Éternel. */
  death?: string | null
}
