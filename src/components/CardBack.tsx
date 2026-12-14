import type { CSSProperties } from 'react'
import { GENRE_INFO } from '../lib/genre'
import { knownRarity, RARITY_LABELS } from '../lib/rarity'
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

/**
 * Dos d'une carte de la collection : ses infos, façon verso de carte à collectionner.
 * Même cadre que le recto (Card.tsx : couleur de la rareté, encoches, perforation), tailles en cqi.
 */
export function CardBack({ card, total }: { card: CollectionCard; total: number }) {
  const sameDay = card.unlockedAt.slice(0, 10) === card.lastSeenAt.slice(0, 10)
  const today = knownRarity(card.id)
  const facts: { label: string; value: string; note?: string }[] = [
    { label: 'Obtenue le', value: shortDate(card.unlockedAt) },
    { label: 'Vu en concert', value: `${card.timesSeen}×` },
    ...(sameDay ? [] : [{ label: 'Dernier concert', value: shortDate(card.lastSeenAt) }]),
    {
      label: 'Rareté',
      value: RARITY_LABELS[card.rarity],
      note: !card.rarityFrozenAt
        ? 'En calcul : figée sous 24 h (compte connecté)'
        : today && today !== card.rarity
          ? `Figée le ${shortDate(card.rarityFrozenAt)} · aujourd'hui ${RARITY_LABELS[today].toLowerCase()}`
          : `Figée le ${shortDate(card.rarityFrozenAt)}`,
    },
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
