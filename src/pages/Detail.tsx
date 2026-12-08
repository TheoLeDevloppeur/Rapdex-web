import { Link, useParams } from 'react-router'

export function Detail() {
  const { id } = useParams()

  return (
    <section className="screen">
      <Link to="/" className="text-link">
        ← Collection
      </Link>
      <header className="screen-head">
        <p className="t-label">Carte</p>
        <h1 className="t-title">Détail</h1>
        <p className="t-mono">id : {id}</p>
      </header>
      <div className="placeholder">
        <p className="t-body">Le grand visuel et les infos de la carte arrivent à l'étape 5.</p>
      </div>
    </section>
  )
}
