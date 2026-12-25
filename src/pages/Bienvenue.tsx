import { Logo } from '../components/Logo'
import { SignIn } from '../components/SignIn'
import { useAuth } from '../lib/auth'
import { pendingInvite } from '../lib/social'
import { useCards } from '../lib/useCards'
import './Bienvenue.css'

/** Sans compte, RapDex ne montre que cet écran (et la page de confidentialité), voir components/Layout.tsx. */
export function Bienvenue() {
  const auth = useAuth()
  const count = useCards()?.length ?? 0
  const invited = pendingInvite() !== null

  return (
    <section className="screen welcome" aria-busy={auth.status === 'loading'}>
      <Logo />
      <header className="screen-head">
        <h1 className="t-title">{invited ? "Un ami t'invite" : 'Tes concerts en cartes'}</h1>
        <p className="t-body">
          {invited
            ? "Connecte-toi pour lui envoyer ta demande d'ami et voir ses cartes."
            : 'Une carte pour chaque artiste que tu as vu sur scène.'}
        </p>
      </header>

      {auth.status === 'signed-out' ? (
        <div className="welcome-box">
          {count > 0 && (
            <p className="t-body welcome-kept">
              {count > 1 ? `Tes ${count} cartes sont toujours là.` : 'Ta carte est toujours là.'} Connecte-toi pour les
              retrouver.
            </p>
          )}
          <SignIn back={invited ? 'amis' : ''} error={auth.error} />
        </div>
      ) : (
        <p className="t-body-small">Connexion en cours…</p>
      )}
    </section>
  )
}
