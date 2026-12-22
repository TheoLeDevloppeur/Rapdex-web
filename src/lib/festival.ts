import { useEffect, useState } from 'react'
import type { NewCard } from './db'
import { editionById } from './editions'
import { GENRES } from './genre'

/**
 * Mode festival : la sélection d'artistes en cours, gardée dans le navigateur (localStorage). On peut
 * fermer l'appli entre deux concerts et compléter la liste toute la journée.
 */
const KEY = 'rapdex-festival'

type Festival = {
  /** Le mode est ouvert sur l'écran d'ajout. On peut le quitter sans perdre sa sélection. */
  active: boolean
  /** Booster de festival ouvert (editions.ts) ; absent : sélection libre. */
  edition?: string
  /** Dans l'ordre où ils ont été touchés. */
  picks: NewCard[]
  /** Les sélections commencées ailleurs, une par booster ('' : sélection libre). */
  others: Record<string, NewCard[]>
}

const isPick = (value: unknown): value is NewCard => {
  const p = value as Partial<NewCard> | null
  return !!p && typeof p.id === 'string' && typeof p.name === 'string' && GENRES.some((g) => g === p.genre)
}

function load(): Festival {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Festival> | null
    if (saved && Array.isArray(saved.picks)) {
      // Booster retiré depuis : ses artistes restent, en sélection libre.
      const edition = editionById(saved.edition)?.id
      const others = Object.fromEntries(
        Object.entries(saved.others ?? {}).flatMap(([id, picks]) => (Array.isArray(picks) ? [[id, picks.filter(isPick)]] : [])),
      )
      return { active: saved.active === true, edition, picks: saved.picks.filter(isPick), others }
    }
  } catch {
    // Valeur abîmée : on repart d'une sélection vide.
  }
  return { active: false, picks: [], others: {} }
}

/** Passe à un autre booster (ou à la sélection libre) : la sélection en cours est mise de côté, l'autre revient. */
function switchTo(f: Festival, edition: string | undefined): Festival {
  if (edition === f.edition) return { ...f, active: true }
  const { [edition ?? '']: saved = [], ...others } = f.others
  // Sélection libre ouverte à l'écran, puis un booster : ce qui vient d'être choisi suit.
  if (f.active && !f.edition) {
    const isNew = (p: NewCard) => !saved.some((s) => s.id === p.id)
    return { active: true, edition, picks: [...saved, ...f.picks.filter(isNew)], others }
  }
  if (f.picks.length > 0) others[f.edition ?? ''] = f.picks
  return { active: true, edition, picks: saved, others }
}

export function useFestival() {
  const [festival, setFestival] = useState(load)

  useEffect(() => {
    try {
      if (festival.active || festival.picks.length > 0 || Object.keys(festival.others).length > 0)
        localStorage.setItem(KEY, JSON.stringify(festival))
      else localStorage.removeItem(KEY)
    } catch {
      // Stockage indisponible : la sélection vit le temps de la visite.
    }
  }, [festival])

  return {
    ...festival,
    has: (id: string) => festival.picks.some((p) => p.id === id),
    setActive: (active: boolean) => setFestival((f) => ({ ...f, active })),
    /** Combien d'artistes déjà choisis dans ce booster (sans lui : en sélection libre). */
    countIn: (edition?: string) =>
      (edition === festival.edition ? festival.picks : (festival.others[edition ?? ''] ?? [])).length,
    /** Ouvre le mode, avec le programme d'un festival ou sans (sélection libre). Chacun garde sa sélection. */
    open: (edition?: string) => setFestival((f) => switchTo(f, edition)),
    add: (pick: NewCard) =>
      setFestival((f) => (f.picks.some((p) => p.id === pick.id) ? f : { ...f, picks: [...f.picks, pick] })),
    /** Photo ou décès trouvés après coup. */
    complete: (id: string, info: Pick<NewCard, 'photo' | 'death'>) =>
      setFestival((f) => ({ ...f, picks: f.picks.map((p) => (p.id === id ? { ...p, ...info } : p)) })),
    remove: (id: string) => setFestival((f) => ({ ...f, picks: f.picks.filter((p) => p.id !== id) })),
    /** Remplace toute la sélection : vidée une fois les cartes ajoutées, rendue si l'ajout est annulé. */
    replace: (picks: NewCard[]) => setFestival((f) => ({ ...f, picks })),
  }
}
