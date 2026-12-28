/**
 * The notes on the picture (FLW-8). A press opens one at the side. With a mouse a note is pulled to a step or to a free place, and with the
 * keyboard Alt and an arrow move it: whoever cannot do either chooses the place at the side.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, MessageSquare, TriangleAlert } from 'lucide-react'
import type { NoteColour, PackageNote } from '@nexgile/agent-spec/schema'
import { formatDay, formatNumber } from '../../format'
import type { Arrangement, Box, Point } from '../canvas/arrange'
import { scrollSpeed } from '../canvas/pull'
import { pixel, rem } from '../canvas/view-model'
import { CARD_OF_NOTE as CARD, colourOf, droppedAt, type PictureWithNotes, type PlacedNote, type PlaceOnPicture } from './model'

/** A tint of each colour on the surface of a card, so that the words on it are as easy to read in the dark. */
export const PAPER: Readonly<Record<NoteColour, string>> = {
  yellow: 'border-[color:color-mix(in_srgb,var(--info-raw)_55%,var(--surface-raised))] bg-[color-mix(in_srgb,var(--info-raw)_20%,var(--surface-raised))]',
  green: 'border-[color:color-mix(in_srgb,var(--success-raw)_50%,var(--surface-raised))] bg-[color-mix(in_srgb,var(--success-raw)_16%,var(--surface-raised))]',
  blue: 'border-[color:color-mix(in_srgb,var(--kind-unclear)_50%,var(--surface-raised))] bg-[color-mix(in_srgb,var(--kind-unclear)_14%,var(--surface-raised))]',
  red: 'border-[color:color-mix(in_srgb,var(--destructive-raw)_50%,var(--surface-raised))] bg-[color-mix(in_srgb,var(--destructive-raw)_13%,var(--surface-raised))]',
  grey: 'border-[color:var(--border-control)] bg-[color-mix(in_srgb,var(--fg-base)_9%,var(--surface-raised))]',
}

export interface NotesOnPicture {
  /** The note whose page is open. */
  open: string | null
  onOpen(id: string): void
  /** Null: the person only reads. */
  onMove: ((note: PackageNote, at: PlaceOnPicture) => void) | null
  onRemove: ((note: PackageNote) => void) | null
  /** The note that is being written, which is in no file yet. */
  isNew(note: PackageNote): boolean
}

/** Below a hand that does not want to move anything. */
const STILL = 4
/** What one press of Alt and an arrow moves, and with Shift. */
const [STEP, WIDE_STEP] = [16, 64]
const WAYS: Readonly<Record<string, Point>> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } }

const place = ({ x, y, width, height }: Box) => ({ left: rem(x), top: rem(y), width: rem(width), height: rem(height) })

interface CardProps {
  placed: PlacedNote
  arrangement: Arrangement
  zoom: number
  room: RefObject<HTMLElement | null>
  isOpen: boolean
  isNew: boolean
  isStop: boolean
  onFocus(id: string): void
  onOpen(id: string): void
  onMove: NotesOnPicture['onMove']
  /** The step under the note that somebody pulls. */
  onOver(step: Box | null): void
}

const NoteCard = memo(function NoteCard({ placed, arrangement, zoom, room, isOpen, isNew, isStop, onFocus, onOpen, onMove, onOver }: CardProps) {
  const { t } = useTranslation()
  const { note, words, lines, isGone } = placed
  const card = useRef<HTMLButtonElement>(null)
  /** Ends the pull that is going on, without any change. */
  const stop = useRef<(() => void) | null>(null)
  /** The click after a pull is none. */
  const isPulled = useRef(false)
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    isPulled.current = false
    if (!onMove || isNew || event.pointerType !== 'mouse' || event.button !== 0) return
    const element = event.currentTarget
    const sheet = element.offsetParent!
    const size = zoom * pixel()
    const on = (x: number, y: number): Point => {
      const { left, top } = sheet.getBoundingClientRect()
      return { x: (x - left) / size, y: (y - top) / size }
    }
    const from = { x: event.clientX, y: event.clientY }
    const first = on(from.x, from.y)
    const held = { x: first.x - placed.x, y: first.y - placed.y }
    let pointer = from
    let frame = 0
    let last = 0
    const corner = (): Point => {
      const at = on(pointer.x, pointer.y)
      return { x: at.x - held.x, y: at.y - held.y }
    }
    const draw = (at: number) => {
      frame = requestAnimationFrame(draw)
      const box = room.current
      const seconds = Math.min(at - (last || at), 50) / 1_000
      last = at
      if (box) {
        const { left, top } = box.getBoundingClientRect()
        const by = { left: scrollSpeed(pointer.x, left, left + box.clientWidth) * seconds, top: scrollSpeed(pointer.y, top, top + box.clientHeight) * seconds }
        if (by.left !== 0 || by.top !== 0) box.scrollBy({ ...by, behavior: 'instant' })
      }
      const to = corner()
      element.style.translate = `${rem(to.x - placed.x)} ${rem(to.y - placed.y)}`
      const drop = droppedAt(arrangement, on(pointer.x, pointer.y), to)
      onOver('step' in drop ? arrangement.steps.find(({ step }) => step.id === drop.step)! : null)
    }
    const onMoved = (moved: globalThis.PointerEvent) => {
      pointer = { x: moved.clientX, y: moved.clientY }
      if (isPulled.current || Math.hypot(pointer.x - from.x, pointer.y - from.y) <= STILL) return
      isPulled.current = true
      element.dataset.inHand = ''
      frame = requestAnimationFrame(draw)
    }
    const onUp = () => {
      const drop = isPulled.current ? droppedAt(arrangement, on(pointer.x, pointer.y), corner()) : null
      stop.current?.()
      if (drop) onMove(note, drop)
    }
    const onKey = (key: globalThis.KeyboardEvent) => {
      if (key.key !== 'Escape' || !isPulled.current) return
      // Escape lets the note go, and closes nothing else
      key.preventDefault()
      key.stopPropagation()
      stop.current?.()
    }
    const cancel = () => stop.current?.()
    stop.current = () => {
      stop.current = null
      cancelAnimationFrame(frame)
      element.style.translate = ''
      delete element.dataset.inHand
      onOver(null)
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
      element.removeEventListener('pointermove', onMoved)
      element.removeEventListener('pointerup', onUp)
      element.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', onKey, true)
    }
    element.setPointerCapture(event.pointerId)
    element.addEventListener('pointermove', onMoved)
    element.addEventListener('pointerup', onUp)
    element.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', onKey, true)
  }

  const answers = note.answers?.length ?? 0
  return (
    <button
      ref={card} type="button" tabIndex={isStop ? 0 : -1} aria-expanded={isNew ? undefined : isOpen} disabled={isNew}
      onFocus={() => onFocus(note.id)} onPointerDown={onPointerDown}
      onClick={() => {
        if (isPulled.current) isPulled.current = false
        else onOpen(note.id)
      }}
      className={`absolute flex scroll-m-6 flex-col items-stretch rounded-md border text-start text-foreground shadow-lift-1 outline-none focus-visible:ring-2 focus-visible:ring-accent data-in-hand:z-20 data-in-hand:cursor-grabbing ${PAPER[colourOf(note)]} ${isOpen ? 'ring-2 ring-accent' : ''} ${isNew ? 'border-dashed border-accent!' : ''}`}
      style={{ ...place(placed), padding: `${rem(CARD.padY)} ${rem(CARD.padX)}`, gap: rem(CARD.gap) }}
      data-note-card={note.id} data-note-colour={colourOf(note)} data-note-gone={isGone || undefined} data-note-new={isNew || undefined}
    >
      <span className="flex min-w-0 items-center gap-1 text-[0.75rem]" style={{ height: rem(CARD.head), lineHeight: rem(CARD.head) }}>
        {isGone && <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />}
        {note.closed && <CircleCheck aria-hidden="true" className="size-3.5 shrink-0 text-[color:var(--success-text)]" />}
        <span className="sr-only">{t('studio.notes.one')} </span>
        <span dir="auto" className="min-w-0 truncate font-semibold">{note.by}</span>
        <span className="ms-auto shrink-0 ps-1 text-secondary">{formatDay(note.on)}</span>
      </span>
      <span dir="auto" className="w-full text-[0.8125rem] whitespace-pre-line" style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden', overflowWrap: 'anywhere', lineHeight: rem(CARD.line), height: rem(lines * CARD.line) }}>{words}</span>
      {isGone && <span className="sr-only">{t('studio.notes.stepGone')}</span>}
      {note.closed && <span className="sr-only">{t('studio.notes.isClosed')}</span>}
      {answers > 0 && <span className="flex items-center gap-1 text-[0.75rem] text-secondary" style={{ height: rem(CARD.head) }} data-note-answers={answers}><MessageSquare aria-hidden="true" className="size-3.5" />{t('studio.notes.answers', { count: answers, number: formatNumber(answers) })}</span>}
    </button>
  )
})

/** From a step to the note about it that has no room right beside it. Below the cards. */
export function NoteLinesToSteps({ of: { width, height, notes }, open }: { of: PictureWithNotes; open: string | null }) {
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 size-full">
      {notes.map(({ note, line }) => line && <path key={note.id} d={`M${line.map(({ x, y }) => `${x} ${y}`).join('L')}`} fill="none" stroke={note.id === open ? 'var(--accent-solid)' : 'var(--border-control)'} strokeWidth={note.id === open ? 2 : 1} strokeDasharray="2 4" data-note-line={note.id} />)}
    </svg>
  )
}

export function NoteCards({ of: { notes }, on: { open, onOpen, onMove, onRemove, isNew }, arrangement, zoom, room }: { of: PictureWithNotes; on: NotesOnPicture; arrangement: Arrangement; zoom: number; room: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation()
  const layer = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState<Box | null>(null)
  // One note at a time can be reached with Tab, as with the steps
  const [active, setActive] = useState<string | null>(null)
  const current = notes.find(({ note }) => note.id === active) ?? notes.find(({ note }) => note.id === open) ?? notes[0]
  const focus = useCallback((id: string) => {
    const card = layer.current?.querySelector<HTMLElement>(`[data-note-card="${CSS.escape(id)}"]`)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [])
  const shown = open ?? notes.find(({ note }) => isNew(note))?.note.id ?? null
  useLayoutEffect(() => {
    if (shown !== null) layer.current?.querySelector(`[data-note-card="${CSS.escape(shown)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [shown])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || !current) return
    const way = WAYS[event.key]
    if (event.altKey && way) {
      // The browser would go back a page
      event.preventDefault()
      const by = event.shiftKey ? WIDE_STEP : STEP
      if (!event.repeat || 'x' in current.note.at) onMove?.(current.note, { x: Math.max(0, current.x + way.x * by), y: Math.max(0, current.y + way.y * by) })
    } else if (event.altKey) return
    else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      onRemove?.(current.note)
    } else if (way || event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const at = notes.indexOf(current)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? notes.length - 1 : at + way!.x + way!.y
      const other = notes[Math.min(Math.max(next, 0), notes.length - 1)]!
      focus(other.note.id)
    }
  }
  if (notes.length === 0) return null
  return (
    <div ref={layer} role="group" aria-label={t('studio.notes.onPicture', { count: notes.length, number: formatNumber(notes.length) })} aria-description={t(onMove ? 'studio.notes.keysMove' : 'studio.notes.keys')} onKeyDown={onKeyDown} data-notes-on-picture={notes.length}>
      {over && <div aria-hidden="true" className="absolute rounded-xl ring-4 ring-accent" style={place(over)} data-note-over="" />}
      {notes.map((placed) => (
        <NoteCard
          key={placed.note.id} placed={placed} arrangement={arrangement} zoom={zoom} room={room} isOpen={placed.note.id === open} isNew={isNew(placed.note)} isStop={placed === current}
          onFocus={setActive} onOpen={onOpen} onMove={onMove} onOver={setOver}
        />
      ))}
    </div>
  )
}
