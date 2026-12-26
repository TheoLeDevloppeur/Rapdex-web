import { useState, type FormEvent, type InputHTMLAttributes } from 'react'
import {
  confirmEmail,
  createAccount,
  PASSWORD_MIN,
  PSEUDO_MAX,
  resetPassword,
  sendConfirmCode,
  sendResetCode,
  signInWithPassword,
} from '../lib/auth'
import { showToast } from '../lib/toast'

/**
 * login : e-mail et mot de passe ; signup : nouveau compte ; confirm : code reçu à l'inscription ;
 * forgot : demander un code ; reset : ce code et le nouveau mot de passe.
 */
type Step = 'login' | 'signup' | 'confirm' | 'forgot' | 'reset'

const TITLES: Record<Step, string> = {
  login: 'Se connecter',
  signup: 'Créer un compte',
  confirm: 'Vérifie ton e-mail',
  forgot: 'Mot de passe oublié',
  reset: 'Nouveau mot de passe',
}
const BUTTONS: Record<Step, string> = {
  login: 'Se connecter',
  signup: 'Créer mon compte',
  confirm: 'Valider',
  forgot: 'Recevoir un code',
  reset: 'Changer et me connecter',
}

function Field({ label, id, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; id: string }) {
  return (
    <div className="mail-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} required {...input} />
    </div>
  )
}

/** Compte avec e-mail et mot de passe. Les codes se recopient : un lien s'ouvrirait hors de l'appli installée. */
export function EmailSignIn({ first, onBack }: { first: 'login' | 'signup'; onBack: () => void }) {
  const [step, setStep] = useState<Step>(first)
  const [pseudo, setPseudo] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  function go(next: Step) {
    setStep(next)
    setError(undefined)
    setCode('')
    // Le mot de passe déjà tapé reste entre connexion et inscription, pas pour en choisir un nouveau.
    if (next === 'forgot' || next === 'reset') setPassword('')
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      // Connecté : l'écran disparaît tout seul (components/Layout.tsx).
      if (step === 'login') {
        if ((await signInWithPassword(email, password)) === 'to-confirm') {
          // L'écran d'abord : si l'envoi est refusé (trop tôt), le code déjà reçu peut servir.
          go('confirm')
          await sendConfirmCode(email)
        }
      } else if (step === 'signup') {
        if (!pseudo.trim()) throw new Error('Choisis un pseudo.')
        if ((await createAccount(email, password, pseudo)) === 'to-confirm') go('confirm')
      } else if (step === 'confirm') await confirmEmail(email, code)
      else if (step === 'forgot') {
        await sendResetCode(email)
        go('reset')
      } else {
        await resetPassword(email, code, password)
        showToast('Mot de passe changé.')
      }
    })
  }

  const again = () =>
    run(async () => {
      await (step === 'reset' ? sendResetCode(email) : sendConfirmCode(email))
      showToast('Nouveau code envoyé.')
    })

  const withCode = step === 'confirm' || step === 'reset'
  const withPassword = step === 'login' || step === 'signup' || step === 'reset'
  const newPassword = step !== 'login'

  return (
    <form className="mail-form" onSubmit={submit}>
      <button type="button" className="text-link mail-back" onClick={withCode || step === 'forgot' ? () => go('login') : onBack}>
        ‹ Retour
      </button>
      <h2 className="t-heading">{TITLES[step]}</h2>

      {withCode && (
        <p className="t-body-small">
          Si tout va bien, un code vient de partir à <b>{email}</b>. Regarde aussi dans les indésirables.
          {step === 'confirm' && ' Rien reçu ? Tu as peut-être déjà un compte avec cette adresse : connecte-toi.'}
        </p>
      )}
      {step === 'forgot' && <p className="t-body-small">On t'envoie un code pour en choisir un nouveau.</p>}

      {step === 'signup' && (
        <Field
          id="mail-pseudo"
          label="Pseudo, celui que voient tes amis"
          value={pseudo}
          onChange={(e) => setPseudo(e.target.value)}
          maxLength={PSEUDO_MAX}
          autoComplete="nickname"
          spellCheck={false}
        />
      )}
      {!withCode && (
        <Field
          id="mail-email"
          label="Adresse e-mail"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
        />
      )}
      {withCode && (
        <Field
          id="mail-code"
          label="Code reçu par e-mail"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          inputMode="numeric"
          autoComplete="one-time-code"
          minLength={6}
          maxLength={10}
        />
      )}
      {withPassword && (
        <>
          <Field
            key={newPassword ? 'new' : 'current'}
            id="mail-password"
            label={newPassword ? `Mot de passe, ${PASSWORD_MIN} caractères minimum` : 'Mot de passe'}
            type={shown ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={newPassword ? PASSWORD_MIN : undefined}
            maxLength={72}
            autoComplete={newPassword ? 'new-password' : 'current-password'}
          />
          <label className="mail-show">
            <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
            Afficher le mot de passe
          </label>
        </>
      )}

      {error && (
        <p className="t-body-small account-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? 'Un instant…' : BUTTONS[step]}
      </button>

      <div className="mail-links">
        {step === 'login' && (
          <>
            <button type="button" className="text-link" onClick={() => go('signup')}>
              Créer un compte
            </button>
            <button type="button" className="text-link" onClick={() => go('forgot')}>
              Mot de passe oublié
            </button>
          </>
        )}
        {step === 'signup' && (
          <button type="button" className="text-link" onClick={() => go('login')}>
            J'ai déjà un compte
          </button>
        )}
        {withCode && (
          <button type="button" className="text-link" disabled={busy} onClick={() => void again()}>
            Renvoyer un code
          </button>
        )}
      </div>
    </form>
  )
}
