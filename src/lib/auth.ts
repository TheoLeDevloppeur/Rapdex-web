import { useSyncExternalStore } from 'react'
import type { Session } from '@supabase/supabase-js'
import { accountsEnabled, getSupabase, SESSION_KEY } from './supabase'

/**
 * Compte RapDex : connexion avec Discord, Google ou Apple (via Supabase). Pas de mot de passe chez nous.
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

export const PROVIDERS = ['discord', 'google', 'apple'] as const
export type Provider = (typeof PROVIDERS)[number]
export const PROVIDER_NAMES: Record<Provider, string> = { discord: 'Discord', google: 'Google', apple: 'Apple' }

export const PSEUDO_MAX = 30

export type Account = {
  id: string
  /** Ton pseudo, sinon celui de Discord, sinon ton prénom (Google). C'est ce que voient tes amis. */
  name: string
  avatarUrl?: string
  /** Pseudo choisi dans RapDex ; vide : pas choisi. */
  pseudo: string
  /** Services reliés à ce compte. */
  providers: Provider[]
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
  const providers = PROVIDERS.filter((p) => ((user.app_metadata?.providers ?? []) as string[]).includes(p))
  const discord = user.identities?.find((i) => i.provider === 'discord')?.identity_data
  const mine = user.user_metadata ?? {}
  const from = discord ?? mine
  const full: string = from.custom_claims?.global_name || from.full_name || from.name || from.user_name || ''
  const pseudo: string = typeof mine.pseudo === 'string' ? mine.pseudo : ''
  const name = pseudo || (discord || providers.includes('discord') ? full : full.trim().split(/\s+/)[0]) || 'Joueur'
  return { id: user.id, name, avatarUrl: from.avatar_url || from.picture || undefined, pseudo, providers }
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
