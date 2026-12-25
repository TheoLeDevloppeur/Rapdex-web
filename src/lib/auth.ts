import { useSyncExternalStore } from 'react'
import type { Session } from '@supabase/supabase-js'
import { accountsEnabled, getSupabase, SESSION_KEY } from './supabase'

/**
 * Compte RapDex : connexion avec Discord seulement (via Supabase).
 *
 * Le compte est optionnel : sans compte, la collection reste sur le téléphone comme avant.
 * Connecté, elle est sauvegardée et synchronisée entre tes appareils (voir sync.ts).
 *
 * Déroulé : le bouton envoie sur discord.com, Discord renvoie sur RapDex avec un code (?code=…),
 * le client Supabase l'échange contre une session, gardée dans le navigateur.
 * Attention iPhone : une appli installée sur l'écran d'accueil peut revenir de Discord dans Safari
 * au lieu de l'appli ; à tester sur un vrai iPhone.
 */

export type Account = {
  id: string
  /** Pseudo Discord affiché (nom d'affichage, sinon nom d'utilisateur). */
  name: string
  avatarUrl?: string
}

export type AuthState =
  /** Comptes désactivés (pas de projet Supabase configuré). */
  | { status: 'off' }
  | { status: 'loading' }
  /** `error` : la dernière connexion a échoué (refus sur Discord, lien expiré…). */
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

function accountOf(session: Pick<Session, 'user'>): Account {
  const meta = session.user.user_metadata ?? {}
  const name: string =
    meta.custom_claims?.global_name || meta.full_name || meta.name || meta.user_name || 'Joueur'
  return { id: session.user.id, name, avatarUrl: meta.avatar_url || meta.picture || undefined }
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

/** Erreur renvoyée par Discord ou Supabase dans l'adresse au retour (« ?error_description=… »). */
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
  // L'erreur du retour de Discord n'est montrée qu'une fois.
  let error = takeErrorFromUrl()
  const signedOut = () => {
    set({ status: 'signed-out', error })
    error = undefined
  }
  // Déjà connecté : affiché tout de suite, même hors ligne (sauf retour de Discord, peut-être un autre compte).
  const kept = error || new URL(location.href).searchParams.has('code') ? undefined : keptAccount()
  if (kept) set({ status: 'signed-in', account: kept })
  try {
    const client = await supabase
    client.auth.onAuthStateChange((event, session) => {
      const account = session ? accountOf(session) : event === 'SIGNED_OUT' ? undefined : keptAccount()
      if (account) set({ status: 'signed-in', account })
      else signedOut()
    })
    // La session gardée, ou celle qui arrive avec le code de Discord dans l'adresse.
    const { data } = await client.auth.getSession()
    if (!data.session && state.status === 'loading') signedOut()
  } catch {
    // Librairie pas chargée (hors ligne au premier lancement) : on reste sans compte pour cette fois.
    if (!kept) set({ status: 'signed-out' })
  }
}

/** Part sur Discord pour se connecter ; on revient ensuite sur le Profil (ou l'onglet Amis). */
export async function signInWithDiscord(back: 'profil' | 'amis' = 'profil') {
  const supabase = getSupabase()
  if (!supabase) return
  const client = await supabase
  const { error } = await client.auth.signInWithOAuth({
    provider: 'discord',
    options: { redirectTo: `${location.origin}${import.meta.env.BASE_URL}${back}` },
  })
  if (error) set({ status: 'signed-out', error: error.message })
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
