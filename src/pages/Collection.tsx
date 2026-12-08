import { Link } from 'react-router'

export function Collection() {
  return (
    <section className="screen">
      <header className="screen-head">
        <p className="t-label">Ta collection</p>
        <h1 className="t-counter">0 carte</h1>
      </header>
      <div className="placeholder">
        <p className="t-body">La grille de cartes arrive à l'étape 2.</p>
        {/* Lien provisoire pour tester l'écran Détail */}
        <Link to="/carte/demo" className="text-link">
          Voir une carte de démo
        </Link>
      </div>
    </section>
  )
}
