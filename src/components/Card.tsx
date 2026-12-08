import type { CSSProperties } from 'react'
import type { Artist } from '../data/artists'
import { GENRE_INFO } from '../lib/genre'
import { visualFor } from '../lib/visual'
import { CardVisual } from './CardVisual'
import { GenreBadge } from './GenreBadge'
import { RarityBadge } from './RarityBadge'
import './Card.css'

/** Initiales affichées en grand : « Kendrick Lamar » → « KL », « Damso » → « DA ». */
function initials(name: string) {
  const words = name.trim().split(/\s+/)
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : name.slice(0, 2)
  return letters.toUpperCase()
}

const pad = (n: number) => String(n).padStart(3, '0')

type Props = {
  artist: Artist
  /** Numéro affiché en haut à gauche (#001). */
  number: number
}

/**
 * Carte d'artiste au format 5:7, reprise de la maquette.
 * - Le nom donne le visuel (voir lib/visual.ts) : laquelle des 3 encres du genre, motif SVG, mise en page.
 * - Le genre (rap, chant, DJ) donne la famille de couleurs et la pastille en haut.
 * - La rareté donne la bordure, le halo et le reflet (classe r-<rareté>), et la ligne du bas.
 */
export function Card({ artist, number }: Props) {
  const visual = visualFor(artist.name)
  const { stock, ink } = GENRE_INFO[artist.genre].inks[visual.ink]
  const upper = artist.name.toUpperCase()
  const words = upper.split(/\s+/)

  // Tailles en % de la largeur de carte (cqi), calculées pour que le texte tienne.
  let monoSize = 0
  if (visual.layout === 'stack') {
    const longest = Math.max(...words.map((w) => w.length))
    monoSize = Math.min(30, 74 / (longest * 0.52), 82 / (words.length * 0.88))
  } else if (visual.layout === 'vert') {
    monoSize = Math.min(34, 84 / (artist.name.length * 0.52))
  }
  const nameSize = Math.min(14, 86 / (artist.name.length * 0.48))

  return (
    <div
      className={`card r-${artist.rarity} l-${visual.layout}`}
      style={{ '--c1': stock, '--c2': ink } as CSSProperties}
    >
      <div className="card-in">
        <div className="card-top">
          <span>#{pad(number)}</span>
          <GenreBadge genre={artist.genre} />
        </div>
        <div className="card-art">
          <CardVisual visual={visual} />
          {visual.layout === 'vert' && <div className="card-orb" />}
          {/* cqw et pas cqi : en écriture verticale, cqi suivrait la hauteur au lieu de la largeur. */}
          <div className="card-mono" style={{ '--fs': `${monoSize.toFixed(2)}cqw` } as CSSProperties}>
            {visual.layout === 'giant'
              ? initials(artist.name)
              : visual.layout === 'stack'
                ? words.map((w, i) => (
                    <span key={i}>
                      {w}
                      <br />
                    </span>
                  ))
                : upper}
          </div>
        </div>
        <div className="card-name" style={{ '--nfs': `${nameSize.toFixed(2)}cqi` } as CSSProperties}>
          {artist.name}
        </div>
        <div className="card-foot">
          <RarityBadge rarity={artist.rarity} />
        </div>
      </div>
    </div>
  )
}
