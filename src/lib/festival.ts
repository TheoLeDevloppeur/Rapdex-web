import { useEffect, useState } from 'react'
import type { NewCard } from './db'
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
}

const isPick = (value: unknown): value is NewCard => {
  const p = value as Partial<NewCard> | null
  return !!p && typeof p.id === 'string' && typeof p.name === 'string' && GENRES.some((g) => g === p.genre)
}

function load(): Festival {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Festival> | null
    if (saved && Array.isArray(saved.picks)) {
      const edition = typeof saved.edition === 'string' ? saved.edition : undefined
      return { active: saved.active === true, edition, picks: saved.picks.filter(isPick) }
    }
  } catch {
    // Valeur abîmée : on repart d'une sélection vide.
  }
  return { active: false, picks: [] }
}

export function useFestival() {
  const [festival, setFestival] = useState(load)

  useEffect(() => {
    try {
      if (festival.active || festival.picks.length > 0) localStorage.setItem(KEY, JSON.stringify(festival))
      else localStorage.removeItem(KEY)
    } catch {
      // Stockage indisponible : la sélection vit le temps de la visite.
    }
  }, [festival])

  return {
    ...festival,
    has: (id: string) => festival.picks.some((p) => p.id === id),
    setActive: (active: boolean) => setFestival((f) => ({ ...f, active })),
    /** Ouvre le mode, avec le programme d'un festival ou sans (sélection libre). La sélection en cours reste. */
    open: (edition?: string) => setFestival((f) => ({ ...f, active: true, edition })),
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
