import type { CSSProperties } from 'react'
import type { Artist } from '../data/artists'
import { GENRE_INFO } from '../lib/genre'
import { GenreBadge } from './GenreBadge'
import { RarityBadge } from './RarityBadge'
import './Card.css'

/** Initiales affichées en grand : « Kendrick Lamar » → « KL », « Damso » → « DA ». */
function initials(name: string) {
  const words = name.trim().split(/\s+/)
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : name.slice(0, 2)
  return letters.toUpperCase()
}

/** Choix provisoire d'une des 3 paires d'encres du genre (le vrai hash du nom arrive à l'étape 5). */
function inkIndex(id: string) {
  let sum = 0
  for (const ch of id) sum += ch.charCodeAt(0)
  return sum % 3
}

const pad = (n: number) => String(n).padStart(3, '0')

type Props = {
  artist: Artist
  /** Numéro affiché en haut à gauche (#001). */
  number: number
}

/**
 * Carte d'artiste au format 5:7, reprise de la maquette.
 * - Le genre (rap, chant, DJ) donne les couleurs de la carte et la pastille en haut.
 * - La rareté donne la bordure, le halo, le motif et le reflet (classe r-<rareté>), et la ligne du bas.
 * Le visuel (initiales + motif) est provisoire : le visuel généré à partir du nom arrive à l'étape 5.
 */
export function Card({ artist, number }: Props) {
  const { stock, ink } = GENRE_INFO[artist.genre].inks[inkIndex(artist.id)]
  // Taille du nom en % de la largeur de carte, pour qu'il tienne sur une ligne.
  const nameSize = Math.min(14, 86 / (artist.name.length * 0.48))

  return (
    <div className={`card r-${artist.rarity}`} style={{ '--c1': stock, '--c2': ink } as CSSProperties}>
      <div className="card-in">
        <div className="card-top">
          <span>#{pad(number)}</span>
          <GenreBadge genre={artist.genre} />
        </div>
        <div className="card-art">
          <div className="card-pat" />
          <div className="card-mono">{initials(artist.name)}</div>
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
