import { useSyncExternalStore } from 'react'
import type { Session } from '@supabase/supabase-js'
import { accountsEnabled, getSupabase, SESSION_KEY } from './supabase'
import { showToast } from './toast'

/**
 * Compte RapDex : une adresse e-mail et un mot de passe, ou Google, ou Discord (via Supabase, qui garde les mots de
 * passe : RapDex ne les enregistre nulle part).
 *
 * Il faut un compte pour utiliser l'appli (voir components/Layout.tsx) : la collection est sauvegardée et synchronisée
 * entre tes appareils (voir sync.ts). Des cartes déjà sur le téléphone sans compte partent dans le premier qui s'y
 * connecte.
 *
 * Même adresse e-mail vérifiée sur deux services : Supabase les relie au même compte.
 *
 * Déroulé : le bouton envoie chez le service choisi, qui renvoie sur RapDex avec un code (?code=…),
 * le client Supabase l'échange contre une session, gardée dans le navigateur.
 * Attention iPhone : une appli installée sur l'écran d'accueil peut revenir de la connexion dans Safari
 * au lieu de l'appli ; à tester sur un vrai iPhone.
 */

export const PROVIDERS = ['google', 'discord'] as const
export type Provider = (typeof PROVIDERS)[number]
export const PROVIDER_NAMES: Record<Provider, string> = { google: 'Google', discord: 'Discord' }

export const PSEUDO_MAX = 30
/** Le même minimum est à régler dans Supabase (Authentication → Sign In / Providers → Email). */
export const PASSWORD_MIN = 8

export type Account = {
  id: string
  /** Ton pseudo, sinon celui de Discord, sinon ton prénom (Google). C'est ce que voient tes amis. */
  name: string
  avatarUrl?: string
  /** Pseudo choisi dans RapDex ; vide : pas choisi. */
  pseudo: string
  /** Services reliés à ce compte. */
  providers: Provider[]
  /** Compte avec e-mail et mot de passe. */
  withPassword: boolean
}

export type AuthState =
  /** Comptes désactivés (pas de projet Supabase configuré). */
  | { status: 'off' }
  | { status: 'loading' }
  /** `error` : la dernière connexion a échoué (autorisation refusée, lien expiré…). */
  | { status: 'signed-out'; error?: string }
  | { status: 'signed-in'; account: Account }

let state: AuthState = accountsEnabled ? { status: 'loading' } : { status: 'off' }
const listeners = new Set<() => void>()

function set(next: AuthState) {
  state = next
  listeners.forEach((l) => l())
}

export function getAuthState() {
  return state
}

export function subscribeAuth(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAuth(): AuthState {
  return useSyncExternalStore(subscribeAuth, getAuthState)
}

/**
 * Le nom affiché : même règle que my_profile (supabase/schema.sql). Google donne le nom complet : seul le prénom
 * est montré. Les infos de Discord passent avant (relier Google ne change pas un pseudo Discord).
 */
function accountOf({ user }: Pick<Session, 'user'>): Account {
  const linked = (user.app_metadata?.providers ?? []) as string[]
  const providers = PROVIDERS.filter((p) => linked.includes(p))
  const discord = user.identities?.find((i) => i.provider === 'discord')?.identity_data
  const mine = user.user_metadata ?? {}
  const from = discord ?? mine
  const full: string = from.custom_claims?.global_name || from.full_name || from.name || from.user_name || ''
  const pseudo: string = typeof mine.pseudo === 'string' ? mine.pseudo : ''
  const name = pseudo || (discord || providers.includes('discord') ? full : full.trim().split(/\s+/)[0]) || 'Joueur'
  const avatarUrl = from.avatar_url || from.picture || undefined
  return { id: user.id, name, avatarUrl, pseudo, providers, withPassword: linked.includes('email') }
}

/**
 * Le compte de la session gardée dans le navigateur. Hors ligne, une session de plus d'une heure ne peut pas être
 * renouvelée et la librairie répond « pas de session » : tu es pourtant toujours connecté. Une session vraiment
 * finie, elle, est effacée du navigateur.
 */
function keptAccount(): Account | undefined {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Pick<Session, 'user'> | null
    return session?.user?.id ? accountOf(session) : undefined
  } catch {
    return undefined
  }
}

/** Déconnecté : la copie des amis et de leurs cartes (social.ts) ne reste pas sur le téléphone. */
function forgetFriends() {
  for (const key of Object.keys(localStorage)) if (key.startsWith('rapdex-amis-')) localStorage.removeItem(key)
}

/** Erreur renvoyée par le service de connexion ou Supabase dans l'adresse au retour (« ?error_description=… »). */
function takeErrorFromUrl(): string | undefined {
  const url = new URL(location.href)
  const hash = new URLSearchParams(url.hash.slice(1))
  const error = url.searchParams.get('error_description') ?? hash.get('error_description')
  if (!error) return undefined
  const refused = (url.searchParams.get('error') ?? hash.get('error')) === 'access_denied'
  for (const key of ['error', 'error_code', 'error_description']) url.searchParams.delete(key)
  history.replaceState(history.state, '', url.pathname + url.search)
  return refused ? "tu as annulé l'autorisation." : error
}

/** Démarre le suivi de la session. Appelé une fois au lancement (main.tsx). */
export async function startAuth() {
  const supabase = getSupabase()
  if (!supabase) return
  // L'erreur du retour de connexion n'est montrée qu'une fois.
  let error = takeErrorFromUrl()
  const signedOut = () => {
    set({ status: 'signed-out', error })
    error = undefined
  }
  // Déjà connecté : affiché tout de suite, même hors ligne (sauf retour de connexion, peut-être un autre compte).
  const kept = error || new URL(location.href).searchParams.has('code') ? undefined : keptAccount()
  if (kept) set({ status: 'signed-in', account: kept })
  try {
    const client = await supabase
    client.auth.onAuthStateChange((event, session) => {
      const account = session ? accountOf(session) : event === 'SIGNED_OUT' ? undefined : keptAccount()
      if (account) set({ status: 'signed-in', account })
      else signedOut()
    })
    // La session gardée, ou celle qui arrive avec le code dans l'adresse.
    const { data } = await client.auth.getSession()
    if (!data.session && state.status === 'loading') signedOut()
  } catch {
    // Librairie pas chargée (hors ligne) : le compte gardé s'il y en a un, sinon l'écran de connexion.
    const account = keptAccount()
    set(account ? { status: 'signed-in', account } : { status: 'signed-out', error })
  }
}

const NO_NETWORK = 'vérifie ta connexion internet et réessaie.'

/** Part chez ce service pour se connecter ; on revient ensuite sur la Collection (ou l'onglet Amis). */
export async function signInWith(provider: Provider, back: '' | 'amis') {
  const supabase = getSupabase()
  if (!supabase) return
  const client = navigator.onLine ? await supabase.catch(() => undefined) : undefined
  if (!client) return set({ status: 'signed-out', error: NO_NETWORK })
  const { error } = await client.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: `${location.origin}${import.meta.env.BASE_URL}${back}`,
      // Plusieurs comptes Google sur le téléphone : on choisit lequel.
      queryParams: provider === 'google' ? { prompt: 'select_account' } : undefined,
    },
  })
  if (error) set({ status: 'signed-out', error: error.message })
}

// ---------- E-mail et mot de passe ----------
// Une erreur est toujours lancée avec un message prêt à afficher.

const MAIL_ERRORS: Record<string, string> = {
  invalid_credentials: 'E-mail ou mot de passe incorrect.',
  email_exists: 'Cette adresse a déjà un compte. Connecte-toi.',
  user_already_exists: 'Cette adresse a déjà un compte. Connecte-toi.',
  email_address_invalid: "Cette adresse e-mail n'est pas valide.",
  validation_failed: "Cette adresse e-mail n'est pas valide.",
  weak_password: `Mot de passe trop simple : ${PASSWORD_MIN} caractères minimum, évite les plus courants.`,
  otp_expired: 'Code faux ou trop vieux. Vérifie-le ou demandes-en un nouveau.',
  over_email_send_rate_limit: "Trop d'e-mails demandés. Attends un peu et réessaie.",
  over_request_rate_limit: "Trop d'essais. Attends quelques minutes et réessaie.",
  email_address_not_authorized: "RapDex n'arrive pas à envoyer d'e-mail pour l'instant. Essaie une autre connexion.",
  // L'e-mail n'est pas activé dans Supabase (voir README, « Comptes »).
  email_provider_disabled: "Les comptes par e-mail ne sont pas encore ouverts. Utilise Google ou Discord pour l'instant.",
  signup_disabled: 'Les inscriptions sont fermées pour le moment.',
}

type MailError = { code?: string; status?: number; name?: string }

function mailError({ code, status, name }: MailError): Error {
  if (name === 'AuthRetryableFetchError' && !status) return new Error(`Pas de réseau : ${NO_NETWORK}`)
  return new Error(MAIL_ERRORS[code ?? ''] ?? "Ça n'a pas marché. Réessaie dans un moment.")
}

async function mailClient() {
  const client = navigator.onLine ? await getSupabase()?.catch(() => undefined) : undefined
  if (!client) throw new Error(`Pas de réseau : ${NO_NETWORK}`)
  return client.auth
}

/** 'to-confirm' : l'adresse n'a pas encore été vérifiée, il faut un code. */
type Entry = 'signed-in' | 'to-confirm'

export async function signInWithPassword(email: string, password: string): Promise<Entry> {
  const { error } = await (await mailClient()).signInWithPassword({ email: email.trim(), password })
  if (error?.code === 'email_not_confirmed') return 'to-confirm'
  if (error) throw mailError(error)
  return 'signed-in'
}

/** Adresse déjà prise : Supabase ne le dit pas (pour ne pas révéler qui a un compte), et n'envoie pas de code. */
export async function createAccount(email: string, password: string, pseudo: string): Promise<Entry> {
  const { data, error } = await (
    await mailClient()
  ).signUp({ email: email.trim(), password, options: { data: { pseudo: pseudo.trim().slice(0, PSEUDO_MAX) } } })
  if (error) throw mailError(error)
  return data.session ? 'signed-in' : 'to-confirm'
}

export async function sendConfirmCode(email: string) {
  const { error } = await (await mailClient()).resend({ type: 'signup', email: email.trim() })
  if (error) throw mailError(error)
}

export async function confirmEmail(email: string, code: string) {
  const { error } = await (await mailClient()).verifyOtp({ type: 'signup', email: email.trim(), token: code })
  if (error) throw mailError(error)
}

export async function sendResetCode(email: string) {
  const { error } = await (await mailClient()).resetPasswordForEmail(email.trim())
  if (error) throw mailError(error)
}

/** Code reçu juste avant, puis nouveau mot de passe. Marche aussi pour en ajouter un à un compte Google ou Discord. */
export async function resetPassword(email: string, code: string, password: string) {
  const auth = await mailClient()
  const { error } = await auth.verifyOtp({ type: 'recovery', email: email.trim(), token: code })
  if (error) throw mailError(error)
  // Le code est bon, donc on est connecté : si la suite rate, l'écran a déjà changé, d'où le message en bas.
  const changed = await auth.updateUser({ password })
  if (changed.error && changed.error.code !== 'same_password') {
    showToast("Tu es connecté, mais le mot de passe n'a pas changé. Refais « Mot de passe oublié ».")
    throw mailError(changed.error)
  }
}

/** Change le pseudo ; vide : retour au nom du service de connexion. L'écran suit tout seul (onAuthStateChange). */
export async function savePseudo(pseudo: string) {
  const client = await getSupabase()
  if (!client) return
  const { error } = await client.auth.updateUser({ data: { pseudo: pseudo.trim().slice(0, PSEUDO_MAX) || null } })
  if (error) throw error
}

/** Déconnexion de ce téléphone seulement. Les cartes restent sur le téléphone. */
export async function signOut() {
  const supabase = getSupabase()
  if (!supabase) return
  const client = await supabase
  await client.auth.signOut({ scope: 'local' })
  forgetFriends()
}

/**
 * Supprime le compte et toutes les cartes sauvegardées sur le serveur (supabase/schema.sql,
 * fonction delete_my_account). Les cartes restent sur ce téléphone.
 */
export async function deleteAccount() {
  const supabase = getSupabase()
  if (!supabase) return
  const client = await supabase
  const { error } = await client.rpc('delete_my_account')
  if (error) throw error
  await client.auth.signOut({ scope: 'local' })
  forgetFriends()
}
