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

/** Le paquet du mode festival : une scène, des projecteurs et la foule, dans un sachet brillant. */
export function Pack({ label }: { label: string }) {
  return (
    <div className="pack">
      <div className="pack-crimp pack-top" />
      <div className="pack-rest">
        <div className="pack-body">
          <div className="pack-lights" />
          <Logo className="pack-logo" />
          <strong>Festival</strong>
          <TicketMark />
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
