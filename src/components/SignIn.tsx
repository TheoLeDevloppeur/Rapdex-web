import { useEffect, useState, type ReactNode } from 'react'
import { PROVIDER_NAMES, PROVIDERS, signInWith, type Provider } from '../lib/auth'
import { enabledProviders } from '../lib/supabase'
import { EmailForm, type Step } from './EmailForm'
import { PrivacyLink } from './PrivacyLink'
import './SignIn.css'

const LOGOS: Record<Provider, ReactNode> = {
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
  discord: null,
}

const KEY = 'rapdex-connexions'

/** Google et Discord, s'ils sont activés dans Supabase : tels qu'à la dernière visite. */
function savedProviders(): Provider[] {
  const saved = localStorage.getItem(KEY)?.split(',')
  return saved ? PROVIDERS.filter((p) => saved.includes(p)) : [...PROVIDERS]
}

/** Se connecter ou créer un compte : e-mail et mot de passe, ou Google et Discord en dessous. */
export function SignIn({ back, error }: { back: '' | 'amis'; error?: string }) {
  const [step, setStep] = useState<Step>('login')
  const [providers, setProviders] = useState(savedProviders)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let gone = false
    enabledProviders()
      .then((enabled) => {
        if (gone) return
        const list = PROVIDERS.filter((p) => enabled[p])
        setProviders(list)
        localStorage.setItem(KEY, list.join())
      })
      .catch(() => {
        // Hors ligne : ceux de la dernière visite.
      })
    return () => {
      gone = true
    }
  }, [])

  // Un code à recopier ou un mot de passe oublié : rien d'autre à l'écran.
  if (step !== 'login' && step !== 'signup') return <EmailForm step={step} setStep={setStep} />

  return (
    <div className="sign-in">
      <div className="segmented sign-choice" role="radiogroup" aria-label="Se connecter ou créer un compte">
        {(['login', 'signup'] as const).map((value) => (
          <label key={value} className="segment">
            <input type="radio" name="sign-choice" checked={step === value} onChange={() => setStep(value)} />
            {value === 'signup' ? 'Créer un compte' : 'Se connecter'}
          </label>
        ))}
      </div>
      {/* key : un message d'erreur de la connexion ne reste pas affiché à l'inscription. */}
      <EmailForm key={step} step={step} setStep={setStep} />

      {providers.length > 0 && (
        <>
          <p className="sign-or">ou continuer avec</p>
          <div className="sign-others">
            {providers.map((provider) => (
              <button
                key={provider}
                type="button"
                className={`btn-sign-in ${provider}`}
                aria-label={`Continuer avec ${PROVIDER_NAMES[provider]}`}
                disabled={busy}
                onClick={() => {
                  setBusy(true)
                  void signInWith(provider, back).finally(() => setBusy(false))
                }}
              >
                {LOGOS[provider]}
                {PROVIDER_NAMES[provider]}
              </button>
            ))}
          </div>
        </>
      )}
      {error && (
        <p className="t-body-small account-error" role="alert">
          La connexion n'a pas marché : {error}
        </p>
      )}
      <PrivacyLink />
    </div>
  )
}
