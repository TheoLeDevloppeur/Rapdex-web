/**
 * La version d'une carte : plus tu revois l'artiste en concert, plus sa photo prend de place (habillage : Card.css).
 * Rien n'est enregistré : elle se déduit du nombre de concerts, donc un concert annulé la reprend.
 */
export type Version = {
  level: 1 | 2 | 3
  /** Nombre de concerts qu'il faut. */
  at: number
  name: string
}

export const VERSIONS: Version[] = [
  { level: 1, at: 3, name: 'Grand format' },
  { level: 2, at: 5, name: 'Full art' },
  { level: 3, at: 10, name: 'Collector' },
]

/** La version de la carte, ou rien avant 3 concerts. */
export const versionOf = (timesSeen: number): Version | undefined => VERSIONS.findLast((v) => timesSeen >= v.at)

/** La prochaine version à gagner, ou rien quand la carte a la plus belle. */
export const nextVersion = (timesSeen: number): Version | undefined => VERSIONS.find((v) => timesSeen < v.at)

/** La version gagnée à ce concert précis, ou rien. */
export const versionWonAt = (timesSeen: number): Version | undefined => VERSIONS.find((v) => v.at === timesSeen)
