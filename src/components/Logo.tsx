/**
 * Logo RapDex de la direction artistique : le ticket-carte.
 * Un billet de concert (encoches + perforation) au format d'une carte qu'on vient de piocher (penchée).
 * Règles de la DA : pas de contour, d'ombre, de dégradé ni d'étirement ; « DEX » en Volt seulement sur fond encre.
 */

/** Contour du billet (100 × 130) avec une encoche de chaque côté de la perforation (y = 80). */
export const TICKET_PATH =
  'M14 0H86A14 14 0 0 1 100 14V72A8 8 0 0 0 100 88V116A14 14 0 0 1 86 130H14A14 14 0 0 1 0 116V88A8 8 0 0 0 0 72V14A14 14 0 0 1 14 0Z'

/** Lettre R condensée façon Anton, en formes simples (pas de police : se dessine partout). */
export const R_PATH =
  'M22 14H38C46 14 50 18 50 26V30C50 35 48 38 44 39L50 58H41L36 41H31V58H22ZM31 21V34H37C40 34 41 32 41 29V26C41 23 40 21 37 21Z'

type MarkProps = {
  /** Version simplifiée sous 64 px : sans perforation ni lignes. */
  simple?: boolean
  className?: string
}

/** Le symbole seul. Couleur du billet : currentColor (Volt par défaut via CSS) ; détails en encre. */
export function TicketMark({ simple = false, className }: MarkProps) {
  return (
    <svg className={className ?? 'ticket-mark'} viewBox="-12 -8 124 146" aria-hidden="true">
      <g transform="rotate(-8 50 65)">
        <path d={TICKET_PATH} fill="currentColor" />
        <path d={R_PATH} fill="var(--mark-ink, #0b0b0f)" fillRule="evenodd" />
        {!simple && (
          <g fill="var(--mark-ink, #0b0b0f)">
            <path d="M14 80H86" stroke="var(--mark-ink, #0b0b0f)" strokeWidth="3.5" strokeDasharray="5 4.5" />
            <rect x="22" y="94" width="38" height="7" rx="3.5" />
            <rect x="22" y="107" width="56" height="7" rx="3.5" />
          </g>
        )}
      </g>
    </svg>
  )
}

/** Logo complet : symbole + « RAPDEX » en Anton, « DEX » en Volt (sur fond encre). */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={`logo${className ? ` ${className}` : ''}`}>
      <TicketMark />
      <span className="logo-word">
        RAP<span>DEX</span>
      </span>
    </span>
  )
}
