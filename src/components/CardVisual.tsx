import { useId, type ReactNode } from 'react'
import type { Visual } from '../lib/visual'

/**
 * Le motif de la carte, dessiné en SVG à partir du visuel calculé sur le nom.
 * Il est tracé dans la couleur de la rareté (currentColor) sur le fond sombre de l'image (voir Card.css).
 * La zone fait 100 × 100 unités, recadrée pour remplir la place disponible.
 */
export function CardVisual({ visual }: { visual: Visual }) {
  // Identifiant unique pour les motifs SVG répétés (plusieurs cartes sur la même page).
  const id = `v${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <svg className="card-visual" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {drawPattern(visual, id)}
    </svg>
  )
}

function drawPattern({ pattern, angle, originX: ox, originY: oy, scale }: Visual, id: string): ReactNode {
  switch (pattern) {
    // Trame de points qui grossissent près du point d'origine
    case 'halftone': {
      const step = 5 + scale * 3
      const dots: ReactNode[] = []
      for (let y = step / 2; y < 100; y += step) {
        for (let x = step / 2; x < 100; x += step) {
          const distance = Math.hypot(x - ox, y - oy)
          const r = (step / 2) * Math.max(0, 1 - distance / 110)
          if (r > 0.3) dots.push(<circle key={`${x}-${y}`} cx={x} cy={y} r={r.toFixed(2)} />)
        }
      }
      return (
        <g fill="currentColor" opacity={0.6}>
          {dots}
        </g>
      )
    }

    // Rayons qui partent du point d'origine, comme des projecteurs
    case 'rays': {
      const count = 14 + Math.round(scale * 12)
      const width = (Math.PI * 2) / count / 2.4
      const R = 220
      const start = (angle * Math.PI) / 180
      return (
        <g fill="currentColor" opacity={0.3}>
          {Array.from({ length: count }, (_, i) => {
            const a = start + (i * Math.PI * 2) / count
            const p1 = `${ox + R * Math.cos(a - width)},${oy + R * Math.sin(a - width)}`
            const p2 = `${ox + R * Math.cos(a + width)},${oy + R * Math.sin(a + width)}`
            return <polygon key={i} points={`${ox},${oy} ${p1} ${p2}`} />
          })}
        </g>
      )
    }

    // Sillons de vinyle autour du point d'origine
    case 'grooves': {
      const gap = 3.5 + scale * 3
      const rings: ReactNode[] = []
      for (let r = gap; r < 150; r += gap) rings.push(<circle key={r} cx={ox} cy={oy} r={r.toFixed(2)} />)
      return (
        <g fill="none" stroke="currentColor" strokeWidth={1.1} opacity={0.34}>
          {rings}
        </g>
      )
    }

    // Rayures en biais
    case 'stripes': {
      const size = 8 + scale * 10
      return (
        <>
          <defs>
            <pattern id={id} width={size} height={size} patternUnits="userSpaceOnUse" patternTransform={`rotate(${angle})`}>
              <rect width={size * 0.14} height={size} fill="currentColor" />
            </pattern>
          </defs>
          <rect width="100" height="100" fill={`url(#${id})`} opacity={0.3} />
        </>
      )
    }

    // Coupe en deux le long d'une diagonale
    case 'split':
      return (
        <rect
          x={ox - 200}
          y={oy - 200}
          width="400"
          height="200"
          fill="currentColor"
          opacity={0.26}
          transform={`rotate(${angle} ${ox} ${oy})`}
        />
      )

    // Quadrillage légèrement penché
    case 'grid': {
      const size = 10 + scale * 8
      return (
        <>
          <defs>
            <pattern id={id} width={size} height={size} patternUnits="userSpaceOnUse" patternTransform={`rotate(${angle / 6})`}>
              <path d={`M${size} 0H0V${size}`} fill="none" stroke="currentColor" strokeWidth={0.9} />
            </pattern>
          </defs>
          <rect x="-20" y="-20" width="140" height="140" fill={`url(#${id})`} opacity={0.3} />
        </>
      )
    }
  }
}
