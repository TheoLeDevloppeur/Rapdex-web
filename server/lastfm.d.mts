/** Types de server/lastfm.mjs (pour vite.config.ts). */
export type LastfmArtist = { name: string; mbid: string | null; listeners: number }

export function lastfmSearch(query: string, apiKey: string): Promise<LastfmArtist[]>

export function handleLastfm(url: URL, apiKey: string | undefined): Promise<{ status: number; body: unknown }>
