/**
 * Logo RapDex de la direction artistique : le ticket-carte.
 * Un billet de concert (encoches + perforation) au format d'une carte qu'on vient de piocher (penchée).
 * Mêmes formes que l'icône de l'app (public/icons/icon.svg), couleurs inversées :
 * l'icône est un billet encre sur fond Volt, dans l'app c'est un billet Volt sur fond encre.
 * Règles de la DA : pas de contour, d'ombre, de dégradé ni d'étirement ; « DEX » en Volt seulement sur fond encre.
 */

/** Contour du billet (100 × 140) avec une encoche de chaque côté de la perforation (y = 80). */
export const TICKET_PATH =
  'M17 0H83A17 17 0 0 1 100 17V68A12 12 0 0 0 100 92V123A17 17 0 0 1 83 140H17A17 17 0 0 1 0 123V92A12 12 0 0 0 0 68V17A17 17 0 0 1 17 0Z'

/** Lettre R condensée façon Anton, centrée en haut du billet (pas de police : se dessine partout). */
export const R_PATH =
  'M36 8H53C59.5 8 63 12.5 63 20.5V27C63 31.5 61.5 34 58.5 35C61.5 36 63 39 63 43V65H52V45C52 42.5 51 41 49.5 41H48V65H36ZM48 17V30H50.5C52.2 30 53 29 53 27.5V19.5C53 18 52.2 17 50.5 17Z'

/** Position x des 5 tirets de la perforation. */
const DASHES = [24, 35.5, 47, 58.5, 70]

type MarkProps = {
  /** Version simplifiée sous 64 px : sans perforation ni lignes. */
  simple?: boolean
  className?: string
}

/** Le symbole seul. Couleur du billet : currentColor (Volt via CSS) ; détails en encre (--mark-ink). */
export function TicketMark({ simple = false, className }: MarkProps) {
  return (
    <svg className={className ?? 'ticket-mark'} viewBox="-10 -7 120 154" aria-hidden="true">
      <g transform="rotate(-8 50 70)">
        <path d={TICKET_PATH} fill="currentColor" />
        <g fill="var(--mark-ink, #0b0b0f)">
          <path d={R_PATH} fillRule="evenodd" />
          {!simple && (
            <>
              {DASHES.map((x) => (
                <rect key={x} x={x} y="78" width="6.5" height="4" rx="0.5" />
              ))}
              <rect x="25" y="99" width="37" height="7" rx="3.5" />
              <rect x="25" y="113" width="55" height="7" rx="3.5" />
            </>
          )}
        </g>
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
