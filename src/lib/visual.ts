/**
 * Visuel généré à partir du nom : nom → nombre (hash) → couleurs, motif et mise en page.
 * Même nom = même visuel, toujours, sur tous les téléphones (aucune part de hasard).
 */

export const PATTERNS = ['halftone', 'rays', 'grooves', 'stripes', 'split', 'grid'] as const
export type Pattern = (typeof PATTERNS)[number]

export const LAYOUTS = ['giant', 'stack', 'vert'] as const
export type Layout = (typeof LAYOUTS)[number]

export type Visual = {
  /** Laquelle des 3 paires d'encres du genre (0, 1 ou 2). */
  ink: number
  pattern: Pattern
  layout: Layout
  /** Angle du motif, en degrés (rayures, coupe, rayons). */
  angle: number
  /** Point d'origine du motif (rayons, sillons, trame), en % de la zone de dessin. */
  originX: number
  originY: number
  /** Taille du motif : de 0 (serré) à 1 (large). */
  scale: number
}

/** « Angèle », « angele » et « ANGÈLE  » donnent le même visuel. */
export function normalizeName(name: string) {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Hash FNV-1a 32 bits : transforme un texte en un nombre entier, toujours le même pour le même texte. */
export function hashName(name: string): number {
  let hash = 0x811c9dc5
  for (const ch of normalizeName(name)) {
    hash ^= ch.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * Petit générateur de nombres « pseudo-aléatoires » démarré sur le hash (mulberry32) :
 * il donne une suite de nombres entre 0 et 1, toujours la même pour un même nom.
 */
function sequence(seed: number) {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <T>(list: readonly T[], r: number) => list[Math.floor(r * list.length)]

export function visualFor(name: string): Visual {
  const next = sequence(hashName(name))
  const ink = Math.floor(next() * 3)
  const pattern = pick(PATTERNS, next())
  let layout = pick(LAYOUTS, next())
  // Un nom trop long ne tient pas à la verticale : on l'empile.
  if (layout === 'vert' && name.length > 13) layout = 'stack'
  return {
    ink,
    pattern,
    layout,
    angle: Math.round(next() * 180) - 90,
    originX: Math.round(15 + next() * 70),
    originY: Math.round(10 + next() * 80),
    scale: next(),
  }
}
