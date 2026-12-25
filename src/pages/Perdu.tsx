import { Link, useRouteError } from 'react-router'

/** Adresse qui n'existe pas (lien mal copié). */
export function Introuvable() {
  return (
    <section className="screen">
      <h1 className="t-title">Page introuvable</h1>
      <p className="t-body">Cette adresse ne mène nulle part. Tes cartes, elles, sont toujours là.</p>
      <Link to="/" className="btn-primary">
        Voir ma collection
      </Link>
    </section>
  )
}

/** L'appli a planté : un message clair à la place de la page d'erreur technique du navigateur. */
export function Crash() {
  console.error(useRouteError())
  return (
    <div className="app">
      <section className="screen">
        <h1 className="t-title">Petit larsen</h1>
        <p className="t-body">RapDex a eu un problème. Rien n'est effacé : recharge la page pour reprendre.</p>
        <button type="button" className="btn-primary" onClick={() => location.assign(import.meta.env.BASE_URL)}>
          Recharger
        </button>
      </section>
    </div>
  )
}
