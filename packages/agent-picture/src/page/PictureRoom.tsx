/**
 * The room in which a picture lies. It scrolls like any page, with a wheel, a finger or the keyboard, dragging its background moves it, and a
 * wheel with Ctrl and two fingers change its size. One step at a time can be reached with Tab; the arrow keys go to the others.
 *
 * It draws the frames, the lanes and the lines of the arrangement. What stands on them is what the page gives: a step that can be changed in
 * Studio, or one of a run with its state.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import type { Arrangement, PlacedLane, Point } from '../arrange.ts'
import type { PictureLane } from '../picture.ts'
import { LANE } from '../size.ts'
import { clampZoom, MOVES, nextZoom, paperZoom, pixel, rem, type Move } from '../view-model.ts'
import { linePath } from './shapes.ts'
import { boxStyle, clamp } from './style.ts'

export interface PictureRoomProps {
  /** Another one is another picture, which begins at its start. */
  id: string
  /** What the picture is, and how the keys work in it, for a screen reader. */
  label: string
  keys: string
  arrangement: Arrangement
  /** Larger than the arrangement when something else stands beside it. */
  size?: { width: number; height: number } | undefined
  zoom: number
  onZoom(zoom: number): void
  /** The step that the keyboard is on. */
  current: string | null
  /** To which step a key goes, or null. */
  moveTo(move: Move): string | null
  onActive(key: string): void
  /** Two fingers are doing something else now. */
  isBusy?: boolean
  /** A press on a free place chooses it. */
  onPlace?: ((at: Point) => void) | null
  laneWords(lane: PictureLane): { title: string; when: string | null }
  /** The element that scrolls, for who has to look into it. */
  room?: RefObject<HTMLDivElement>
  /** The start, the steps, and what lies on them. */
  children: ReactNode
}

export function PictureRoom({ id, label, keys, arrangement, size, zoom, onZoom, current, moveTo, onActive, isBusy = false, onPlace = null, laneWords, room: given, children }: PictureRoomProps) {
  const hint = useId()
  const own = useRef<HTMLDivElement>(null)
  const room = given ?? own
  const sheet = useRef<HTMLDivElement>(null)
  const { start, steps, lanes, lines } = arrangement
  const { width, height } = size ?? arrangement
  // Who has larger letters has a larger picture, and the sheet is the same
  const [letters, setLetters] = useState(1)
  useLayoutEffect(() => setLetters(pixel()), [])
  const onPaper = paperZoom({ width: width * letters, height: height * letters })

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
    // Only when another picture is shown
  }, [id])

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
  useEffect(() => {
    const box = room.current
    if (!box || isBusy) return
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
  }, [zoomAt, isBusy])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === '+' || event.key === '-') {
      event.preventDefault()
      return zoomAt(nextZoom(zoom, event.key === '+' ? 1 : -1))
    }
    const move = MOVES[event.key]
    const next = move && moveTo(move)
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

  return (
    <div
      ref={room}
      role="group"
      aria-label={label}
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
      <p id={hint} className="sr-only">{keys}</p>
      <div
        className="relative mx-auto print:w-(--paper-width)! print:h-(--paper-height)!"
        style={{ width: rem(width * zoom), height: rem(height * zoom), '--paper-width': rem(width * onPaper), '--paper-height': rem(height * onPaper), '--paper-zoom': onPaper } as CSSProperties}
      >
        {/* On paper `zoom` and not `transform`: with that a browser would cut the picture into sheets first and make each piece smaller then */}
        <div ref={sheet} className="absolute start-0 top-0 origin-top-left print:transform-none! print:[zoom:var(--paper-zoom)]" data-canvas-sheet="" dir="ltr" style={{ width: rem(width), height: rem(height), transform: `scale(${zoom})`, left: 0 }}>
          {/* Below its head, which is the card of the step */}
          {steps.map(({ step, frame, y, height: head }) => frame && (
            <div key={step.key} aria-hidden="true" className={`absolute rounded-b-xl border border-t-0 bg-[color-mix(in_srgb,var(--fg-base)_3%,transparent)] ${step.known === 'each' || step.known === 'repeat' ? 'border-dashed' : ''} border-[color:var(--border-control)]`} style={{ ...boxStyle(frame), top: rem(y + head), height: rem(frame.y + frame.height - y - head) }} data-frame={step.id} />
          ))}
          {lanes.map((placed) => <Lane key={placed.lane.key} placed={placed} words={laneWords(placed.lane)} />)}
          <Lines lines={lines} width={width} height={height} />
          {children}
        </div>
      </div>
    </div>
  )
}

/** Hidden from a screen reader: each first step of a lane says in which one it stands. */
function Lane({ placed, words: { title, when } }: { placed: PlacedLane; words: { title: string; when: string | null } }) {
  const { lane, titleLines, whenLines } = placed
  if (lane.kind === 'body') return null
  const isFailure = lane.kind === 'failure'
  return (
    <div aria-hidden="true" className={`absolute rounded-lg border bg-[color-mix(in_srgb,var(--surface-raised)_55%,transparent)] ${isFailure ? 'border-dashed border-[color:var(--destructive-solid)]' : 'border-[color:var(--border-control)]'}`} style={{ ...boxStyle(placed), padding: rem(LANE.pad) }} data-lane={lane.kind}>
      <div dir="auto" className="text-[0.875rem] font-semibold text-foreground" style={{ ...clamp(titleLines), lineHeight: rem(LANE.titleLine), height: rem(titleLines * LANE.titleLine) }}>{title}</div>
      {when && <div dir="auto" className="text-[0.8125rem] text-secondary" style={{ ...clamp(whenLines), marginTop: rem(LANE.gap), lineHeight: rem(LANE.line), height: rem(whenLines * LANE.line) }}>{when}</div>}
    </div>
  )
}

function Lines({ lines, width, height }: Pick<Arrangement, 'lines' | 'width' | 'height'>) {
  const arrow = useId()
  return (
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
  )
}
