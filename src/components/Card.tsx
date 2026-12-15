import { useState, type CSSProperties } from 'react'
import type { Artist } from '../lib/artist'
import { GENRE_INFO } from '../lib/genre'
import { RARITY_LABELS, type Rarity } from '../lib/rarity'
import { spotifySrcSet, useSpotifyArtist } from '../lib/spotify'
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

type Props = {
  artist: Artist & { unlockedAt?: string }
  /** Numéro affiché en haut à gauche (#0001). */
  number: number
  /**
   * Chercher la photo Spotify par le nom quand la carte n'a pas d'identifiant Spotify (par défaut oui).
   * Non pour les cartes des amis : la recherche Spotify est très limitée (quota).
   */
  spotifySearch?: boolean
}

/**
 * Carte d'artiste au format 2:3, façon billet de concert (DA « Cartes & raretés »).
 * - La rareté donne tout l'habillage : cadre, pastille, couleur des initiales, motif, halo (classe r-<rareté>).
 * - L'image : ta photo du concert, sinon la photo Spotify (lib/spotify.ts), sinon la photo Wikimedia
 *   (lib/photo.ts), sinon un motif réglé par le nom (lib/visual.ts) avec les initiales.
 * - Le genre (rap, chant, DJ) garde son code couleur : la pastille ronde en bas à droite.
 */
export function Card({ artist, number, spotifySearch = true }: Props) {
  const visual = { ...visualFor(artist.name), pattern: RARITY_PATTERN[artist.rarity] }
  const genre = GENRE_INFO[artist.genre]
  const nameSize = Math.min(13, 88 / (artist.name.length * 0.52))
  const letters = initials(artist.name)
  // Ta photo du concert d'abord, puis la photo Spotify, puis la photo Wikimedia, sinon motif + initiales.
  // La photo Spotify n'est jamais gardée : hors ligne, la carte prend la photo Wikimedia (gardée en cache).
  // Le temps que Spotify réponde (une fois par visite), la carte montre son motif, puis la photo apparaît en fondu.
  const spotify = useSpotifyArtist(
    artist.name,
    artist.spotifyId,
    !artist.ownPhoto && (spotifySearch || artist.spotifyId !== undefined),
  )
  const waiting = !artist.ownPhoto && spotify === undefined
  const spotifyUrl = spotify?.images[0]?.url
  const [failed, setFailed] = useState<string[]>([])
  const photoUrl = waiting
    ? undefined
    : [artist.ownPhoto, spotifyUrl, artist.photo?.url].find((url) => url !== undefined && !failed.includes(url))
  const fromSpotify = photoUrl !== undefined && photoUrl === spotifyUrl
  const showPhoto = photoUrl !== undefined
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
              key={photoUrl}
              className="card-photo"
              src={photoUrl}
              srcSet={fromSpotify && spotify ? spotifySrcSet(spotify) : undefined}
              sizes={fromSpotify ? '(max-width: 600px) 45vw, 320px' : undefined}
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
