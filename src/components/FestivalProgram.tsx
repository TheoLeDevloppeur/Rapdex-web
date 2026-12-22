import { useState, type CSSProperties, type ReactNode } from 'react'
import { artistsOf, EDITIONS, type Edition, type EditionArtist } from '../lib/editions'
import { EditionArt } from './Pack'
import './FestivalProgram.css'

/** Les boosters de festivals, sur l'écran d'ajout : un toucher ouvre le programme. */
export function EditionList({
  countIn,
  onOpen,
}: {
  /** Combien d'artistes déjà choisis dans ce booster. */
  countIn: (id: string) => number
  onOpen: (edition: Edition) => void
}) {
  return (
    <section className="editions" aria-labelledby="editions-title">
      <h2 id="editions-title" className="t-label">
        Boosters de festivals
      </h2>
      {EDITIONS.map((edition) => (
        <button
          key={edition.id}
          type="button"
          className="edition"
          style={{ '--pk': edition.color } as CSSProperties}
          onClick={() => onOpen(edition)}
        >
          <svg viewBox="0 0 48 66" aria-hidden="true">
            <path
              className="edition-foil"
              d="M3 5l3-3 3 3 3-3 3 3 3-3 3 3 3-3 3 3 3-3 3 3 3-3 3 3 3-3 3 3v56l-3 3-3-3-3 3-3-3-3 3-3-3-3 3-3-3-3 3-3-3-3 3-3-3-3 3-3-3z"
            />
            <path className="edition-print" d="M3 11h42v44H3z" />
            <svg className="edition-art" x="3" y="19" width="42" height="36" viewBox="0 0 240 190" preserveAspectRatio="none">
              <EditionArt decor={edition.decor} />
            </svg>
          </svg>
          <span>
            <strong>{edition.name}</strong>
            <small>
              {edition.place}, {edition.dates}
            </small>
            <small>
              {countIn(edition.id) > 0
                ? `Reprendre ta sélection : ${countIn(edition.id)} artiste${countIn(edition.id) > 1 ? 's' : ''}`
                : `${artistsOf(edition).length} artistes au programme`}
            </small>
          </span>
        </button>
      ))}
    </section>
  )
}

/** Le programme d'un festival : un jour à la fois, scène par scène. */
export function FestivalProgram({
  edition,
  isPicked,
  renderArtist,
}: {
  edition: Edition
  isPicked: (id: string) => boolean
  renderArtist: (artist: EditionArtist) => ReactNode
}) {
  const [index, setIndex] = useState(0)
  const day = edition.days[index]
  return (
    <section className="program" aria-label={`Programme : ${edition.name}`}>
      <div className="program-days" role="group" aria-label="Jour du festival">
        {edition.days.map((d, i) => {
          const picked = new Set(d.stages.flatMap((s) => s.artists.map((a) => a.id)).filter(isPicked)).size
          const [weekday, date] = d.name.split(' ')
          return (
            <button key={d.name} type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>
              <span className="visually-hidden">
                {d.name}
                {picked > 0 && `, ${picked} choisi${picked > 1 ? 's' : ''}`}
              </span>
              <span aria-hidden="true">
                {weekday.slice(0, 3)}. {date}
              </span>
              {picked > 0 && <b aria-hidden="true">{picked}</b>}
            </button>
          )
        })}
      </div>
      {day.stages.map((stage) => (
        <section key={stage.name} className="program-stage">
          {/* Festival dont on ne connaît pas les scènes : une seule liste par jour. */}
          {stage.name && <h2>{stage.name}</h2>}
          <ul className="results">{stage.artists.map(renderArtist)}</ul>
        </section>
      ))}
    </section>
  )
}
