import { useEffect, useRef, useState, type FormEvent } from 'react'
import { dayOf, NOTE_MAX, PLACE_MAX, sortConcerts, type Concert } from '../lib/concerts'
import './Concerts.css'

/** « 2026-07-02 » → « 2 juillet 2026 » (à midi : pas de décalage de jour selon le fuseau). */
const longDay = (day: string) =>
  new Date(`${day}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/^1 /, '1er ')

/** Le carnet d'une carte : ses concerts, le plus récent d'abord. Un toucher ouvre la fiche. */
export function ConcertList({ concerts, onOpen }: { concerts: Concert[]; onOpen: (concert: Concert) => void }) {
  return (
    <section className="concerts" aria-labelledby="concerts-title">
      <h2 id="concerts-title" className="t-label">
        Mes concerts · {concerts.length}
      </h2>
      <ul>
        {sortConcerts(concerts).map((c) => (
          <li key={c.id}>
            <button type="button" className="concert" onClick={() => onOpen(c)}>
              <span className="concert-text">
                <span className="concert-date">{c.date ? longDay(c.date) : 'Date inconnue'}</span>
                {c.place && <span className="concert-place">{c.place}</span>}
                {c.note && <span className="concert-note">{c.note}</span>}
                {!c.place && !c.note && <span className="concert-hint">Ajoute le lieu ou un souvenir</span>}
              </span>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 20l1-5L16 4l4 4L9 19z" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

type FormProps = {
  /** Le concert à corriger ; absent : un concert de plus. */
  concert?: Concert
  artist: string
  /** Lieux déjà écrits dans ta collection, proposés pendant la saisie. */
  places: string[]
  onSave: (details: Omit<Concert, 'id'>) => void
  /** Absent : c'est le seul concert de la carte, il ne se retire pas. */
  onRemove?: () => void
  onClose: () => void
}

/** La fiche d'un concert : date, lieu, souvenir. Ouverte dès qu'elle est affichée. */
export function ConcertForm({ concert, artist, places, onSave, onRemove, onClose }: FormProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  const [today] = useState(() => dayOf(new Date()))

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const text = (name: string) => String(data.get(name) ?? '').trim() || undefined
    onSave({ date: text('date'), place: text('place'), note: text('note') })
  }

  return (
    <dialog ref={dialog} className="confirm concert-form" aria-labelledby="concert-title" onClose={onClose}>
      <form onSubmit={submit}>
        <h2 id="concert-title" className="t-heading">
          {concert ? `${artist} en concert` : `${artist}, un concert de plus`}
        </h2>
        <label>
          Date
          <input type="date" name="date" max={today} defaultValue={concert ? concert.date : today} />
          <small>Tu ne sais plus ? Laisse vide.</small>
        </label>
        <label>
          Lieu
          <input
            type="text"
            name="place"
            list="concert-places"
            maxLength={PLACE_MAX}
            placeholder="Salle, festival, ville…"
            autoComplete="off"
            defaultValue={concert?.place}
          />
        </label>
        <datalist id="concert-places">
          {places.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
        <label>
          Souvenir
          <textarea
            name="note"
            rows={3}
            maxLength={NOTE_MAX}
            placeholder="Avec qui, quel morceau, quel moment…"
            defaultValue={concert?.note}
          />
          <small>Le lieu et le souvenir restent privés : tes amis ne les voient pas.</small>
        </label>
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="btn-primary">
            {concert ? 'Enregistrer' : 'Ajouter'}
          </button>
        </div>
        {onRemove && (
          <button type="button" className="text-link danger" onClick={onRemove}>
            Retirer ce concert
          </button>
        )}
      </form>
    </dialog>
  )
}
