import { Link } from 'react-router'

/** Sous les boutons de connexion : on sait ce qui est gardé avant de créer un compte. */
export const PrivacyLink = () => (
  <Link to="/confidentialite" className="text-link">
    Ce que RapDex garde sur toi
  </Link>
)
