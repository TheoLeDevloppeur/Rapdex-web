import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Connexion à Supabase (comptes et sauvegarde des cartes, voir auth.ts et sync.ts).
 *
 * L'adresse du projet et sa clé publique (« anon » ou « publishable ») sont faites pour être dans le
 * site : la sécurité vient des règles de la base (supabase/schema.sql), pas du secret de la clé.
 * Ne jamais mettre ici la clé « service_role ».
 *
 * Sans ces deux variables, les comptes sont désactivés et l'appli marche comme avant, sans compte.
 * La librairie n'est chargée que si les comptes sont activés.
 */
const URL: string | undefined = import.meta.env.VITE_SUPABASE_URL || undefined
/** Clé publique : « publishable » (sb_publishable_…, récente) ou « anon » (ancienne) ; les deux noms marchent. */
const KEY: string | undefined =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || undefined

export const accountsEnabled = URL !== undefined && KEY !== undefined

/**
 * Appel direct d'une fonction publique de la base (liste des artistes, voir artists.ts), sans charger la librairie
 * Supabase : la recherche reste légère, même sans compte. null si Supabase n'est pas configuré.
 */
export async function callPublic<T>(fn: string, args: object, signal?: AbortSignal): Promise<T | null> {
  if (!accountsEnabled) return null
  const response = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: KEY!, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal,
  })
  if (!response.ok) throw new Error(`Supabase : ${response.status}`)
  return response.json() as Promise<T>
}

/** Les services de connexion activés dans Supabase : { discord: true, google: false… }. */
export async function enabledProviders(): Promise<Record<string, boolean>> {
  if (!accountsEnabled) return {}
  const response = await fetch(`${URL}/auth/v1/settings`, { headers: { apikey: KEY! }, signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error(`Supabase : ${response.status}`)
  return ((await response.json()) as { external?: Record<string, boolean> }).external ?? {}
}

/** Où la session est gardée dans le navigateur. */
export const SESSION_KEY = 'rapdex-session'

let client: Promise<SupabaseClient> | null = null

/** Le client Supabase (créé au premier appel), ou null si les comptes sont désactivés. */
export function getSupabase(): Promise<SupabaseClient> | null {
  if (!accountsEnabled) return null
  client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL!, KEY!, {
      auth: {
        // PKCE : le service de connexion renvoie un code (?code=…) que le client échange contre la session.
        flowType: 'pkce',
        detectSessionInUrl: true,
        persistSession: true,
        autoRefreshToken: true,
        storageKey: SESSION_KEY,
      },
    }),
  )
  // Librairie pas chargée (réseau coupé) : on pourra réessayer.
  client.catch(() => (client = null))
  return client
}
