/**
 * The picture of the company map (GRF-1, ADR 0055): a canvas, and over what can be read a transparent button for each box, so that the keyboard and a screen
 * reader go through the same boxes. The mouse and fingers are heard by the canvas alone.
 */
import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { heightAt, type MapMark, MapStage, type Place, type Scene } from '@nexgile/agent-picture/map'
import { type Direction, nextIn, type Point } from '@nexgile/agent-picture/stage'

export interface PictureHandle {
  closer(factor: number): void
  showAll(): void
  /** Leads to a box or a line, near enough to be read. */
  goTo(key: string): void
  /** Moves the picture only when something lies over it, or when it is not on the screen. */
  bring(key: string): void
  focus(key: string): void
  svg(title: string, lines: readonly string[]): string | null
  png(lines: readonly string[]): Promise<Blob | null>
}
export interface MapPictureProps {
  handle?: Ref<PictureHandle>
  scene: Scene
  /** The box or the line that is open. */
  chosen: string | null
  /** In pixels: what lies over the picture at its edges. */
  inset: { top: number; right: number; bottom: number; left: number }
  /** The part of its height, from below, over which a sheet lies. */
  lid: number
  /** The page around it scrolls. */
  isInScrollingPage: boolean
  canMove: boolean
  /** What a screen reader says of a box, of a folded group, or of the head of an open one. */
  labelOf(key: string): string
  /** What stands beside the mouse. */
  tipOf(mark: MapMark): string[]
  onChoose(key: string | null): void
  onGroup(key: string): void
  onMoved(key: string, to: Place): void
  /** Somebody may draw a line from this box, and to it. */
  canDraw?: (key: string) => boolean
  onDrawn?: (from: string, to: string) => void
  /** The right button, a long press of a finger, or the key for menus: over a box, a line, or nothing. `at`: where on the page. `place`: for a new box. */
  onMenu?: (mark: MapMark | null, at: Point, place: Place | null) => void
  /** Over the picture. Its presses are not presses on the picture. */
  children?: ReactNode
}
/** So many buttons at once. Beyond it the picture shows too much to be read anyway, and the arrow keys bring the others. */
const MOST_BUTTONS = 150
export const STEP = 1.35
const ARROWS: Readonly<Record<string, Direction>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }
/** How far a box goes with one press, in the picture: with Shift it goes to the next place of the grid. */
const MOVES = { near: { x: 32, y: 32 }, far: { x: 288, y: 128 } } as const
const SIDE: Readonly<Record<Direction, [number, number]>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }

interface Stop {
  key: string
  /** Its middle, in the picture. */
  spot: Point
  width: number
  height: number
  /** Of a group: whether it is open. */
  isOpen?: boolean
}

export function MapPicture({ handle, scene, chosen, inset, lid, isInScrollingPage, canMove, labelOf, tipOf, onChoose, onGroup, onMoved, canDraw, onDrawn, onMenu, children }: MapPictureProps) {
  const { t } = useTranslation()
  const help = useId()
  const stage = useRef<MapStage | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const hears = useRef<HTMLDivElement>(null)
  const over = useRef<HTMLDivElement>(null)
  const [pointed, setPointed] = useState<{ mark: MapMark; at: Point } | null>(null)
  const [inView, setInView] = useState<readonly string[]>([])
  const [zoom, setZoom] = useState(1)
  /** Where the keyboard is: one stop of the tab key for the whole picture. */
  const [at, setAt] = useState<string | null>(null)
  /** The box that gets the focus as soon as it has its button. */
  const wanted = useRef<string | null>(null)
  const [said, setSaid] = useState('')

  const heard = useRef({ onChoose, onGroup, onMoved, onDrawn })
  useLayoutEffect(() => { heard.current = { onChoose, onGroup, onMoved, onDrawn } })
  const press = (mark: MapMark | null): void => {
    if (mark?.is === 'group' || (mark?.is === 'box' && mark.key.startsWith('group/'))) heard.current.onGroup(mark.key)
    else heard.current.onChoose(mark?.key ?? null)
  }
  const look = useCallback((): void => {
    const { current: own } = stage
    if (!own) return
    setInView(own.boxesInView().slice(0, MOST_BUTTONS).map(({ key }) => key))
    setZoom(own.sees().camera.zoom)
  }, [])
  // in this order: first the picture, then what lies over its edges, which says where everything fits, and then what it shows
  useLayoutEffect(() => {
    const own = (stage.current = new MapStage(canvas.current!, hears.current!, {
      onPoint: (mark, point) => setPointed((before) => (mark === null ? null : before?.mark.key === mark.key && Math.hypot(before.at.x - point.x, before.at.y - point.y) < 4 ? before : { mark, at: point })),
      onPress: press,
      onRest: look,
      onPaint({ x, y, zoom: near }, { width, height }) {
        if (!over.current) return
        over.current.style.transform = `translate(${width / 2 - x * near}px, ${height / 2 - y * near}px) scale(${near})`
        over.current.style.setProperty('--near', String(near))
      },
      onMoved: (key, to) => heard.current.onMoved(key, to),
      onDrawn: (from, to) => heard.current.onDrawn?.(from, to),
    }))
    void document.fonts?.ready.then(() => stage.current === own && own.hasLetters())
    return () => {
      own.close()
      stage.current = null
    }
  }, [look])
  const { top, right, bottom, left } = inset
  useLayoutEffect(() => {
    if (stage.current) Object.assign(stage.current, { inset: { top, right, bottom, left }, lid })
  }, [top, right, bottom, left, lid])
  useLayoutEffect(() => stage.current?.inPage(isInScrollingPage), [isInScrollingPage])
  useLayoutEffect(() => {
    if (stage.current) stage.current.canMove = canMove
  }, [canMove])
  useLayoutEffect(() => {
    if (stage.current) stage.current.canDraw = canDraw ?? null
  }, [canDraw])
  useLayoutEffect(() => {
    stage.current?.show(scene)
    look()
  }, [scene, look])
  const pointedKey = pointed?.mark.key ?? null
  useEffect(() => stage.current?.mark({ chosen, pointed: pointedKey, way: new Set() }), [chosen, pointedKey, scene, canDraw])

  const goTo = (key: string): void => (scene.box.has(key) ? stage.current?.goToBox(key) : stage.current?.goToLine(key))
  const focus = (key: string): void => {
    wanted.current = key
    setAt(key)
    stage.current?.bringBox(key)
  }
  useImperativeHandle(handle, () => ({
    closer: (factor) => stage.current?.zoomBy(factor),
    showAll: () => stage.current?.showAll(),
    goTo, focus,
    bring: (key) => (scene.box.has(key) ? stage.current?.bringBox(key) : stage.current?.bringLine(key)),
    svg: (title, lines) => stage.current?.asSvg({ title, lines }) ?? null,
    png: async (lines) => stage.current?.asPng(lines) ?? null,
  }))

  const stops = useMemo((): Map<string, Stop> => new Map([
    ...scene.groups.map(({ key, left: x, top: y, width }): [string, Stop] => [key, { key, spot: { x: x + width / 2, y: y + 20 }, width, height: 40, isOpen: true }]),
    ...scene.boxes.map((box): [string, Stop] => [box.key, { key: box.key, spot: { x: box.x, y: box.y }, width: box.width, height: heightAt(box, zoom), ...(box.holds !== undefined && { isOpen: false }) }]),
  ]), [scene, zoom])
  // the one that has the keyboard is there wherever somebody has moved the picture to
  const first = at !== null && stops.has(at) ? at : chosen !== null && stops.has(chosen) ? chosen : ([...stops.values()].filter(({ key, isOpen }) => isOpen || inView.includes(key)).sort(inReading)[0]?.key ?? [...stops.keys()][0])
  const shown = useMemo(() => {
    const keys = new Set([...inView, ...scene.groups.map(({ key }) => key), ...(first ? [first] : [])])
    return [...keys].flatMap((key) => stops.get(key) ?? []).sort(inReading)
  }, [inView, stops, scene, first])
  useLayoutEffect(() => {
    if (wanted.current === null) return
    const button = over.current?.querySelector<HTMLElement>(`[data-stop="${CSS.escape(wanted.current)}"]`)
    if (!button) return
    wanted.current = null
    button.focus({ preventScroll: true })
  }, [shown])

  const onKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey) return
    const { current: own } = stage
    const stop = stops.get((event.target as HTMLElement).dataset.stop ?? '')
    const direction = ARROWS[event.key]
    if (direction && stop && event.altKey) {
      const box = scene.box.get(stop.key)
      if (!canMove || !box || box.holds !== undefined) return
      const by = MOVES[event.shiftKey ? 'far' : 'near']
      own?.moveBox(stop.key, { x: box.x + SIDE[direction][0] * by.x, y: box.y + SIDE[direction][1] * by.y })
      wanted.current = stop.key
      setSaid(t('companyMap.graph.moved', { title: box.title }))
    } else if (event.altKey) return
    else if (direction && stop) {
      const next = nextIn(direction, stop.spot, [...stops.values()].filter(({ key }) => key !== stop.key).map(({ key, spot }) => ({ place: key, spot })))
      if (next) focus(next)
    } else if (event.key === '+' || event.key === '=') own?.zoomBy(STEP)
    else if (event.key === '-') own?.zoomBy(1 / STEP)
    else if (event.key === '0') own?.showAll()
    else if (event.key === 'Escape' && chosen !== null) onChoose(null)
    else return
    event.preventDefault()
  }

  const openMenu = (event: MouseEvent<HTMLElement>): void => {
    // with Shift it is the menu of the browser, as everywhere in the app
    if (!onMenu || (event.shiftKey && event.button === 2)) return
    event.preventDefault()
    stage.current?.letGo()
    setPointed(null)
    const stop = stops.get((event.target as HTMLElement).dataset.stop ?? '')
    const at = { x: event.clientX, y: event.clientY }
    if (stop) return onMenu(stop.isOpen === undefined ? { is: 'box', key: stop.key } : { is: 'group', key: stop.key }, at, null)
    const under = stage.current?.whatIsAt(event.clientX, event.clientY, (event.nativeEvent as PointerEvent).pointerType === 'touch' ? 14 : 2)
    if (under) onMenu(under.mark, at, under.place)
  }

  const tip = pointed && tipOf(pointed.mark)
  return (
    <div className="relative isolate min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-sunken" data-map-picture={scene.boxes.length}>
      <div ref={hears} tabIndex={-1} className="absolute inset-0 cursor-grab overflow-hidden outline-none select-none [-webkit-touch-callout:none]" role="group" aria-label={t('companyMap.graph.label')} aria-describedby={help} onKeyDown={onKey} onContextMenu={openMenu}>
        <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 size-full" />
        <div ref={over} className="pointer-events-none absolute top-0 left-0 size-0 origin-top-left">
          {shown.map(({ key, spot, width, height, isOpen }) => (
            <button
              key={key} type="button" tabIndex={key === first ? 0 : -1} data-stop={key} aria-label={labelOf(key)}
              {...(isOpen !== undefined && { 'aria-expanded': isOpen })} {...(key === chosen && { 'aria-current': 'true' as const })}
              onFocus={() => { setAt(key); stage.current?.bringBox(key) }}
              // the mouse and fingers press the picture; this is the keyboard, or a screen reader
              onClick={() => (isOpen === undefined ? onChoose(key) : onGroup(key))}
              style={{ left: spot.x - width / 2, top: spot.y - height / 2, width, height, borderRadius: 10 }}
              className="absolute bg-transparent outline-none focus-visible:[outline:calc(3px/var(--near,1))_solid_var(--accent-text)] focus-visible:[outline-offset:calc(2px/var(--near,1))]"
            />
          ))}
        </div>
      </div>
      <p id={help} className="sr-only">{t('companyMap.graph.help')}{canMove && ` ${t('companyMap.graph.helpMove')}`}</p>
      <p role="status" className="sr-only">{said}</p>
      {tip && tip.length > 0 && pointed && (
        <div aria-hidden="true" className="pointer-events-none absolute z-10 max-w-72 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-label-sm shadow-lift-1 wrap-anywhere" style={besides(pointed.at, hears.current)} data-map-tip="">
          {tip.map((line, i) => <p key={i} dir="auto" className={i === 0 ? 'font-medium' : 'text-secondary'}>{line}</p>)}
        </div>
      )}
      {children}
    </div>
  )
}
const inReading = (a: Stop, b: Stop): number => a.spot.y - b.spot.y || a.spot.x - b.spot.x
/** Beside the mouse, and on the other side of it where there is no room. */
function besides({ x, y }: Point, room: HTMLElement | null): { left?: number; right?: number; top?: number; bottom?: number } {
  const { clientWidth: width = 0, clientHeight: height = 0 } = room ?? {}
  return { ...(x > width - 300 ? { right: width - x + 12 } : { left: x + 14 }), ...(y > height - 90 ? { bottom: height - y + 12 } : { top: y + 16 }) }
}
