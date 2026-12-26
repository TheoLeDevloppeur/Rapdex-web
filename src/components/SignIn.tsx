import { useEffect, useState, type ReactNode } from 'react'
import { PROVIDER_NAMES, PROVIDERS, signInWith, type Provider } from '../lib/auth'
import { enabledProviders } from '../lib/supabase'
import { EmailSignIn } from './EmailSignIn'
import { PrivacyLink } from './PrivacyLink'
import './SignIn.css'

const LOGOS: Record<Provider, ReactNode> = {
  discord: null,
  // Logo officiel de Google, dans ses quatre couleurs (demandé par ses règles de marque)
  google: (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  ),
  apple: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  ),
}

const KEY = 'rapdex-connexions'

/** Les boutons possibles, dans l'ordre. */
const WAYS = [...PROVIDERS, 'email'] as const
type Way = (typeof WAYS)[number]

/** Les connexions activées dans Supabase, telles qu'à la dernière visite. Au moins Discord. */
function savedWays(): Way[] {
  const saved = localStorage.getItem(KEY)?.split(',') ?? []
  const known = WAYS.filter((w) => saved.includes(w))
  return known.length > 0 ? known : ['discord']
}

/**
 * Les boutons de connexion. Seulement les services activés dans Supabase (Authentication → Sign In / Providers) :
 * en activer un là-bas suffit pour que son bouton apparaisse ici.
 */
export function SignIn({ back, error }: { back: '' | 'amis'; error?: string }) {
  const [ways, setWays] = useState(savedWays)
  const [byMail, setByMail] = useState(false)
  // Avec Discord, Google ou Apple, les deux font la même chose : le compte est créé s'il n'existe pas.
  const [isNew, setIsNew] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let gone = false
    enabledProviders()
      .then((enabled) => {
        const list = WAYS.filter((w) => enabled[w])
        if (gone || list.length === 0) return
        setWays(list)
        localStorage.setItem(KEY, list.join())
      })
      .catch(() => {
        // Hors ligne : ceux de la dernière visite.
      })
    return () => {
      gone = true
    }
  }, [])

  if (byMail) return <EmailSignIn first={isNew ? 'signup' : 'login'} onBack={() => setByMail(false)} />

  const verb = isNew ? "S'inscrire" : 'Se connecter'

  return (
    <div className="sign-in">
      {error && <p className="t-body-small account-error">La connexion n'a pas marché : {error}</p>}
      <div className="segmented sign-choice" role="radiogroup" aria-label="Se connecter ou créer un compte">
        {[false, true].map((value) => (
          <label key={String(value)} className="segment">
            <input type="radio" name="sign-choice" checked={isNew === value} onChange={() => setIsNew(value)} />
            {value ? 'Créer un compte' : 'Se connecter'}
          </label>
        ))}
      </div>
      {PROVIDERS.filter((p) => ways.includes(p)).map((provider) => (
        <button
          key={provider}
          type="button"
          className={`btn-sign-in ${provider}`}
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void signInWith(provider, back).finally(() => setBusy(false))
          }}
        >
          {LOGOS[provider]}
          {verb} avec {PROVIDER_NAMES[provider]}
        </button>
      ))}
      {ways.includes('email') && (
        <button type="button" className="btn-sign-in email" onClick={() => setByMail(true)}>
          {verb} avec un e-mail
        </button>
      )}
      <p className="t-body-small">
        {isNew
          ? 'Ton compte est créé tout de suite, et tes cartes y sont sauvegardées.'
          : "Reprends la même connexion que d'habitude pour retrouver tes cartes."}
      </p>
      <PrivacyLink />
    </div>
  )
}
