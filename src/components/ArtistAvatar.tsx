import type { CSSProperties } from 'react'
import type { Genre } from '../lib/genre'
import { thumbOf, type SpotifyImage } from '../lib/spotify'
import { GenreIcon } from './GenreBadge'

type Props = {
  genre: Genre
  /** Photos Spotify de l'artiste. */
  images?: SpotifyImage[]
  /** Photo de secours (Wikimedia). */
  fallback?: string
  /** Ta photo du concert : passe avant les autres. */
  own?: string
}

/**
 * Vignette ronde d'un artiste dans les listes (résultats de recherche, artistes revus) :
 * ta photo du concert, sinon sa photo Spotify, sinon la photo de secours, sinon l'icône du genre.
 * Le genre reste visible en petite pastille de couleur.
 */
export function ArtistAvatar({ genre, images, fallback, own }: Props) {
  const src = own ?? thumbOf(images) ?? fallback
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
