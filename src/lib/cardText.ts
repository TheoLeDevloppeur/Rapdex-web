/** Textes communs au recto (Card.tsx) et au dos (CardBack.tsx) d'une carte. */

/** 47 → « 0047 » */
export const pad = (n: number) => String(n).padStart(4, '0')

/** « 2026-02-02T… » ou « 2026-02-02 » (à midi : pas de décalage de jour selon le fuseau) → « 02.02.2026 » */
export const shortDate = (iso: string) => {
  const d = new Date(iso.length === 10 ? `${iso}T12:00` : iso)
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`
}

/** Taille du nom en très grand, en cqi (--nfs-xl) : sur une ligne, ou sur deux si ça le grossit. Maximum pour chaque cas. */
export function bigNameSize(name: string, maxOneLine = 34, maxTwoLines = 22) {
  const words = name.trim().split(/\s+/)
  const fit = (letters: number, max: number) => Math.min(max, 88 / (letters * 0.52))
  const twoLines = words.slice(1).map((_, i) => {
    const lines = [words.slice(0, i + 1), words.slice(i + 1)]
    return fit(Math.max(...lines.map((line) => line.join(' ').length)), maxTwoLines)
  })
  return Math.max(fit(name.trim().length, maxOneLine), ...twoLines)
}
