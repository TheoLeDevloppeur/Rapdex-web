import type { CSSProperties } from 'react'
import type { Genre } from '../lib/genre'
import { useCardSpotify } from '../lib/catalog'
import { spotifyThumb, type SpotifyArtist } from '../lib/spotify'
import { GenreIcon } from './GenreBadge'

type Props = {
  name: string
  genre: Genre
  /** L'artiste Spotify déjà connu (résultat de recherche). */
  spotify?: SpotifyArtist
  /** Sinon, sa photo dans la base (carte de la collection), à défaut sur Spotify (sauf `catalogOnly`). */
  lookup?: { id: string; spotifyId?: string; catalogOnly?: boolean }
  /** Photo de secours (ta photo du concert, photo Wikimedia). */
  fallback?: string
}

/**
 * Vignette ronde d'un artiste dans les listes (résultats de recherche, artistes revus) :
 * sa photo Spotify, sinon la photo de secours, sinon l'icône du genre. Le genre reste visible
 * en petite pastille de couleur.
 */
export function ArtistAvatar({ name, genre, spotify, lookup, fallback }: Props) {
  const found = useCardSpotify(
    { id: lookup?.id, name, spotifyId: lookup?.spotifyId },
    !spotify && lookup !== undefined,
    true,
    !lookup?.catalogOnly,
  )
  const artist = spotify ?? found ?? undefined
  const src = (artist && spotifyThumb(artist)) || fallback
  return (
    <span className="avatar" style={{ '--g': `var(--${genre})` } as CSSProperties} aria-hidden="true">
      {src ? (
        <>
          <img className="avatar-photo" src={src} alt="" loading="lazy" decoding="async" draggable={false} />
          <span className="avatar-genre">
            <GenreIcon genre={genre} />
          </span>
        </>
      ) : (
        <GenreIcon genre={genre} />
      )}
    </span>
  )
}
