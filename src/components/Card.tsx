import { useState, type CSSProperties } from 'react'
import type { Artist } from '../lib/artist'
import { bigNameSize, pad, shortDate } from '../lib/cardText'
import { GENRE_INFO } from '../lib/genre'
import { RARITY_LABELS, type Rarity } from '../lib/rarity'
import { imageSrcSet } from '../lib/spotify'
import { versionOf } from '../lib/version'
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

/** Chaque rareté a son motif ; le nom de l'artiste en règle l'angle, le centre et la taille. */
const RARITY_PATTERN: Record<Rarity, Pattern> = {
  commune: 'stripes',
  rare: 'grooves',
  epique: 'grid',
  legendaire: 'rays',
  icone: 'halftone',
  eternel: 'split',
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

/**
 * Carte de l'Index que tu n'as pas encore : grisée, nom caché (« ??? »), seule la rareté se lit.
 * Le motif dépend de l'identifiant de l'artiste, pour que toutes les cartes cachées ne se ressemblent pas.
 */
export function LockedCard({ id, rarity }: { id: string; rarity: Rarity }) {
  return (
    <div className={`card r-${rarity} locked`} style={{ '--pill': `var(--${rarity})` } as CSSProperties}>
      <div className="card-in">
        <div className="card-top">
          <span>#????</span>
          <span className="card-rarity">{RARITY_LABELS[rarity]}</span>
        </div>
        <div className="card-art">
          <CardVisual visual={{ ...visualFor(id), pattern: RARITY_PATTERN[rarity] }} />
          <div className="card-initials">?</div>
        </div>
        <div className="card-perf" />
        <div className="card-name">???</div>
        <div className="card-date">À trouver en concert</div>
      </div>
    </div>
  )
}

/** L'image d'un artiste (carte, carnet), à poser dans un bloc de classe r-<rareté>. tall : toute la hauteur de la carte. */
export function CardArt({ artist, tall = false }: { artist: Artist; tall?: boolean }) {
  const visual = { ...visualFor(artist.name), pattern: RARITY_PATTERN[artist.rarity] }
  const letters = initials(artist.name)
  // Ta photo du concert d'abord, puis la photo Spotify, puis la photo Wikimedia, sinon motif + initiales.
  const spotifyPhoto = artist.images?.[0]?.url
  const [failed, setFailed] = useState<string[]>([])
  const photoUrl = [artist.ownPhoto, spotifyPhoto, artist.photo?.url].find((url) => url !== undefined && !failed.includes(url))
  const fromSpotify = photoUrl !== undefined && photoUrl === spotifyPhoto

  return (
    <div className={`card-art${photoUrl ? ' has-photo' : ''}`}>
      {photoUrl ? (
        <img
          key={photoUrl}
          className="card-photo"
          src={photoUrl}
          srcSet={fromSpotify ? imageSrcSet(artist.images ?? []) : undefined}
          sizes={fromSpotify ? (tall ? '(max-width: 600px) 70vw, 480px' : '(max-width: 600px) 45vw, 320px') : undefined}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed((list) => [...list, photoUrl])}
        />
      ) : (
        <>
          <CardVisual visual={visual} />
          <div className={`card-initials${letters.length > 2 ? ' n3' : ''}`}>{letters}</div>
        </>
      )}
    </div>
  )
}

type Props = {
  /** timesSeen : le talon « Vu 2 fois », et la version de la carte (la photo grandit, voir lib/version.ts). */
  artist: Artist & { unlockedAt?: string; timesSeen?: number }
  /** Numéro affiché en haut à gauche (#0001). */
  number: number
}

/**
 * Carte d'artiste au format 2:3, façon billet de concert (DA « Cartes & raretés »).
 * - La rareté donne tout l'habillage : cadre, pastille, couleur des initiales, motif, halo (classe r-<rareté>).
 * - L'image : ta photo du concert, sinon la photo Spotify, sinon la photo Wikimedia (les deux viennent
 *   de la base, lib/artists.ts), sinon un motif réglé par le nom (lib/visual.ts) avec les initiales.
 * - Le genre (rap, pop, rock, DJ) garde son code couleur : la pastille ronde en bas à droite.
 */
export function Card({ artist, number }: Props) {
  const genre = GENRE_INFO[artist.genre]
  const nameSize = Math.min(13, 88 / (artist.name.length * 0.52))
  const date = artist.unlockedAt ? shortDate(artist.unlockedAt) : null
  const timesSeen = artist.timesSeen ?? 1
  const version = versionOf(timesSeen)

  return (
    <div
      className={`card r-${artist.rarity}${timesSeen > 1 ? ' has-stub' : ''}${version ? ` version-${version.level}` : ''}`}
      style={{ '--genre': `var(--${artist.genre})` } as CSSProperties}
    >
      <div className="card-in">
        <div className="card-top">
          <span>#{pad(number)}</span>
          <span className="card-rarity">{RARITY_LABELS[artist.rarity]}</span>
        </div>
        <CardArt artist={artist} tall={version !== undefined && version.level > 1} />
        <div className="card-perf" />
        <div
          className="card-name"
          style={{ '--nfs': `${nameSize.toFixed(2)}cqi`, '--nfs-xl': `${bigNameSize(artist.name).toFixed(2)}cqi` } as CSSProperties}
        >
          {artist.name}
        </div>
        {timesSeen > 1 ? (
          <div className="card-stub">Vu {timesSeen} fois</div>
        ) : (
          date && <div className="card-date">Ajoutée le {date}</div>
        )}
        <span className="card-genre" title={genre.label} aria-label={genre.label}>
          <GenreIcon genre={artist.genre} />
        </span>
      </div>
    </div>
  )
}
