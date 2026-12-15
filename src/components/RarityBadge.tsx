import type { ReactNode } from 'react'
import { RARITY_LABELS, type Rarity } from '../lib/rarity'

/** Une forme par rareté, pour ne jamais compter sur la couleur seule. */
const SHAPES: Record<Rarity, ReactNode> = {
  commune: <circle cx="12" cy="12" r="6" />,
  rare: <path d="M12 4l7 8-7 8-7-8z" />,
  epique: <path d="M12 4l8.5 15h-17z" />,
  legendaire: <path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z" />,
  // Couronne
  icone: <path d="M3 7.5l4.6 4L12 4l4.4 7.5 4.6-4L19 19H5z" />,
  // Infini
  eternel: (
    <path
      d="M12 12c-2-2.6-3.6-4-5.5-4a4 4 0 0 0 0 8c1.9 0 3.5-1.4 5.5-4s3.6-4 5.5-4a4 4 0 0 1 0 8c-1.9 0-3.5-1.4-5.5-4z"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
    />
  ),
}

export function RarityIcon({ rarity, className }: { rarity: Rarity; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {SHAPES[rarity]}
    </svg>
  )
}

/** « Icône + libellé » de rareté, affiché en bas de la carte. */
export function RarityBadge({ rarity }: { rarity: Rarity }) {
  return (
    <span className="rarity-badge">
      <RarityIcon rarity={rarity} />
      {RARITY_LABELS[rarity]}
    </span>
  )
}
