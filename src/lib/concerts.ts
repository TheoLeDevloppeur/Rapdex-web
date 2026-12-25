/**
 * Le carnet : la liste des concerts d'une carte. « Vu 3× », c'est simplement la longueur de cette liste.
 * Tout est facultatif sauf l'identifiant : on peut ne plus savoir quand ni où.
 */
export type Concert = {
  /** Unique dans la carte (« 1 », « 2 »… pour les concerts comptés avant le carnet). */
  id: string
  /** Jour du concert (« 2026-07-02 »). Absent : on ne sait plus. */
  date?: string
  /** Salle, festival, ville… */
  place?: string
  /** Ton souvenir. Ni la note ni le lieu ne sont montrés à tes amis. */
  note?: string
}

export const PLACE_MAX = 80
export const NOTE_MAX = 500

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => n.toString(16).padStart(2, '0')).join('')

/** Le jour (sur ce téléphone) d'une date et heure : « 2026-07-02 ». */
export function dayOf(at: Date | string) {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const newConcert = (details: Omit<Concert, 'id'>): Concert => ({ id: newId(), ...details })

/**
 * Carte d'avant le carnet : elle ne gardait que le nombre de concerts, et les jours du premier et des deux
 * derniers ajouts. Même numérotation que dans supabase/schema.sql (concerts_from_count).
 */
export function concertsFromCount(count: number, first: string, last: string, previous?: string): Concert[] {
  const list: Concert[] = Array.from({ length: count }, (_, i) => ({ id: String(i + 1) }))
  if (count > 2 && previous) list[count - 2].date = dayOf(previous)
  if (count > 1) list[count - 1].date = dayOf(last)
  list[0].date = dayOf(first)
  return list
}

/** Le plus récent d'abord ; ceux sans date à la fin. */
export const sortConcerts = (concerts: Concert[]) =>
  [...concerts].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))

/** Deux listes de la même carte (deux téléphones) : même identifiant ou même jour = même concert. */
export function mergeConcerts(mine: Concert[], theirs: Concert[]): Concert[] {
  const merged = [...mine]
  for (const other of theirs) {
    const i = merged.findIndex((c) => c.id === other.id || (c.date !== undefined && c.date === other.date))
    if (i < 0) merged.push(other)
    else merged[i] = { ...other, ...merged[i] }
  }
  return merged
}
