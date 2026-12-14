import { useState, type CSSProperties } from 'react'
import type { Artist } from '../lib/artist'
import { GENRE_INFO } from '../lib/genre'
import { RARITY_LABELS, type Rarity } from '../lib/rarity'
import { visualFor, type Pattern } from '../lib/visual'
import { CardVisual } from './CardVisual'
import { GenreIcon } from './GenreBadge'
import './Card.css'

/** Initiales affichées en grand : « Kendrick Lamar » → « KL », « Damso » → « DA », mais « PNL » reste « PNL ». */
function initials(name: string) {
  const words = name.trim().split(/\s+/)
  if (words.length === 1 && name.trim().length <= 3) return name.trim().toUpperCase()
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : name.slice(0, 2)
  return letters.toUpperCase()
}

const pad = (n: number) => String(n).padStart(4, '0')

/** « 2026-02-02T… » → « 02.02.2026 » */
const shortDate = (iso: string) => {
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`
}

/** Chaque rareté a son motif ; le nom de l'artiste en règle l'angle, le centre et la taille. */
const RARITY_PATTERN: Record<Rarity, Pattern> = {
  commune: 'stripes',
  rare: 'grooves',
  epique: 'grid',
  legendaire: 'rays',
}

/** Carte « Artiste mystère » de la DA : la prochaine carte, encore à débloquer en concert (écran vide). */
export function MysteryCard({ number = 1 }: { number?: number }) {
  return (
    <div className="card r-legendaire mystery" aria-hidden="true">
      <div className="card-in">
        <div className="card-top">
          <span>#{pad(number)}</span>
          <span className="card-rarity">???</span>
        </div>
        <div className="card-art">
          <CardVisual visual={{ ...visualFor('RapDex'), pattern: 'rays' }} />
          <div className="card-initials">?</div>
        </div>
        <div className="card-perf" />
        <div className="card-name">Artiste mystère</div>
        <div className="card-date">À débloquer en concert</div>
      </div>
    </div>
  )
}

type Props = {
  artist: Artist & { unlockedAt?: string }
  /** Numéro affiché en haut à gauche (#0001). */
  number: number
}

/**
 * Carte d'artiste au format 2:3, façon billet de concert (DA « Cartes & raretés »).
 * - La rareté donne tout l'habillage : cadre, pastille, couleur des initiales, motif, halo (classe r-<rareté>).
 * - L'image : ta photo du concert, sinon la photo Wikimedia de l'artiste (lib/photo.ts),
 *   sinon un motif réglé par le nom (lib/visual.ts) avec les initiales.
 * - Le genre (rap, chant, DJ) garde son code couleur : la pastille ronde en bas à droite.
 */
export function Card({ artist, number }: Props) {
  const visual = { ...visualFor(artist.name), pattern: RARITY_PATTERN[artist.rarity] }
  const genre = GENRE_INFO[artist.genre]
  const nameSize = Math.min(13, 88 / (artist.name.length * 0.52))
  const letters = initials(artist.name)
  // Ta photo du concert d'abord, sinon la photo Wikimedia, sinon motif + initiales.
  // Photo injoignable (hors ligne, pas encore en cache) : on retombe sur le motif.
  const photoUrl = artist.ownPhoto ?? artist.photo?.url
  const [failedUrl, setFailedUrl] = useState<string>()
  const showPhoto = photoUrl !== undefined && photoUrl !== failedUrl
  const date = artist.unlockedAt ? shortDate(artist.unlockedAt) : null

  return (
    <div className={`card r-${artist.rarity}`} style={{ '--genre': `var(--${artist.genre})` } as CSSProperties}>
      <div className="card-in">
        <div className="card-top">
          <span>#{pad(number)}</span>
          <span className="card-rarity">{RARITY_LABELS[artist.rarity]}</span>
        </div>
        <div className={`card-art${showPhoto ? ' has-photo' : ''}`}>
          {showPhoto ? (
            <img
              className="card-photo"
              src={photoUrl}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => setFailedUrl(photoUrl)}
            />
          ) : (
            <>
              <CardVisual visual={visual} />
              <div className={`card-initials${letters.length > 2 ? ' n3' : ''}`}>{letters}</div>
            </>
          )}
        </div>
        <div className="card-perf" />
        <div className="card-name" style={{ '--nfs': `${nameSize.toFixed(2)}cqi` } as CSSProperties}>
          {artist.name}
        </div>
        {date && <div className="card-date">Ajoutée le {date}</div>}
        <span className="card-genre" title={genre.label} aria-label={genre.label}>
          <GenreIcon genre={artist.genre} />
        </span>
      </div>
    </div>
  )
}
