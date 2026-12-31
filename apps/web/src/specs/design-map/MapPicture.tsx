/**
 * The map of a system as a picture (MAP-2): it is moved by dragging, with the wheel or two fingers, and made larger with Ctrl and the wheel, by
 * pinching or with the buttons. Where it stands is in the address (`map-address.ts`), written after a pause; without that it fits.
 *
 * - While it moves nothing is drawn again: only the layer with the boxes gets another place.
 * - Every box is a button in the order in which the map is read. Tab, and the arrow keys, go from one to the next; right and left to the nearest
 *   beside. A box that gets the focus comes into view.
 * - The sign of the work on a box is a link beside it: Tab leads from the box to it, the arrow keys from there to the next box.
 * - The features on a box (DGN-4) are buttons beside it. While the person looks at one, its boxes and the arrows between them stay strong and the rest
 *   fades. A mouse can carry one to another box; the list of its parts does the same with keys and with a finger.
 * - When a part opens or closes, the box that was pressed stays where it was, unless the picture fits, which it then does again.
 */
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize, Minus, Plus } from 'lucide-react'
import { swallowClick } from '../components/swallow-click'
import { textScale } from '../components/text-scale'
import { writtenSpot, ZOOM, type MapSpot } from './map-address'
import { ArrowDrawing, BoxButton, ChipButton, StepMark, WorkMark, type ChipButtonProps, type WorkSign } from './MapDrawing'
import { arrowKey, type FeatureLook } from './map-features'
import { isMapKey, nextBox, type Scene, type SceneChip } from './map-scene'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** What stands over the picture, at the top and in the corner below, and room around it: with a mouse, and for a finger, where buttons are higher. */
const ROOM = { mouse: { top: 60, side: 8, bottom: 56 }, finger: { top: 76, side: 8, bottom: 66 } } as const
/** A press that moves less than this is a press. */
const DRAG_FROM_PX = 5
const STEP = 1.25
const WRITTEN_AFTER_MS = 350
const LINE_PX = 16

interface Size {
  width: number
  height: number
  /** What is taken of it by what stands over it. */
  top: number
  side: number
  bottom: number
}
/** What stands over it grows with the letters of the browser. */
const taken = (): Pick<Size, 'top' | 'side' | 'bottom'> => {
  const [{ top, side, bottom }, by] = [ROOM[window.matchMedia?.('(pointer: coarse)').matches ? 'finger' : 'mouse'], textScale()]
  return { top: top * by, side: side * by, bottom: bottom * by }
}

/** The place at which all of the map is in sight: never larger than it is. */
export function fitted(scene: Pick<Scene, 'width' | 'height'>, size: Size): MapSpot {
  const [width, height] = [Math.max(1, size.width - 2 * size.side), Math.max(1, size.height - size.top - size.bottom)]
  const zoom = Math.min(100, Math.max(ZOOM.min, 100 * Math.min(width / Math.max(1, scene.width), height / Math.max(1, scene.height))))
  // the middle of what is free lies below the middle of the picture
  return { x: scene.width / 2, y: scene.height / 2 - (size.top - size.bottom) / 2 / (zoom / 100), zoom }
}
const withZoom = (at: MapSpot, zoom: number, over: { x: number; y: number }): MapSpot => {
  const next = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom))
  // the point under the pointer stays there
  return { x: at.x + over.x * (100 / at.zoom - 100 / next), y: at.y + over.y * (100 / at.zoom - 100 / next), zoom: next }
}

export interface MapPictureProps {
  scene: Scene
  label: string
  spot: MapSpot | null
  /** The person moved it: null for "it fits". */
  onSpot(spot: MapSpot | null): void
  /** What a box says to somebody who hears it. */
  saysOf(id: string): string
  /** The sign of the work on a box; null where nobody works. */
  workOf(id: string): WorkSign | null
  /** Whether the pieces of a part, or the boxes of a group, are shown; null for a box that has none. */
  isOpen(id: string): boolean | null
  /** The box whose page is open. */
  current: string | null
  /** The box that gets the focus: the person comes back from its page, or found it in the tree. */
  focus: { box: string; round: number } | null
  onPress(id: string, from: Element): void
  features?: PictureFeatures | undefined
}

/** What the picture does with the features on its boxes. */
export interface PictureFeatures {
  /** The one that the person looks at. */
  look: FeatureLook | null
  saysOf(chip: SceneChip, box: string): string
  onPress: ChipButtonProps['onPress']
  onGrab: ChipButtonProps['onGrab']
}

export function MapPicture({ scene, label, spot, onSpot, saysOf, workOf, isOpen, current, focus, onPress, features }: MapPictureProps) {
  const { t } = useTranslation()
  const id = useId()
  const svg = useRef<SVGSVGElement>(null)
  const layer = useRef<SVGGElement>(null)
  const [size, setSize] = useState<Size | null>(null)
  const [near, setNear] = useState<string | null>(null)
  /** The zoom that is said, in whole per cent. */
  const [zoom, setZoom] = useState(100)
  /** Where the picture stands now; the address follows it. */
  const at = useRef<MapSpot>({ x: 0, y: 0, zoom: 100 })
  const isFitted = useRef(true)
  const latest = useRef({ scene, size, spot, onSpot, onPress })
  latest.current = { scene, size, spot, onSpot, onPress }

  // ── where it stands ─────────────────────────────────────────────────────────
  const stand = useCallback((next: MapSpot) => {
    at.current = next
    const { size: room } = latest.current
    if (!room || !layer.current) return
    const by = next.zoom / 100
    layer.current.setAttribute('transform', `translate(${(room.width / 2 - next.x * by).toFixed(2)} ${(room.height / 2 - next.y * by).toFixed(2)}) scale(${by.toFixed(4)})`)
    setZoom(Math.round(next.zoom))
  }, [])
  const writes = useRef<ReturnType<typeof setTimeout>>(undefined)
  const move = useCallback((next: MapSpot) => {
    isFitted.current = false
    stand(next)
    clearTimeout(writes.current)
    writes.current = setTimeout(() => latest.current.onSpot(at.current), WRITTEN_AFTER_MS)
  }, [stand])
  const fit = useCallback(() => {
    clearTimeout(writes.current)
    isFitted.current = true
    const { size: room, scene: now } = latest.current
    if (room) stand(fitted(now, room))
  }, [stand])
  useEffect(() => () => clearTimeout(writes.current), [])

  useBeforePaint(() => {
    const element = svg.current
    if (!element) return
    const measure = () => {
      const { width, height } = element.getBoundingClientRect()
      const next: Size = { width, height, ...taken() }
      setSize((was) => (was && (Object.keys(next) as Array<keyof Size>).every((one) => was[one] === next[one]) ? was : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  /** The box that was pressed last, and where it stood: it does not jump away when its part opens. */
  const pressed = useRef<{ id: string; x: number; y: number } | null>(null)
  const written = spot && writtenSpot(spot)
  const seen = useRef<string | null | undefined>(undefined)
  useBeforePaint(() => {
    if (!size) return
    const [wanted, held, isNew] = [latest.current.spot, pressed.current, seen.current !== written]
    seen.current = written
    pressed.current = null
    // moved, and not written yet: what is new is only what it shows
    if (wanted === null && (isNew || isFitted.current)) return fit()
    if (isNew) clearTimeout(writes.current)
    isFitted.current = false
    const own = isNew && wanted && written !== writtenSpot(at.current) ? wanted : at.current
    const box = held && scene.boxes.find((b) => b.id === held.id)
    if (box && (box.x !== held.x || box.y !== held.y)) return move({ ...own, x: own.x + box.x - held.x, y: own.y + box.y - held.y })
    stand(own)
  }, [scene, size, written, fit, stand, move])

  // ── a box comes into view ───────────────────────────────────────────────────
  const elementOf = (box: string) => svg.current?.querySelector<SVGGElement>(`[data-map-box="${CSS.escape(box)}"]`) ?? null
  const reveal = useCallback((box: string) => {
    const { scene: now, size: room } = latest.current
    const rect = now.boxes.find((b) => b.id === box)
    if (!rect || !room) return
    const by = at.current.zoom / 100
    const [half, high] = [room.width / 2 / by, room.height / 2 / by]
    const [left, right, top, bottom] = [at.current.x - half + room.side / by, at.current.x + half - room.side / by, at.current.y - high + room.top / by, at.current.y + high - room.bottom / by]
    // its beginning is in sight, also of one that has no room
    const [dx, dy] = [rect.x < left ? rect.x - left : Math.min(rect.x - left, Math.max(0, rect.x + rect.width - right)), rect.y < top ? rect.y - top : Math.min(rect.y - top, Math.max(0, rect.y + rect.height - bottom))]
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) move({ ...at.current, x: at.current.x + dx, y: at.current.y + dy })
  }, [move])
  const isReady = size !== null
  const focused = useRef(0)
  useEffect(() => {
    if (!focus || !isReady || focused.current === focus.round) return
    const element = elementOf(focus.box)
    if (!element) return
    focused.current = focus.round
    element.focus({ preventScroll: true })
    reveal(focus.box)
  }, [focus, isReady, reveal, scene])

  // ── the pointer ─────────────────────────────────────────────────────────────
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const drag = useRef<{ x: number; y: number; isMoving: boolean } | null>(null)
  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.current.size === 1) drag.current = { x: event.clientX, y: event.clientY, isMoving: false }
  }
  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const was = pointers.current.get(event.pointerId)
    if (!was || !drag.current) return
    const now = { x: event.clientX, y: event.clientY }
    if (!drag.current.isMoving) {
      if (pointers.current.size === 1 && Math.hypot(now.x - drag.current.x, now.y - drag.current.y) < DRAG_FROM_PX) return
      drag.current.isMoving = true
      for (const pointer of pointers.current.keys()) event.currentTarget.setPointerCapture(pointer)
      event.currentTarget.dataset.moving = ''
    }
    const other = [...pointers.current].find(([pointer]) => pointer !== event.pointerId)?.[1]
    pointers.current.set(event.pointerId, now)
    const by = at.current.zoom / 100
    if (!other) return move({ ...at.current, x: at.current.x - (now.x - was.x) / by, y: at.current.y - (now.y - was.y) / by })
    const rect = event.currentTarget.getBoundingClientRect()
    const wide = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y))
    const middle = { x: (was.x + other.x) / 2 - rect.x - rect.width / 2, y: (was.y + other.y) / 2 - rect.y - rect.height / 2 }
    const next = withZoom(at.current, (at.current.zoom * wide(now)) / wide(was), middle)
    move({ ...next, x: next.x - (now.x - was.x) / 2 / (next.zoom / 100), y: next.y - (now.y - was.y) / 2 / (next.zoom / 100) })
  }
  const onPointerEnd = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointers.current.delete(event.pointerId) || pointers.current.size > 0) return
    if (drag.current?.isMoving) swallowClick()
    drag.current = null
    delete event.currentTarget.dataset.moving
  }
  useEffect(() => {
    const element = svg.current
    if (!element) return
    // React listens to the wheel without a way to stop the page
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? element.clientHeight : 1
      const [dx, dy] = [event.deltaX * unit, event.deltaY * unit]
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect()
        const over = { x: event.clientX - rect.x - rect.width / 2, y: event.clientY - rect.y - rect.height / 2 }
        return move(withZoom(at.current, at.current.zoom * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.006), over))
      }
      const by = at.current.zoom / 100
      const isSideways = event.shiftKey && dx === 0
      move({ ...at.current, x: at.current.x + (isSideways ? dy : dx) / by, y: at.current.y + (isSideways ? 0 : dy) / by })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [move])

  // ── the keys and the buttons ────────────────────────────────────────────────
  const larger = (by: number) => move(withZoom(at.current, at.current.zoom * by, { x: 0, y: 0 }))
  const fitAgain = () => {
    fit()
    onSpot(null)
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    const { mapBox, mapSign, mapFeatureOf } = (event.target as Element).closest<SVGElement>('[data-map-box], [data-map-sign], [data-map-feature-of]')?.dataset ?? {}
    const box = mapBox ?? mapSign ?? mapFeatureOf
    if (event.key === '+' || event.key === '=') larger(STEP)
    else if (event.key === '-') larger(1 / STEP)
    else if (event.key === '0') fitAgain()
    else if (box !== undefined && !event.shiftKey && isMapKey(event.key)) {
      const next = nextBox(scene, box, event.key)
      if (next !== null) elementOf(next)?.focus({ preventScroll: true })
    } else return
    event.preventDefault()
  }
  const press = useCallback((box: string, from: Element) => {
    const rect = latest.current.scene.boxes.find((b) => b.id === box)
    pressed.current = rect ? { id: box, x: rect.x, y: rect.y } : null
    latest.current.onPress(box, from)
  }, [])
  const onNear = useCallback((box: string | null) => {
    setNear(box)
    // the keyboard can lead out of sight
    if (box !== null && svg.current?.querySelector(':focus-visible')?.getAttribute('data-map-box') === box) reveal(box)
  }, [reveal])

  const look = features?.look ?? null
  const boxes = useMemo(() => scene.boxes.map((box) => {
    const work = workOf(box.id)
    const steps = look?.steps.get(box.id)
    return (
      <Fragment key={box.id}>
        <BoxButton box={box} label={saysOf(box.id)} isOpen={isOpen(box.id)} isCurrent={current === box.id} isStrong={look ? look.strong.has(box.id) : undefined} onPress={press} onNear={onNear} />
        {features && box.chips.length > 0 && (
          <g transform={`translate(${box.x} ${box.y})`}>
            {box.chips.map((chip): ReactNode => <ChipButton key={chip.id ?? 'more'} box={box} chip={chip} label={features.saysOf(chip, box.id)} isPressed={chip.id === null ? null : look?.id === chip.id} isBack={look ? !look.strong.has(box.id) : false} onPress={features.onPress} onGrab={features.onGrab} />)}
          </g>
        )}
        {work && <WorkMark box={box} sign={work} />}
        {steps && <StepMark box={box} steps={steps} />}
      </Fragment>
    )
  }), [scene, saysOf, workOf, isOpen, current, press, onNear, features, look])
  const arrows = useMemo(() => scene.arrows.map((arrow) => <ArrowDrawing key={`${arrow.from}>${arrow.to}`} arrow={arrow} isNear={near === arrow.from || near === arrow.to} isStrong={look ? look.arrows.has(arrowKey(arrow)) : undefined} />), [scene, near, look])
  return (
    <div className="map-picture" role="group" aria-label={label} aria-describedby={`${id}-keys`} onKeyDown={onKeyDown} data-design-map="" data-map-look={look?.id} data-map-zoom={zoom} data-print-hide="">
      <p id={`${id}-keys`} className="sr-only">{t('specs.designMap.keys')}</p>
      <svg
        ref={svg}
        className="map-svg"
        // a box that gets the focus is brought into view here, not by the browser
        onScroll={(event) => { event.currentTarget.scrollTop = 0; event.currentTarget.scrollLeft = 0 }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <g ref={layer} visibility={isReady ? undefined : 'hidden'}>
          {boxes}
          <g aria-hidden="true">{arrows}</g>
        </g>
      </svg>
      <div className="map-zoom" role="group" aria-label={t('specs.designMap.zoom.label')}>
        <button type="button" onClick={() => larger(1 / STEP)} disabled={zoom <= ZOOM.min} aria-label={t('specs.designMap.zoom.out')} title={t('specs.designMap.zoom.out')} data-map-zoom-out=""><Minus aria-hidden="true" /></button>
        <button type="button" onClick={() => larger(STEP)} disabled={zoom >= ZOOM.max} aria-label={t('specs.designMap.zoom.in')} title={t('specs.designMap.zoom.in')} data-map-zoom-in=""><Plus aria-hidden="true" /></button>
        <button type="button" onClick={fitAgain} data-map-fit=""><Maximize aria-hidden="true" />{t('specs.designMap.zoom.fit')}</button>
      </div>
    </div>
  )
}
