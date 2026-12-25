import type { CSSProperties } from 'react'
import { GENRE_INFO } from '../lib/genre'
import { RARITY_LABELS } from '../lib/rarity'
import { sortConcerts } from '../lib/concerts'
import { versionOf } from '../lib/version'
import type { CollectionCard } from '../lib/useCards'
import { GenreIcon } from './GenreBadge'
import { TicketMark } from './Logo'
import { RarityIcon } from './RarityBadge'

const pad = (n: number) => String(n).padStart(4, '0')

/** « 2026-02-02T… » → « 02.02.2026 » */
const shortDate = (iso: string) => {
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`
}

/** Ce qu'il faut pour le dos : une carte de ta collection, ou celle d'un ami. */
export type BackCard = Pick<
  CollectionCard,
  'name' | 'genre' | 'rarity' | 'death' | 'unlockedAt' | 'timesSeen' | 'number'
> & { concerts?: CollectionCard['concerts'] }

/**
 * Dos d'une carte de la collection : ses infos, façon verso de carte à collectionner.
 * Même cadre que le recto (Card.tsx : couleur de la rareté, encoches, perforation), tailles en cqi.
 */
export function CardBack({ card, total }: { card: BackCard; total: number }) {
  /** Lieu du dernier concert (tes cartes seulement : le carnet d'un ami est privé). */
  const place = sortConcerts(card.concerts ?? [])[0]?.place
  const version = versionOf(card.timesSeen)
  const facts: { label: string; value: string; note?: string }[] = [
    { label: 'Obtenue le', value: shortDate(card.unlockedAt) },
    { label: 'Vu en concert', value: `${card.timesSeen}×`, note: place },
    { label: 'Rareté', value: RARITY_LABELS[card.rarity] },
    ...(version ? [{ label: 'Version', value: version.name }] : []),
    ...(card.death ? [{ label: 'En mémoire', value: shortDate(card.death) }] : []),
    { label: 'Numéro', value: `#${pad(card.number)} sur ${total}` },
  ]

  return (
    <div className={`card card-back-info r-${card.rarity}`} style={{ '--genre': `var(--${card.genre})` } as CSSProperties}>
      <div className="card-in">
        <div className="card-top">
          <span>#{pad(card.number)}</span>
          <span className="card-rarity">
            <RarityIcon rarity={card.rarity} className="cb-rarity-icon" />
            {RARITY_LABELS[card.rarity]}
          </span>
        </div>

        <div className="cb-name">{card.name}</div>
        <div className="cb-genre">
          <GenreIcon genre={card.genre} />
          {GENRE_INFO[card.genre].label}
        </div>

        <dl className="cb-facts">
          {facts.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>
                {f.value}
                {f.note && <small>{f.note}</small>}
              </dd>
            </div>
          ))}
        </dl>

        <div className="cb-foot">
          <TicketMark simple className="cb-mark" />
          <span>Va les voir. Garde la carte.</span>
        </div>
      </div>
    </div>
  )
}
