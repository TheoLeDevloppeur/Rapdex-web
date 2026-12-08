import type { CSSProperties } from 'react'
import type { Artist } from '../data/artists'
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
 * Le visuel (initiales + motif) est provisoire : le visuel généré à partir du nom arrive à l'étape 5.
 * Le style dépend de la rareté : encres, motif, bordure et reflet (classe r-<rareté>, voir Card.css).
 */
export function Card({ artist, number }: Props) {
  // Taille du nom en % de la largeur de carte, pour qu'il tienne sur une ligne.
  const nameSize = Math.min(14, 86 / (artist.name.length * 0.48))

  return (
    <div className={`card r-${artist.rarity}`}>
      <div className="card-in">
        <div className="card-top">
          <span>#{pad(number)}</span>
          <RarityBadge rarity={artist.rarity} />
        </div>
        <div className="card-art">
          <div className="card-pat" />
          <div className="card-mono">{initials(artist.name)}</div>
        </div>
        <div className="card-name" style={{ '--nfs': `${nameSize.toFixed(2)}cqi` } as CSSProperties}>
          {artist.name}
        </div>
      </div>
    </div>
  )
}
