import type { CSSProperties } from 'react'
import type { Edition } from '../lib/editions'
import { Logo, TicketMark } from './Logo'
import './Pack.css'

type Arms = 'none' | 'left' | 'right' | 'both'

/** Une silhouette du public : tête, épaules, bras levés. x, y : centre de la tête ; s : taille. */
function Fan({ x, y, s, arms }: { x: number; y: number; s: number; arms: Arms }) {
  const arm = (side: -1 | 1, reach: number) => (
    <path
      className="pack-arm"
      strokeWidth={7 * s}
      d={`M${x + side * 12 * s} ${y + 20 * s}L${x + side * 17 * s} ${y - 6 * s}L${x + side * 13 * s} ${y - reach * s}`}
    />
  )
  return (
    <>
      <circle cx={x} cy={y} r={8 * s} />
      <rect x={x - 15 * s} y={y + 6.5 * s} width={30 * s} height={90} rx={11 * s} />
      {(arms === 'left' || arms === 'both') && arm(-1, 26)}
      {(arms === 'right' || arms === 'both') && arm(1, 30)}
    </>
  )
}

const BACK_ROW: [x: number, y: number, arms: Arms][] = [
  [8, 44, 'left'],
  [38, 48, 'right'],
  [66, 52, 'none'],
  [92, 44, 'both'],
  [122, 48, 'none'],
  [150, 52, 'left'],
  [180, 44, 'right'],
  [208, 48, 'none'],
  [234, 52, 'left'],
]

const FRONT_ROW: [x: number, y: number, arms: Arms][] = [
  [-2, 68, 'none'],
  [30, 74, 'right'],
  [62, 68, 'left'],
  [98, 74, 'none'],
  [134, 68, 'both'],
  [172, 74, 'none'],
  [204, 68, 'left'],
  [240, 74, 'right'],
]

/** Flammes derrière la foule (booster d'un festival) : trois couches, de la plus haute à la plus claire. */
const FLAMES = [
  'M0 190V96c10 6 14 18 16 30C22 96 20 66 40 40c0 26 12 38 20 56C68 70 62 40 86 8c2 34 22 50 26 82 8-14 8-34 24-52 0 28 16 40 20 60 8-20 6-44 26-64 0 30 16 44 20 66 10-10 14-24 38-36V190z',
  'M0 190v-50c10 2 14 10 18 18 6-22 4-40 20-58 2 22 14 30 20 48 8-20 6-44 26-66 2 28 18 42 24 64 8-12 8-26 20-38 2 20 14 30 18 44 8-16 8-34 24-48 0 24 14 34 18 50 8-8 12-16 28-20v56z',
  'M0 190v-22c14 0 18 6 24 10 6-16 6-26 18-38 2 16 12 22 18 32 8-14 8-28 22-42 2 20 14 28 20 44 8-10 8-18 18-26 2 14 12 20 18 28 8-10 8-22 20-32 2 16 12 22 18 32 10-6 14-10 40-12v26z',
]

/**
 * Le paquet du mode festival : une scène, des projecteurs et la foule, dans un sachet brillant.
 * Booster d'un festival : son nom, son année et sa couleur (--pk).
 */
export function Pack({ label, edition }: { label: string; edition?: Edition }) {
  return (
    <div
      className={`pack${edition ? ' pack-edition' : ''}`}
      style={edition && ({ '--pk': edition.color } as CSSProperties)}
    >
      <div className="pack-crimp pack-top" />
      <div className="pack-rest">
        <div className="pack-body">
          <div className="pack-lights" />
          {edition && (
            <svg className="pack-flames" viewBox="0 0 240 190" preserveAspectRatio="none">
              {FLAMES.map((d) => (
                <path key={d} d={d} />
              ))}
            </svg>
          )}
          <Logo className="pack-logo" />
          <strong>{edition ? edition.title : 'Festival'}</strong>
          {edition ? <b className="pack-year">{edition.year}</b> : <TicketMark />}
          <svg className="pack-crowd" viewBox="0 0 240 124" preserveAspectRatio="xMidYMax slice">
            <g className="pack-far">
              {BACK_ROW.map(([x, y, arms]) => (
                <Fan key={x} x={x} y={y} s={0.72} arms={arms} />
              ))}
            </g>
            <g className="pack-near">
              {FRONT_ROW.map(([x, y, arms]) => (
                <Fan key={x} x={x} y={y} s={1} arms={arms} />
              ))}
              <rect y="92" width="240" height="32" />
            </g>
          </svg>
          <span className="pack-count">{label}</span>
          <div className="pack-foil" />
        </div>
        <div className="pack-crimp pack-bottom" />
      </div>
    </div>
  )
}
