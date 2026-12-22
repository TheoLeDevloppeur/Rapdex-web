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

/**
 * Le dessin derrière la foule d'un booster de festival (240 x 190), en trois couches : le fond, la couleur du
 * festival, les touches claires.
 */
const ART: Record<Edition['decor'], [back: string, main: string, light: string]> = {
  flammes: [
    'M0 190V96c10 6 14 18 16 30C22 96 20 66 40 40c0 26 12 38 20 56C68 70 62 40 86 8c2 34 22 50 26 82 8-14 8-34 24-52 0 28 16 40 20 60 8-20 6-44 26-64 0 30 16 44 20 66 10-10 14-24 38-36V190z',
    'M0 190v-50c10 2 14 10 18 18 6-22 4-40 20-58 2 22 14 30 20 48 8-20 6-44 26-66 2 28 18 42 24 64 8-12 8-26 20-38 2 20 14 30 18 44 8-16 8-34 24-48 0 24 14 34 18 50 8-8 12-16 28-20v56z',
    'M0 190v-22c14 0 18 6 24 10 6-16 6-26 18-38 2 16 12 22 18 32 8-14 8-28 22-42 2 20 14 28 20 44 8-10 8-18 18-26 2 14 12 20 18 28 8-10 8-22 20-32 2 16 12 22 18 32 10-6 14-10 40-12v26z',
  ],
  // Coucher de soleil sur la côte : le halo, le soleil rayé, ses reflets
  soleil: [
    'M8 190a112 112 0 0 1 224 0z',
    'M42 144a78 66 0 0 1 156 0z M46 150h148l-6 11H52z M58 168h124l-12 10H70z',
    'M62 146h116v2H62z M80 164h80v2H80z',
  ],
  // La ville : deux rangées de tours, et des fenêtres allumées
  ville: [
    'M0 190V74h26V52h30v28h16V30h34v40h18V46h12V22h6v24h12v30h20V40h34v44h12V60h20v130z',
    'M0 190v-86h34v20h14V88h36v34h22v-22h30v26h16V82h38v36h14v-20h36v92z',
    'M56 98h7v7h-7z M69 98h7v7h-7z M56 112h7v7h-7z M160 92h7v7h-7z M174 92h7v7h-7z M174 106h7v7h-7z M10 114h7v7h-7z M114 108h7v7h-7z M214 108h7v7h-7z M80 42h6v6h-6z M92 54h6v6h-6z M182 52h6v6h-6z M194 64h6v6h-6z M36 64h6v6h-6z',
  ],
}

export function EditionArt({ decor }: { decor: Edition['decor'] }) {
  const [back, main, light] = ART[decor]
  return (
    <>
      <path className="art-back" d={back} />
      <path className="art-main" d={main} />
      <path className="art-light" d={light} />
    </>
  )
}

/**
 * Le paquet du mode festival : une scène, des projecteurs et la foule, dans un sachet brillant.
 * Booster d'un festival : son nom, son année et sa couleur (--pk).
 */
export function Pack({ label, edition }: { label: string; edition?: Edition }) {
  return (
    <div
      className={`pack${edition ? ` pack-edition pack-${edition.decor}` : ''}`}
      style={edition && ({ '--pk': edition.color } as CSSProperties)}
    >
      <div className="pack-crimp pack-top" />
      <div className="pack-rest">
        <div className="pack-body">
          <div className="pack-lights" />
          {edition && (
            <svg className="pack-art" viewBox="0 0 240 190" preserveAspectRatio="none">
              <EditionArt decor={edition.decor} />
            </svg>
          )}
          <Logo className="pack-logo" />
          {/* Un titre en plusieurs mots (« Golden Coast ») s'écrit un mot par ligne. */}
          <strong className={edition?.title.includes(' ') ? 'pack-words' : undefined}>
            {edition ? edition.title : 'Festival'}
          </strong>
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
