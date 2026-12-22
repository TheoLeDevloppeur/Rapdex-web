import ardentes2025 from '../data/festivals/ardentes-2025.json'
import type { Genre } from './genre'
import { fold } from './searchRanking'

/**
 * Les boosters de festivals : le programme d'une édition, préparé à l'avance par scripts/festivals.mjs
 * (artistes déjà vérifiés : sur Spotify, bon artiste en cas d'homonyme). On y touche ceux qu'on a vus.
 * Pour en ajouter un : voir « Boosters de festivals » dans le README.
 */
export type EditionArtist = { id: string; name: string; genre: Genre; spotifyId: string }

export type Edition = {
  id: string
  /** « Ardentes 2025 » */
  name: string
  /** Sur le paquet : « Ardentes », puis « 2025 ». */
  title: string
  year: string
  /** « du 3 au 6 juillet 2025 » */
  dates: string
  place: string
  /** Couleur du paquet. */
  color: string
  days: { name: string; stages: { name: string; artists: EditionArtist[] }[] }[]
}

export const EDITIONS = [ardentes2025] as Edition[]

export const editionById = (id: string | undefined) => EDITIONS.find((e) => e.id === id)

/** Tous les artistes d'une édition, une seule fois chacun (certains jouent deux jours). */
export function artistsOf(edition: Edition): EditionArtist[] {
  const all = edition.days.flatMap((d) => d.stages.flatMap((s) => s.artists))
  return [...new Map(all.map((a) => [a.id, a])).values()]
}

/** Les artistes du programme dont un mot du nom commence par ce qui est tapé (2 lettres au moins). */
export function searchEdition(edition: Edition, query: string): EditionArtist[] {
  const typed = fold(query.trim())
  if (typed.length < 2) return []
  return artistsOf(edition).filter((a) => {
    const name = fold(a.name)
    return name.startsWith(typed) || name.split(/[^a-z0-9]+/).some((word) => word.startsWith(typed))
  })
}
