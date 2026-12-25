import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type TouchEvent } from 'react'
import { dayOf, NOTE_MAX, PLACE_MAX, sortConcerts, type Concert } from '../lib/concerts'
import { haptic, prefersReducedMotion } from '../lib/motion'
import type { CollectionCard } from '../lib/useCards'
import { CardArt } from './Card'
import { ToastHost } from './Toast'
import './Carnet.css'

type Details = Omit<Concert, 'id'>

/** Page ouverte : un concert (son identifiant), le sommaire, ou la page blanche à la fin. */
export type CarnetPage = string
const SUMMARY = 'sommaire'
export const NEW_PAGE = 'nouveau'
/** En dessous, feuilleter suffit : pas de sommaire. */
const SUMMARY_FROM = 3

/**
 * Les étapes suivent la vraie fin des animations de Carnet.css : un téléphone lent les voit en entier.
 * Ce délai ne sert que de secours, si le navigateur ne les joue pas.
 */
const RESCUE_MS = 2500

/** « 2026-07-02 » → « 2 juillet 2026 » (à midi : pas de décalage de jour selon le fuseau). */
const formatDay = (day: string, month: 'long' | 'short' = 'long') =>
  new Date(`${day}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month, year: 'numeric' }).replace(/^1 /, '1er ')

const countLabel = (n: number) => `${n} concert${n > 1 ? 's' : ''}`

/** Le carnet fermé, posé sur la page de la carte. Un toucher l'ouvre. */
export function ClosedCarnet({ card, onOpen }: { card: CollectionCard; onOpen: () => void }) {
  const last = sortConcerts(card.concerts)[0]
  return (
    <button type="button" className="carnet-closed" style={tone(card)} onClick={onOpen}>
      <span className="mini-carnet" aria-hidden="true">
        <span className="mini-page" />
        <span className="mini-cover">
          <Polaroid card={card} />
        </span>
      </span>
      <span className="carnet-closed-text">
        <strong>Mon carnet</strong>
        <span>
          {countLabel(card.timesSeen)}
          {last?.date && ` · ${formatDay(last.date, 'short')}`}
        </span>
        {last?.place && <span>{last.place}</span>}
      </span>
      <span className="carnet-open-word">Ouvrir</span>
    </button>
  )
}

const tone = (card: CollectionCard) => ({ '--g': `var(--${card.rarity})` }) as CSSProperties

/** La photo de l'artiste (ou la tienne), scotchée dans l'album. */
function Polaroid({ card, name }: { card: CollectionCard; name?: string }) {
  return (
    <div className={`polaroid r-${card.rarity}`} aria-hidden="true">
      <CardArt artist={card} />
      {name && <span>{name}</span>}
    </div>
  )
}

/** Le mot le plus long du nom tient sur une ligne de la couverture. */
const coverNameSize = (name: string) => Math.min(76, 540 / Math.max(...name.split(/\s+/).map((word) => word.length)))

type Props = {
  card: CollectionCard
  /** Ouvrir sur la page blanche (« J'y étais encore »). */
  startNew: boolean
  /** Lieux déjà écrits dans ta collection, proposés pendant la saisie. */
  places: string[]
  /** Renvoie l'identifiant du concert ajouté ; undefined : raté (un message le dit). */
  onAdd: (details: Details) => Promise<string | undefined>
  /** false : raté, la page reste en écriture. */
  onSave: (concert: Concert) => Promise<boolean>
  onRemove: (concert: Concert) => Promise<boolean>
  onClose: () => void
}

/**
 * Le carnet de concerts d'une carte : un album souvenir (photo scotchée, billet, mot écrit à la main), en plein
 * écran sur téléphone. La couverture tourne à l'ouverture et se referme à la fin ; une page par concert,
 * le plus récent d'abord, et une page vide pour le suivant.
 * On tourne les pages en glissant le doigt, avec les flèches du bas ou celles du clavier.
 */
export function Carnet({ card, startNew, places, onAdd, onSave, onRemove, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [reduced] = useState(prefersReducedMotion)
  const [stage, setStage] = useState<'arriving' | 'open' | 'leaving'>(reduced ? 'open' : 'arriving')
  const concerts = sortConcerts(card.concerts)
  const pages: CarnetPage[] = [...(concerts.length >= SUMMARY_FROM ? [SUMMARY] : []), ...concerts.map((c) => c.id), NEW_PAGE]
  /** index : où l'on est si la page a disparu (concert retiré, ajout annulé) ou n'est pas encore arrivée. */
  const [at, setAt] = useState({ page: startNew ? NEW_PAGE : pages[0], index: startNew ? pages.length - 1 : 0 })
  const [editing, setEditing] = useState(false)
  const found = pages.indexOf(at.page)
  const current = found >= 0 ? found : Math.min(at.index, pages.length - 1)

  const arrived = useCallback(() => setStage((s) => (s === 'arriving' ? 'open' : s)), [])

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    // Le carnet lui-même prend le focus : pas de clavier qui surgit pendant l'ouverture.
    element?.focus()
    if (reduced) return
    const timer = setTimeout(arrived, RESCUE_MS)
    return () => clearTimeout(timer)
  }, [reduced, arrived])

  // La couverture se referme, le carnet repart, puis la fenêtre se ferme (le focus revient au bouton).
  useEffect(() => {
    if (stage !== 'leaving') return
    const timer = setTimeout(() => dialog.current?.close(), reduced ? 0 : RESCUE_MS)
    return () => clearTimeout(timer)
  }, [stage, reduced])

  function close() {
    if (stage === 'leaving') return
    haptic.light()
    setStage('leaving')
  }

  function goTo(index: number) {
    if (editing || stage !== 'open' || index < 0 || index >= pages.length || index === current) return
    haptic.selection()
    setAt({ page: pages[index], index })
  }

  // Glisser le doigt : une page. Un geste plutôt vertical fait défiler la page, comme d'habitude.
  const touch = useRef<{ x: number; y: number } | null>(null)
  function onTouchStart(e: TouchEvent) {
    const typing = (e.target as Element).closest('input, textarea')
    touch.current = e.touches.length === 1 && !typing ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
  }
  function onTouchEnd(e: TouchEvent) {
    if (!touch.current) return
    const dx = e.changedTouches[0].clientX - touch.current.x
    const dy = e.changedTouches[0].clientY - touch.current.y
    touch.current = null
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) goTo(current + (dx < 0 ? 1 : -1))
  }

  async function add(details: Details) {
    const id = await onAdd(details)
    if (id) setAt({ page: id, index: current })
  }

  function renderPage(page: CarnetPage, index: number): ReactNode {
    if (page === SUMMARY)
      return (
        <>
          <h3 className="page-title">Sommaire</h3>
          <ul className="contents">
            {concerts.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => goTo(pages.indexOf(c.id))}>
                  <span>{c.date ? formatDay(c.date, 'short') : 'Date inconnue'}</span>
                  <span className="contents-place">{c.place ?? 'Où ça ?'}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )
    if (page === NEW_PAGE)
      return (
        // Une page blanche neuve après chaque ajout
        <ConcertForm key={concerts.length} title="Encore un concert" submit="Ajouter" places={places} onSubmit={add} />
      )
    const concert = concerts.find((c) => c.id === page)
    if (!concert) return null
    if (editing && index === current)
      return (
        <ConcertForm
          title="Corriger la page"
          submit="Enregistrer"
          concert={concert}
          places={places}
          onSubmit={async (details) => {
            if (await onSave({ id: concert.id, ...details })) setEditing(false)
          }}
          onCancel={() => setEditing(false)}
          onRemove={
            concerts.length > 1
              ? async () => {
                  if (await onRemove(concert)) {
                    setEditing(false)
                    setAt({ page: concert.id, index: current })
                  }
                }
              : undefined
          }
        />
      )
    return (
      <>
        <div className="page-head">
          <button type="button" className="page-edit" onClick={() => setEditing(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 20l1-5L16 4l4 4L9 19z" />
            </svg>
            Modifier
          </button>
        </div>
        <Polaroid card={card} name={card.name} />
        <div className="ticket-souvenir">
          <small>Concert n° {concerts.length - concerts.indexOf(concert)}</small>
          <p className="page-date">{concert.date ? formatDay(concert.date) : 'Date inconnue'}</p>
          {concert.place && <p className="page-place">{concert.place}</p>}
        </div>
        {concert.note && <p className="page-note">{concert.note}</p>}
        {!concert.place && !concert.note && (
          <button type="button" className="page-empty" onClick={() => setEditing(true)}>
            C'était où ? Avec qui ? Écris ton souvenir ici…
          </button>
        )}
      </>
    )
  }

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      className={`carnet ${stage}`}
      style={tone(card)}
      aria-label={`Carnet de concerts : ${card.name}`}
      onCancel={(e) => {
        e.preventDefault()
        if (editing) setEditing(false)
        else close()
      }}
      // Aussi quand le navigateur ferme la fenêtre lui-même (deux fois Échap), sans animation.
      onClose={onClose}
      onKeyDown={(e) => {
        if ((e.target as Element).closest('input, textarea')) return
        if (e.key === 'ArrowRight') goTo(current + 1)
        if (e.key === 'ArrowLeft') goTo(current - 1)
      }}
    >
      <div className="carnet-table" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div
          className="book"
          onAnimationEnd={(e) => {
            if (e.animationName === 'book-in') {
              arrived()
              haptic.light()
            }
            if (e.animationName === 'book-out') dialog.current?.close()
          }}
        >
          <div className="book-end paper" />
          {pages.map((page, i) => (
            <div
              key={page}
              className={`leaf${i < current ? ' turned' : ''}${Math.abs(i - current) > 1 ? ' far' : ''}`}
              style={{ zIndex: pages.length - i }}
              inert={i !== current || stage !== 'open'}
            >
              <div className="leaf-front paper">{renderPage(page, i)}</div>
              <div className="leaf-back paper" aria-hidden="true" />
            </div>
          ))}
          <div className={`leaf album-cover${stage === 'open' ? ' turned' : ''}`} style={{ zIndex: pages.length + 1 }} aria-hidden="true">
            <div className="leaf-front">
              <Polaroid card={card} />
              <div className="cover-title">
                <strong style={{ fontSize: coverNameSize(card.name) }}>{card.name}</strong>
                <span>Mes souvenirs · {countLabel(card.timesSeen)}</span>
              </div>
            </div>
            <div className="leaf-back" />
          </div>
        </div>

        <button type="button" className="carnet-close" onClick={close}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
          Fermer
        </button>

        <div className="carnet-nav" inert={stage !== 'open'}>
          <TurnButton label="Page précédente" path="M15 5l-7 7 7 7" disabled={editing || current === 0} onClick={() => goTo(current - 1)} />
          <span className="t-label" aria-live="polite">
            <span className="visually-hidden">Page </span>
            {current + 1} / {pages.length}
          </span>
          <TurnButton
            label="Page suivante"
            path="M9 5l7 7-7 7"
            disabled={editing || current === pages.length - 1}
            onClick={() => goTo(current + 1)}
          />
        </div>
      </div>

      {/* Les messages (« Annuler ») passent aussi devant le carnet */}
      <ToastHost />
    </dialog>
  )
}

function TurnButton({ label, path, disabled, onClick }: { label: string; path: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className="turn" aria-label={label} disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
  )
}

type FormProps = {
  title: string
  submit: string
  /** Le concert à corriger ; absent : un concert de plus, aujourd'hui. */
  concert?: Concert
  places: string[]
  onSubmit: (details: Details) => Promise<void>
  onCancel?: () => void
  /** Absent : c'est le seul concert de la carte, il ne se retire pas. */
  onRemove?: () => Promise<void>
}

/** Une page en cours d'écriture : date, lieu, souvenir. */
function ConcertForm({ title, submit, concert, places, onSubmit, onCancel, onRemove }: FormProps) {
  const [today] = useState(() => dayOf(new Date()))

  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const text = (name: string) => String(data.get(name) ?? '').trim() || undefined
    void onSubmit({ date: text('date'), place: text('place'), note: text('note') })
  }

  const listId = `lieux-${concert?.id ?? NEW_PAGE}`
  return (
    <form className="page-form" onSubmit={send}>
      <h3 className="page-title">{title}</h3>
      <label>
        Date (vide si tu ne sais plus)
        <input type="date" name="date" max={today} defaultValue={concert ? concert.date : today} />
      </label>
      <label>
        Lieu
        <input
          type="text"
          name="place"
          list={listId}
          maxLength={PLACE_MAX}
          placeholder="Salle, festival, ville…"
          autoComplete="off"
          defaultValue={concert?.place}
        />
      </label>
      <datalist id={listId}>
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
          placeholder="Avec qui, quel morceau…"
          defaultValue={concert?.note}
        />
      </label>
      <div className="page-actions">
        <button type="submit" className="ink-button">
          {submit}
        </button>
        {onCancel && (
          <button type="button" className="ink-link" onClick={onCancel}>
            Annuler
          </button>
        )}
        {onRemove && (
          <button type="button" className="ink-link danger" onClick={() => void onRemove()}>
            Retirer
          </button>
        )}
      </div>
      <p className="page-private">Privé : tes amis ne voient ni le lieu ni le souvenir.</p>
    </form>
  )
}
