import { Logo, TicketMark } from './Logo'
import './CardCover.css'

/** Dos des cartes à retourner : la même forme de billet que la face (cadre, encoches, perforation). */
export function CardCover() {
  return (
    <div className="cover">
      <div className="cover-in">
        <div className="cover-art">
          <TicketMark />
        </div>
        <div className="cover-perf" />
        <div className="cover-foot">
          <Logo />
          <span>Va les voir. Garde la carte.</span>
        </div>
      </div>
    </div>
  )
}
