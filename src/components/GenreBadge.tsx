import type { ReactNode } from 'react'
import { GENRE_INFO, type Genre } from '../lib/genre'

/** Icônes de la maquette : micro (rap), note (chant), disque (DJ). */
const ICONS: Record<Genre, ReactNode> = {
  rap: (
    <>
      <rect x="8.5" y="2.5" width="7" height="12" rx="3.5" />
      <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5v3" />
    </>
  ),
  chant: (
    <>
      <path d="M9 18V5.5l11-2.5v12.5" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="17" cy="15.5" r="3" />
    </>
  ),
  dj: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 5.5a6.5 6.5 0 0 1 6.5 6.5" />
    </>
  ),
}

export function GenreIcon({ genre }: { genre: Genre }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[genre]}
    </svg>
  )
}

/** Pastille « icône + libellé » du genre, en haut de la carte. */
export function GenreBadge({ genre }: { genre: Genre }) {
  return (
    <span className="genre-badge">
      <GenreIcon genre={genre} />
      {GENRE_INFO[genre].label}
    </span>
  )
}
