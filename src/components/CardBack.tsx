import type { CSSProperties } from 'react'
import { bigNameSize, pad, shortDate } from '../lib/cardText'
import { GENRE_INFO } from '../lib/genre'
import { RARITY_LABELS } from '../lib/rarity'
import { sortConcerts } from '../lib/concerts'
import { versionOf } from '../lib/version'
import type { CollectionCard } from '../lib/useCards'
import { GenreIcon } from './GenreBadge'
import { TicketMark } from './Logo'
import { RarityIcon } from './RarityBadge'

/** Ce qu'il faut pour le dos : une carte de ta collection, ou celle d'un ami. */
export type BackCard = Pick<
  CollectionCard,
  'name' | 'genre' | 'rarity' | 'death' | 'unlockedAt' | 'timesSeen' | 'number'
> & { concerts?: CollectionCard['concerts'] }

/** Code-barres décoratif, tiré du nom : toujours le même pour un artiste. */
function Barcode({ text }: { text: string }) {
  let seed = [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7)
  const bars: { x: number; width: number }[] = []
  for (let x = 0; x < 96; ) {
    seed = (seed * 137 + 59) % 9973
    const width = 1 + (seed % 3)
    bars.push({ x, width })
    x += width + 1 + (Math.floor(seed / 3) % 2)
  }
  return (
    <svg className="cb-bars" viewBox="0 0 98 10" preserveAspectRatio="none" aria-hidden="true">
      {bars.map((bar) => (
        <rect key={bar.x} x={bar.x} width={bar.width} height="10" />
      ))}
    </svg>
  )
}

/**
 * Dos d'une carte de la collection : un billet de concert imprimé à l'encre sur la couleur de la rareté.
 * Même forme que le recto (Card.tsx : encoches, perforation), tailles en cqi. Sous la perforation, le talon.
 */
export function CardBack({ card, total }: { card: BackCard; total: number }) {
  /** Lieu du dernier concert (tes cartes seulement : le carnet d'un ami est privé). */
  const place = sortConcerts(card.concerts ?? [])[0]?.place
  const version = versionOf(card.timesSeen)

  return (
    <div
      className={`card card-back-info r-${card.rarity}${place && card.death ? ' cb-full' : ''}`}
      style={{ '--nfs-xl': `${bigNameSize(card.name, 28, 19).toFixed(2)}cqi` } as CSSProperties}
    >
      <div className="card-in">
        <div className="cb-main">
          <div className="cb-top">
            <span className="cb-brand">
              <TicketMark simple className="cb-mark" />
              RapDex
            </span>
            <span className="cb-rarity">
              <RarityIcon rarity={card.rarity} />
              {RARITY_LABELS[card.rarity]}
            </span>
          </div>

          <div className="cb-name">{card.name}</div>

          <dl className="cb-facts">
            {place && (
              <div className="cb-wide">
                <dt>Dernier concert</dt>
                <dd className={place.length > 20 ? 'cb-long' : undefined}>{place}</dd>
              </div>
            )}
            <div>
              <dt>Obtenue le</dt>
              <dd>{shortDate(card.unlockedAt)}</dd>
            </div>
            <div>
              <dt>Genre</dt>
              <dd>
                <GenreIcon genre={card.genre} />
                {GENRE_INFO[card.genre].label}
              </dd>
            </div>
            {card.death && (
              <div className="cb-wide">
                <dt>En mémoire</dt>
                <dd>{shortDate(card.death)}</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="card-perf" />

        <div className="cb-stub">
          <div className="cb-code">
            <Barcode text={card.name} />
            <span>
              Carte {pad(card.number)} / {pad(total)}
            </span>
          </div>
          <div className="cb-count">
            <b>{card.timesSeen}×</b>
            <span>{version?.name ?? 'en concert'}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
