import { NavLink } from 'react-router'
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
        <li className="nav-last">
          <NavLink to="/profil" className={linkClass}>
            <IconProfil />
            Profil
          </NavLink>
        </li>
      </ul>
    </nav>
  )
}
