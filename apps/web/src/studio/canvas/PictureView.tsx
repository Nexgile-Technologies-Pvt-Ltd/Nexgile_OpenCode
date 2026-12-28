/**
 * The workflow as a picture. It scrolls like any page, with a wheel, a finger or the keyboard, and dragging its background moves it.
 *
 * One step at a time can be reached with Tab. The arrow keys go to the others (`moveFrom`), and Enter opens the side page.
 */
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, TriangleAlert } from 'lucide-react'
import type { PictureWithNotes, PlaceOnPicture } from '../notes/model'
import { NoteCards, NoteLinesToSteps, type NotesOnPicture } from '../notes/NoteCards'
import type { Arrangement, Box, PlacedLane, PlacedStep, Point } from './arrange'
import { factsInWords, kindWord, laneWords, startWords, type Context } from './facts'
import { isWrong, nameOfStep, type Picture, type PictureLane } from './picture'
import { markOf } from './pull'
import { isInHand, PullMark, useHeldKey } from './PullMarks'
import { CARD, LANE, type FactName } from './size'
import { FACT_ICONS, iconOf, linePath, shapeOf, START_ICON } from './shapes'
import { around, clampZoom, MOVES, moveFrom, nextZoom, pixel, rem } from './view-model'

/** A place for a new step: after a step, or as the first one of a lane, both by their keys. */
export interface InsertPlace {
  key: string
  label: string
  after: string | null
  lane: string
}

export interface StepsViewProps {
  picture: Picture
  context: Context
  /** A word on a step by its key (`StepMarks`). */
  words: ReadonlyMap<string, string>
  /** The step that the keyboard is on. */
  active: string | null
  /** The step whose side page is open. */
  open: string | null
  found: ReadonlySet<string>
  onActive(key: string): void
  onOpen(key: string): void
  /** Who may change the workflow has a "+" at each place, and opens the form of the workflow by its start. */
  places?: readonly InsertPlace[]
  onInsert?(key: string): void
  onStart?(): void
}

const INSERT = 24
/** The line at a place for the step that somebody pulls. It is as thick in a small picture as in a large one. */
const PULL = { part: 0.8, height: 4, above: 9 } as const
/** In a smaller picture there is no room for them between the steps. The bar has a button that does the same. */
const INSERT_ZOOM = 0.6
/** From a box down to the middle of its "+": on the line, and above its point. */
const ABOVE_ARROW = 14
const INSERT_BUTTON = 'grid size-6 place-items-center rounded-full border border-[color:var(--border-control)] bg-[var(--surface-raised)] text-secondary outline-none hover:border-accent hover:text-accent focus-visible:border-accent focus-visible:text-accent focus-visible:ring-2 focus-visible:ring-accent'
export function InsertButton({ place, onInsert, tabIndex, className = '', style }: { place: InsertPlace; onInsert(key: string): void; tabIndex?: number; className?: string; style?: CSSProperties }) {
  return (
    <button type="button" tabIndex={tabIndex} aria-label={place.label} title={place.label} onClick={() => onInsert(place.key)} className={`${INSERT_BUTTON} ${className}`} style={style} data-insert={place.key}>
      <Plus aria-hidden="true" className="size-3.5" />
    </button>
  )
}

const at = ({ x, y, width, height }: Box) => ({ left: rem(x), top: rem(y), width: rem(width), height: rem(height) })
/** Cuts what is longer than its room. The number of lines is the one that the arrangement counted with. */
const clamp = (lines: number) => ({ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden', overflowWrap: 'anywhere' }) as const

const STROKE: Partial<Record<string, string>> = { action: 'stroke-[var(--accent-solid)]', ask: 'stroke-[var(--info-solid)]' }

export function FactIcon({ name }: { name: FactName }) {
  const Icon = FACT_ICONS[name]
  return Icon ? <Icon aria-hidden="true" className="me-1 inline-block size-3.5 align-[-0.15em]" /> : null
}

/** The word of `StepMarks`. */
export const Mark = ({ word }: { word: string }) => <span className="shrink-0 rounded border border-accent bg-[color-mix(in_srgb,var(--accent-solid)_14%,var(--surface-raised))] px-1.5 font-semibold text-foreground" data-mark="">{word}</span>

const StepCard = memo(function StepCard({ placed, context, word, isActive, isOpen, isFound, isHeld, place, onActive, onOpen }: {
  placed: PlacedStep; context: Context; word: string | undefined; isActive: boolean; isOpen: boolean; isFound: boolean; isHeld: boolean; place: string; onActive(key: string): void; onOpen(key: string): void
}) {
  const { step, titleLines, width, height } = placed
  const Icon = iconOf(step.known)
  const { outline, behind, more } = shapeOf(step.known, width, height)
  const wrong = isWrong(step)
  const stroke = wrong ? 'stroke-[var(--destructive-solid)]' : ((step.known && STROKE[step.known]) ?? 'stroke-[var(--border-control)]')
  return (
    <button
      type="button"
      tabIndex={isActive ? 0 : -1}
      aria-expanded={isOpen}
      onFocus={() => onActive(step.key)}
      onClick={() => onOpen(step.key)}
      className="group absolute flex scroll-m-6 flex-col items-start text-start outline-none"
      style={{ ...at(placed), padding: `${rem(CARD.padY)} ${rem(CARD.padX)}`, gap: rem(CARD.gap) }}
      data-step={step.id}
      data-step-key={step.key}
      data-step-kind={step.known ?? 'unknown'}
      data-found={isFound || undefined}
      data-in-hand={isHeld || undefined}
    >
      <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} className={`pointer-events-none absolute inset-0 size-full overflow-visible ${stroke}`} strokeWidth={wrong || (step.known && STROKE[step.known]) ? 2 : 1.25}>
        <path d={outline} fill="none" stroke="var(--focus-ring)" strokeWidth={8} className={`opacity-0 group-focus-visible:opacity-100 ${isOpen ? 'opacity-60' : ''}`} />
        {behind && <path d={behind} className="fill-[var(--surface-raised)]" />}
        {/* In the hand it leaves a hole behind: its words stay readable, so nothing is faded. */}
        <path d={outline} strokeDasharray={isHeld ? '1 5' : step.known ? undefined : '6 4'} strokeLinecap={isHeld ? 'round' : undefined} className={isHeld ? 'fill-[var(--surface-sunken)]' : isFound ? 'fill-[color-mix(in_srgb,var(--accent-solid)_14%,var(--surface-raised))]' : 'fill-[var(--surface-raised)] group-hover:fill-[var(--surface-sunken)]'} />
        {more && <path d={more} fill="none" />}
      </svg>
      <span className="relative flex w-full min-w-0 items-center gap-1.5 text-[0.75rem] font-medium text-accent" style={{ height: rem(CARD.head) }}>
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 truncate">{kindWord(context.t, step)}</span>
        {(word || wrong) && <span className="ms-auto flex shrink-0 items-center gap-1.5">{word && <Mark word={word} />}{wrong && <TriangleAlert aria-hidden="true" className="size-4 text-destructive" />}</span>}
      </span>
      {place && <span className="sr-only">{place}</span>}
      <span dir="auto" className="relative w-full text-[0.875rem] font-semibold text-foreground" style={{ ...clamp(titleLines), lineHeight: rem(CARD.titleLine), height: rem(titleLines * CARD.titleLine) }}>{step.title || context.t('studio.canvas.noTitle')}</span>
      {factsInWords(context, step).map(({ name, lines, text }) => (
        <span key={name} dir="auto" className={`relative w-full text-[0.8125rem] ${name === 'circle' || name === 'finding' ? 'text-destructive' : 'text-secondary'}`} style={{ ...clamp(lines), lineHeight: rem(CARD.line), height: rem(lines * CARD.line) }} data-fact={name}><FactIcon name={name} />{text}</span>
      ))}
    </button>
  )
})

/** Hidden from a screen reader: each first step of a lane says in which one it stands. */
function Lane({ placed, context, isWhole }: { placed: PlacedLane; context: Context; isWhole: boolean }) {
  const { lane, titleLines, whenLines } = placed
  if (lane.kind === 'body') return null
  const { title, when } = laneWords(context, lane, isWhole)
  const isFailure = lane.kind === 'failure'
  return (
    <div aria-hidden="true" className={`absolute rounded-lg border bg-[color-mix(in_srgb,var(--surface-raised)_55%,transparent)] ${isFailure ? 'border-dashed border-[color:var(--destructive-solid)]' : 'border-[color:var(--border-control)]'}`} style={{ ...at(placed), padding: rem(LANE.pad) }} data-lane={lane.kind}>
      <div dir="auto" className="text-[0.875rem] font-semibold text-foreground" style={{ ...clamp(titleLines), lineHeight: rem(LANE.titleLine), height: rem(titleLines * LANE.titleLine) }}>{title}</div>
      {when && <div dir="auto" className="text-[0.8125rem] text-secondary" style={{ ...clamp(whenLines), marginTop: rem(LANE.gap), lineHeight: rem(LANE.line), height: rem(whenLines * LANE.line) }}>{when}</div>}
    </div>
  )
}

/** What starts the workflow. For who may change it, it leads to the form of the whole workflow. */
function StartPill({ onClick, style, children }: { onClick?(): void; style: CSSProperties; children: ReactNode }) {
  const { t } = useTranslation()
  const look = 'absolute flex flex-col justify-center rounded-full border border-[color:var(--border-control)] bg-[var(--surface-raised)] px-6 text-center'
  if (!onClick) return <div className={look} style={style} data-canvas-start="">{children}</div>
  return <button type="button" onClick={onClick} title={t('studio.edit.openWorkflow')} className={`${look} outline-none hover:bg-[var(--surface-sunken)] focus-visible:ring-2 focus-visible:ring-accent`} style={style} data-canvas-start="">{children}<span className="sr-only">{t('studio.edit.openWorkflow')}</span></button>
}

export function PictureView({ picture, context, words, arrangement, zoom, onZoom, active, open, found, onActive, onOpen, places: inserts, onInsert, onStart, notes, onPlace }: StepsViewProps & {
  arrangement: Arrangement; zoom: number; onZoom(zoom: number): void; notes: { of: PictureWithNotes; on: NotesOnPicture } | null; /** A press on a free place chooses it. */ onPlace: ((at: PlaceOnPicture) => void) | null
}) {
  const { t } = useTranslation()
  const hint = useId()
  const arrow = useId()
  const room = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const { start, steps, lanes, lines } = arrangement
  const { width, height } = notes?.of ?? arrangement
  const current = active ?? picture.steps[0]?.key ?? null
  const held = useHeldKey()

  // What was under the pointer stays there when the size changes. Without a pointer it is the step that the person is on, as far as it was in
  // view, or the middle.
  const pointer = useRef<{ left: number; top: number } | null>(null)
  const before = useRef({ zoom, left: 0, top: 0 })
  // A wheel can turn twice before the next picture is drawn
  const wanted = useRef(zoom)
  const zoomAt = useCallback((next: number, point: { left: number; top: number } | null = null) => {
    // At the smallest and the largest size nothing is drawn anew, and the next change of the size would take the point for its own
    if (next === wanted.current) return
    pointer.current = point
    wanted.current = next
    onZoom(next)
  }, [onZoom])
  useLayoutEffect(() => {
    const box = room.current
    const { left, top, zoom: last } = before.current
    wanted.current = zoom
    if (!box || last === zoom) return
    // A picture that is narrower than the box stands in its middle
    const margin = (size: number) => Math.max(0, (box.clientWidth - width * size * pixel()) / 2)
    const card = steps.find(({ step }) => step.key === current)
    const middle = card && { left: margin(last) + (card.x + card.width / 2) * last * pixel() - left, top: (card.y + card.height / 2) * last * pixel() - top }
    const isSeen = middle && middle.left >= 0 && middle.left <= box.clientWidth && middle.top >= 0 && middle.top <= box.clientHeight
    const stays = pointer.current ?? (isSeen ? middle : { left: box.clientWidth / 2, top: box.clientHeight / 2 })
    pointer.current = null
    box.scrollTo(margin(zoom) + ((left + stays.left - margin(last)) / last) * zoom - stays.left, ((top + stays.top) / last) * zoom - stays.top)
    if (stays === middle) box.querySelector(`[data-step-key="${CSS.escape(card!.step.key)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    before.current = { zoom, left: box.scrollLeft, top: box.scrollTop }
  }, [zoom, steps, current, width])

  // At first the start stands in the middle
  const middle = start.x + start.width / 2
  useLayoutEffect(() => {
    const box = room.current
    if (!box) return
    box.scrollTo(middle * zoom * pixel() - box.clientWidth / 2, 0)
    before.current = { zoom, left: box.scrollLeft, top: box.scrollTop }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another workflow is shown
  }, [picture.id])

  // React listens to the wheel without the right to stop the browser's own zoom
  useEffect(() => {
    const box = room.current
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const { left, top } = box!.getBoundingClientRect()
      zoomAt(clampZoom(wanted.current * Math.exp(-event.deltaY / 300)), { left: event.clientX - left, top: event.clientY - top })
    }
    box?.addEventListener('wheel', onWheel, { passive: false })
    return () => box?.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  // Two fingers change the size too, and the picture goes with them. `touch-action` leaves the browser the finger that scrolls, and keeps it
  // from making the whole page larger, with the tools out of sight.
  const isPulling = held !== null
  useEffect(() => {
    const box = room.current
    if (!box || isPulling) return
    let last: { apart: number; zoom: number; left: number; top: number } | null = null
    const fingersOf = (event: TouchEvent) => {
      const [one, other, ...more] = [...event.touches].filter(({ target }) => box.contains(target as Node))
      if (!one || !other || more.length > 0) return null
      const { left, top } = box.getBoundingClientRect()
      return { apart: Math.hypot(one.clientX - other.clientX, one.clientY - other.clientY), left: (one.clientX + other.clientX) / 2 - left, top: (one.clientY + other.clientY) / 2 - top }
    }
    // A finger more or less: what is between the fingers now is what stays between them
    const onFingers = (event: TouchEvent) => {
      const fingers = fingersOf(event)
      last = fingers && { ...fingers, zoom: wanted.current }
    }
    const onMove = (event: TouchEvent) => {
      const fingers = fingersOf(event)
      if (!last || !fingers) return
      // Where the browser scrolls already, because one finger came first, it goes on with that by itself
      if (event.cancelable) {
        event.preventDefault()
        box.scrollBy({ left: last.left - fingers.left, top: last.top - fingers.top, behavior: 'instant' })
      }
      before.current = { ...before.current, left: box.scrollLeft, top: box.scrollTop }
      zoomAt(clampZoom((last.zoom * fingers.apart) / Math.max(last.apart, 1)), fingers)
      last = { ...last, left: fingers.left, top: fingers.top }
    }
    box.addEventListener('touchstart', onFingers, { passive: true })
    box.addEventListener('touchmove', onMove, { passive: false })
    box.addEventListener('touchend', onFingers)
    box.addEventListener('touchcancel', onFingers)
    return () => {
      box.removeEventListener('touchstart', onFingers)
      box.removeEventListener('touchmove', onMove)
      box.removeEventListener('touchend', onFingers)
      box.removeEventListener('touchcancel', onFingers)
    }
  }, [zoomAt, isPulling])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === '+' || event.key === '-') {
      event.preventDefault()
      return zoomAt(nextZoom(zoom, event.key === '+' ? 1 : -1))
    }
    const move = MOVES[event.key]
    const next = move && moveFrom(picture, current, move)
    if (!next) return
    event.preventDefault()
    onActive(next)
    const card = room.current?.querySelector<HTMLElement>(`[data-step-key="${CSS.escape(next)}"]`)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  /** The hand moved the picture: the click that comes after it chooses no place. */
  const hasMoved = useRef(false)
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    hasMoved.current = false
    // A finger scrolls by itself, and a card is there to be pressed
    if (event.pointerType !== 'mouse' || event.button !== 0 || (event.target as Element).closest('button')) return
    const box = event.currentTarget
    // The scroll bar belongs to the box too
    if (event.nativeEvent.offsetX > box.scrollWidth || event.clientX > box.getBoundingClientRect().left + box.clientWidth || event.clientY > box.getBoundingClientRect().top + box.clientHeight) return
    drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop }
    box.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current
    if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4) hasMoved.current = true
    if (from) event.currentTarget.scrollTo(from.left - (event.clientX - from.x), from.top - (event.clientY - from.y))
  }
  const onPointerUp = () => {
    drag.current = null
  }
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!onPlace || !sheet.current || hasMoved.current || (event.target as Element).closest('button')) return
    const { left, top } = sheet.current.getBoundingClientRect()
    onPlace({ x: (event.clientX - left) / (zoom * pixel()), y: (event.clientY - top) / (zoom * pixel()) })
  }

  const places = useMemo(() => new Map(lanes.flatMap(({ lane }) => (lane.steps[0] && lane.kind !== 'body' ? [[lane.steps[0].key, laneWords(context, lane, lane === picture.failure)] as const] : []))), [lanes, context, picture])
  const placeOf = (key: string) => {
    const lane = places.get(key)
    const owner = lane && around(picture, key).at(-1)
    return lane ? t('studio.canvas.inLane', { lane: [owner?.title, lane.title, lane.when].filter(Boolean).join(', ') }) : ''
  }
  const starts = startWords(t, picture.value)
  /** The step or the start above a place, with everything inside it. */
  const boxAbove = (lane: string, after: string | null): Box | undefined => {
    const placed = after === null ? undefined : steps.find(({ step }) => step.key === after)
    return placed ? (placed.frame ?? placed) : after === null && lane === picture.main.key ? start : undefined
  }
  /** On the line below a step, below the start, or on the edge of a lane without a step. The first place of any other lane is chosen by words. */
  const pointOf = ({ after, lane }: InsertPlace): Point | null => {
    const box = boxAbove(lane, after)
    if (box) return { x: box.x + box.width / 2, y: box.y + box.height + ABOVE_ARROW }
    const empty = lanes.find((one) => one.lane.key === lane && one.lane.steps.length === 0)
    return empty ? { x: empty.x + empty.width / 2, y: empty.y + empty.height } : null
  }
  /** The line for a step that is pulled, at every place: also above the first step of a lane. */
  const pullMark = (lane: PictureLane, after: string | null) => {
    const first = lane.steps[0] && steps.find(({ step }) => step === lane.steps[0])
    const point = pointOf({ key: '', label: '', lane: lane.key, after }) ?? (first ? { x: first.x + first.width / 2, y: first.y - PULL.above } : null)
    const width = Math.min(boxAbove(lane.key, after)?.width ?? CARD.width, CARD.width * 3) * PULL.part
    return point && (
      <PullMark key={markOf(lane.key, after)} lane={lane.key} after={after} style={{ left: rem(point.x - width / 2), top: rem(point.y - PULL.height / 2 / zoom), width: rem(width), height: rem(PULL.height / zoom) }} />
    )
  }

  return (
    <div
      ref={room}
      role="group"
      aria-label={t('studio.canvas.pictureOf', { title: picture.title })}
      aria-describedby={hint}
      onScroll={({ currentTarget: { scrollLeft, scrollTop } }) => {
        before.current = { zoom, left: scrollLeft, top: scrollTop }
      }}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={onClick}
      className="relative min-h-0 min-w-0 flex-1 cursor-grab data-placing:cursor-crosshair touch-pan-x touch-pan-y overflow-auto overscroll-contain bg-sunken [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:1.25rem_1.25rem] active:cursor-grabbing"
      data-canvas-picture=""
      data-zoom={zoom}
      data-placing={onPlace ? '' : undefined}
    >
      <p id={hint} className="sr-only">{t('studio.canvas.keys')}</p>
      <div className="relative mx-auto" style={{ width: rem(width * zoom), height: rem(height * zoom) }}>
        <div ref={sheet} className="absolute start-0 top-0 origin-top-left" data-canvas-sheet="" dir="ltr" style={{ width: rem(width), height: rem(height), transform: `scale(${zoom})`, left: 0 }}>
          {/* Below its head, which is the card of the step */}
          {steps.map(({ step, frame, y, height: head }) => frame && (
            <div key={step.key} aria-hidden="true" className={`absolute rounded-b-xl border border-t-0 bg-[color-mix(in_srgb,var(--fg-base)_3%,transparent)] ${step.known === 'each' || step.known === 'repeat' ? 'border-dashed' : ''} border-[color:var(--border-control)]`} style={{ ...at(frame), top: rem(y + head), height: rem(frame.y + frame.height - y - head) }} data-frame={step.id} />
          ))}
          {lanes.map((placed) => <Lane key={placed.lane.key} placed={placed} context={context} isWhole={placed.lane === picture.failure} />)}
          <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 size-full">
            <defs>
              {(['flow', 'failure', 'circle'] as const).map((kind) => (
                <marker key={kind} id={`${arrow}-${kind}`} viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                  <path d="M0 0L8 4L0 8Z" fill={kind === 'flow' ? 'var(--border-control)' : 'var(--destructive-solid)'} />
                </marker>
              ))}
            </defs>
            {lines.map(({ key, kind, points }) => (
              <path key={key} d={linePath(points)} fill="none" stroke={kind === 'flow' ? 'var(--border-control)' : 'var(--destructive-solid)'} strokeWidth={1.75} strokeDasharray={kind === 'flow' ? undefined : '5 4'} markerEnd={`url(#${arrow}-${kind})`} data-line={kind} />
            ))}
          </svg>
          {notes && <NoteLinesToSteps of={notes.of} open={notes.on.open} />}
          <StartPill onClick={onStart} style={at(start)}>
            <span className="flex items-center justify-center gap-1.5 text-[0.75rem] font-medium text-accent"><START_ICON aria-hidden="true" className="size-4" />{t('studio.canvas.start.word')}</span>
            <span dir="auto" className="text-[0.8125rem] whitespace-pre-line text-foreground" style={{ ...clamp(2), lineHeight: rem(17) }} title={starts.join('\n')}>{starts.length > 2 ? t('studio.canvas.start.more', { first: starts[0], count: starts.length - 1 }) : starts.join('\n')}</span>
          </StartPill>
          {steps.map((placed) => (
            <StepCard
              key={nameOfStep(picture, placed.step)} placed={placed} context={context} word={words.get(placed.step.key)} place={placeOf(placed.step.key)}
              isActive={placed.step.key === current} isOpen={placed.step.key === open} isFound={found.has(placed.step.key)}
              isHeld={isInHand(held, placed.step.key)} onActive={onActive} onOpen={onOpen}
            />
          ))}
          {onInsert && zoom >= INSERT_ZOOM && inserts?.map((place) => {
            const point = pointOf(place)
            return point && <InsertButton key={place.key} place={place} onInsert={onInsert} tabIndex={place.after === current || (current === null && place.after === null) ? 0 : -1} className="absolute" style={{ left: rem(point.x - INSERT / 2), top: rem(point.y - INSERT / 2), transform: zoom < 1 ? `scale(${1 / zoom})` : undefined }} />
          })}
          {notes && <NoteCards of={notes.of} on={notes.on} arrangement={arrangement} zoom={zoom} room={room} />}
          {held !== null && [picture.main, ...lanes.map(({ lane }) => lane)].flatMap((lane) => [null, ...lane.steps.map(({ key }) => key)].map((after) => pullMark(lane, after)))}
        </div>
      </div>
    </div>
  )
}
