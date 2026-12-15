import { NavLink } from 'react-router'
import { useIncomingRequests } from '../lib/social'
import { Logo } from './Logo'

const svgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

function IconCollection() {
  return (
    <svg {...svgProps}>
      <rect x="3" y="3" width="7.5" height="10" rx="1.5" />
      <rect x="13.5" y="3" width="7.5" height="10" rx="1.5" />
      <rect x="3" y="16" width="7.5" height="5" rx="1.5" />
      <rect x="13.5" y="16" width="7.5" height="5" rx="1.5" />
    </svg>
  )
}

/** Index : un livre ouvert (toutes les cartes du jeu) */
function IconIndex() {
  return (
    <svg {...svgProps}>
      <path d="M12 6.5C10 5 7 4.5 3 5v14c4-.5 7 0 9 1.5 2-1.5 5-2 9-1.5V5c-4-.5-7 0-9 1.5z" />
      <path d="M12 6.5v14" />
    </svg>
  )
}

function IconPlus() {
  return (
    <svg {...svgProps} strokeWidth={2.75}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

/** Amis : deux personnes */
function IconAmis() {
  return (
    <svg {...svgProps}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" />
      <path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.4c2.1.8 3.5 2.8 3.5 5.6" />
    </svg>
  )
}

function IconProfil() {
  return (
    <svg {...svgProps}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
    </svg>
  )
}

const linkClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'nav-link active' : 'nav-link')

export function NavBar() {
  // Demandes d'ami reçues : pastille sur l'onglet Amis
  const requests = useIncomingRequests()
  return (
    <nav className="nav" aria-label="Navigation principale">
      {/* Logo : affiché seulement sur ordinateur, en haut de la barre latérale */}
      <NavLink to="/" className="nav-brand" aria-hidden="true" tabIndex={-1}>
        <Logo />
      </NavLink>
      <ul className="nav-list">
        <li>
          <NavLink to="/" end className={linkClass}>
            <IconCollection />
            Collection
          </NavLink>
        </li>
        <li>
          <NavLink to="/index" className={linkClass}>
            <IconIndex />
            Index
          </NavLink>
        </li>
        <li className="nav-add-item">
          <NavLink
            to="/ajouter"
            className={({ isActive }) => (isActive ? 'nav-add active' : 'nav-add')}
          >
            <IconPlus />
            {/* Caché sur mobile (bouton rond), écrit en toutes lettres sur ordinateur */}
            <span className="nav-add-label">Ajouter une carte</span>
          </NavLink>
        </li>
        <li>
          <NavLink
            to="/amis"
            className={linkClass}
            aria-label={requests > 0 ? `Amis, ${requests} ${requests > 1 ? "demandes d'ami" : "demande d'ami"}` : undefined}
          >
            <span className="nav-icon">
              <IconAmis />
              {requests > 0 && (
                <span className="nav-badge" aria-hidden="true">
                  {requests > 9 ? '9+' : requests}
                </span>
              )}
            </span>
            Amis
          </NavLink>
        </li>
        <li>
          <NavLink to="/profil" className={linkClass}>
            <IconProfil />
            Profil
          </NavLink>
        </li>
      </ul>
    </nav>
  )
}
