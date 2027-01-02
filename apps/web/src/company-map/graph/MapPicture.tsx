/**
 * The picture of the company map (GRF-1, ADR 0055): a canvas, and over what can be read a transparent button for each box, so that the keyboard and a screen
 * reader go through the same boxes. The mouse and fingers are heard by the canvas alone.
 */
import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { heightAt, type MapMark, MapStage, OPENS, type Place, type Scene } from '@nexgile/agent-picture/map'
import { type Direction, nextIn, type Point } from '@nexgile/agent-picture/stage'
import type { Looker } from './lookers'
import { Face } from './WhoLooks'

export interface PictureHandle {
  closer(factor: number): void
  showAll(): void
  /** Leads to a box or a line, near enough to be read. */
  goTo(key: string): void
  /** Shows all of these boxes, as far away as that needs. */
  goToWay(keys: readonly string[]): void
  /** Moves the picture only when something lies over it, or when it is not on the screen. */
  bring(key: string): void
  focus(key: string): void
  /** The box that stands nearest to this one, and is none of them. */
  nextTo(key: string, except: readonly string[]): string | null
  svg(title: string, lines: readonly string[]): string | null
  png(lines: readonly string[]): Promise<Blob | null>
  /** A file has all of the map, and not only the part that somebody looks at. */
  isWhole(): boolean
}
export interface MapPictureProps {
  handle?: Ref<PictureHandle>
  scene: Scene
  /** The box or the line that is open. */
  chosen: string | null
  /** The boxes and the lines of the way that somebody looks for. */
  way?: ReadonlySet<string>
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
  /** The next press says where this box goes. */
  placing?: string | null
  /** Somebody may draw a line from this box, and to it. */
  canDraw?: (key: string) => boolean
  onDrawn?: (from: string, to: string) => void
  /** The right button, a long press of a finger, or the key for menus: over a box, a line, or nothing. `at`: where on the page. `place`: for a new box. */
  onMenu?: (mark: MapMark | null, at: Point, place: Place | null) => void
  /** What is in the boxes of a large map, by their keys. Left out: the scene has it. */
  rows?: ReadonlyMap<string, readonly string[]>
  /** Somebody is so near to these boxes that they soon see what is in them. */
  onNear?: (keys: readonly string[]) => void
  /** Somebody uses the picture with the keyboard. */
  onKeys?: () => void
  /** Who else has one of these boxes open. */
  faces?: ReadonlyMap<string, readonly Looker[]>
  /** Over the picture. Its presses are not presses on the picture. */
  children?: ReactNode
}
/** Faces at one box. More are counted. */
const MOST_FACES = 3
/** So many buttons at once. Beyond it the picture shows too much to be read anyway, and the arrow keys bring the others. */
const MOST_BUTTONS = 150
export const STEP = 1.35
const NO_WAY: ReadonlySet<string> = new Set()
/** In the place of a key: whatever comes first. */
const ANY = ''
/** A little before a box opens, so that what is in it is there then. */
const NEAR = OPENS * 0.75
/** A smaller box is not much more than its name: the faces stand above it. */
const SMALL = 0.5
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
  /** What is seen of it, when that is more: from far away its name. */
  span?: { x: number; y: number; width: number; height: number }
  /** Of a group: whether it is open. */
  isOpen?: boolean
  /** It stands for many boxes that are too small from here: what it is called, and how many there are. */
  far?: string
}

export function MapPicture({ handle, scene, chosen, way = NO_WAY, inset, lid, isInScrollingPage, canMove, placing = null, labelOf, tipOf, onChoose, onGroup, onMoved, canDraw, onDrawn, onMenu, rows, onNear, onKeys, faces, children }: MapPictureProps) {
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
  /** Where the picture begins on the screen, and how near it is. */
  const corner = useRef({ x: 0, y: 0, zoom: 1 })
  const unit = useRef(1)
  /** What of the scene is drawn from here: all of it, or of a large one a part, or marks that stand for many. */
  const [drawn, setDrawn] = useState<Scene>(scene)
  const seen = useRef<Scene>(scene)

  const heard = useRef({ onChoose, onGroup, onMoved, onDrawn, onNear })
  useLayoutEffect(() => { heard.current = { onChoose, onGroup, onMoved, onDrawn, onNear } })
  const press = (mark: MapMark | null): void => {
    if (mark?.is === 'group' || (mark?.is === 'box' && mark.key.startsWith('group/'))) heard.current.onGroup(mark.key)
    else heard.current.onChoose(mark?.key ?? null)
  }
  const look = useCallback((): void => {
    const { current: own } = stage
    if (!own) return
    const keys = own.boxesInView().slice(0, MOST_BUTTONS).map(({ key }) => key)
    const { zoom: near } = own.sees().camera
    const next = own.shown()
    // what has the keyboard may not be there from this distance: the focus goes on to what stands for it, or to what came out of it
    const focused = over.current?.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.stop : undefined
    if (focused !== undefined && !next.box.has(focused) && (next.isFar || !next.groups.some(({ key }) => key === focused))) {
      const mark = own.markFor(focused)
      const spot = seen.current.box.get(focused)
      wanted.current = mark !== null && next.box.has(mark) ? mark : ((spot && nearest(next, spot)) ?? ANY)
    }
    seen.current = next
    setDrawn(next)
    setInView(keys)
    setZoom(near)
    if (near >= NEAR) heard.current.onNear?.(keys)
  }, [])
  /** The buttons over the picture as it is painted now. */
  const layOver = useCallback((): void => {
    const { x, y, zoom: near } = corner.current
    if (!over.current) return
    over.current.style.transform = `translate(${x}px, ${y}px) scale(${near / unit.current})`
    over.current.style.setProperty('--near', String(near / unit.current))
  }, [])
  // in this order: first the picture, then what lies over its edges, which says where everything fits, and then what it shows
  useLayoutEffect(() => {
    const own = (stage.current = new MapStage(canvas.current!, hears.current!, {
      onPoint: (mark, point) => setPointed((before) => (mark === null ? null : before?.mark.key === mark.key && Math.hypot(before.at.x - point.x, before.at.y - point.y) < 4 ? before : { mark, at: point })),
      onPress: press,
      onRest: look,
      onPaint({ x, y, zoom: near }, { width, height }) {
        corner.current = { x: width / 2 - x * near, y: height / 2 - y * near, zoom: near }
        layOver()
      },
      onMoved: (key, to) => heard.current.onMoved(key, to),
      onDrawn: (from, to) => heard.current.onDrawn?.(from, to),
    }))
    void document.fonts?.ready.then(() => stage.current === own && own.hasLetters())
    return () => {
      own.close()
      stage.current = null
    }
  }, [look, layOver])
  const ofBox = unitAt(zoom)
  useLayoutEffect(() => {
    unit.current = ofBox
    layOver()
  }, [ofBox, layOver])
  const { top, right, bottom, left } = inset
  useLayoutEffect(() => {
    if (stage.current) Object.assign(stage.current, { inset: { top, right, bottom, left }, lid })
  }, [top, right, bottom, left, lid])
  useLayoutEffect(() => stage.current?.inPage(isInScrollingPage), [isInScrollingPage])
  useLayoutEffect(() => {
    if (stage.current) Object.assign(stage.current, { canMove, placing })
  }, [canMove, placing])
  useLayoutEffect(() => {
    if (stage.current) stage.current.canDraw = canDraw ?? null
  }, [canDraw])
  useLayoutEffect(() => {
    stage.current?.show(scene)
    look()
  }, [scene, look])
  useLayoutEffect(() => {
    if (!rows) return
    stage.current?.fill(rows)
    look()
  }, [rows, look])
  const pointedKey = pointed?.mark.key ?? null
  useEffect(() => stage.current?.mark({ chosen, pointed: pointedKey, way }), [chosen, pointedKey, way, scene, canDraw])

  const goTo = (key: string): void => (scene.box.has(key) ? stage.current?.goToBox(key) : stage.current?.goToLine(key))
  const buttonOf = (key: string): HTMLElement | null => over.current?.querySelector<HTMLElement>(`[data-stop="${CSS.escape(key)}"]`) ?? null
  const focus = (key: string): void => {
    setAt(key)
    stage.current?.bringBox(key)
    // it may have its button already, and then nothing is drawn anew that would give it the focus
    const button = buttonOf(key)
    wanted.current = button ? null : key
    button?.focus({ preventScroll: true })
  }
  useImperativeHandle(handle, () => ({
    closer: (factor) => stage.current?.zoomToMark(factor, mark),
    showAll: () => stage.current?.showAll(),
    goTo, focus,
    nextTo: (key, except) => { const box = scene.box.get(key); return box ? nearest(scene, box, except) : null },
    goToWay: (keys) => stage.current?.goToWay(keys),
    bring: (key) => (scene.box.has(key) ? stage.current?.bringBox(key) : stage.current?.bringLine(key)),
    svg: (title, lines) => stage.current?.asSvg({ title, lines }) ?? null,
    png: async (lines) => stage.current?.asPng(lines) ?? null,
    isWhole: () => stage.current?.hasAllInFile() ?? true,
  }))

  const stops = useMemo((): Map<string, Stop> => new Map([
    // from far away the whole group is a mark, and its head is too small to be pressed
    ...(drawn.isFar ? [] : drawn.groups).map(({ key, left: x, top: y, width }): [string, Stop] => [key, { key, spot: { x: x + width / 2, y: y + 20 }, width, height: 40, isOpen: true }]),
    ...drawn.boxes.map((box): [string, Stop] => [box.key, {
      key: box.key, spot: { x: box.x, y: box.y }, width: box.width, height: heightAt(box, zoom), ...(zoom < SMALL && stage.current && { span: stage.current.spanOf(drawn, box, zoom) }), ...(isFarMark(scene, box.key) ? { far: `${box.title}, ${box.under}` } : box.holds !== undefined && { isOpen: false }),
    }]),
  ]), [scene, drawn, zoom])
  // the one that has the keyboard is there wherever somebody has moved the picture to
  const mark = stage.current?.markFor(chosen) ?? chosen
  const first = at !== null && stops.has(at) ? at : mark !== null && stops.has(mark) ? mark : (inReading([...stops.values()].filter(({ key, isOpen }) => isOpen || inView.includes(key)))[0]?.key ?? [...stops.keys()][0])
  const shown = useMemo(() => {
    const keys = new Set([...inView, ...drawn.groups.map(({ key }) => key), ...(first ? [first] : [])])
    return inReading([...keys].flatMap((key) => stops.get(key) ?? []))
  }, [inView, stops, drawn, first])
  useLayoutEffect(() => {
    if (wanted.current === ANY) wanted.current = first ?? null
    if (wanted.current === null) return
    const button = buttonOf(wanted.current)
    if (!button) return
    wanted.current = null
    button.focus({ preventScroll: true })
  }, [shown, first])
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
      // along a line first, so that somebody who sees no picture comes from a thing to what belongs to it. With Shift, and where no line goes: the nearest box
      const along = new Map(event.shiftKey ? [] : drawn.lines.flatMap(({ key, from, to }): [string, string][] => (from === to ? [] : from === stop.key ? [[to, key]] : to === stop.key ? [[from, key]] : [])))
      const others = [...stops.values()].filter(({ key }) => key !== stop.key).map(({ key, spot }) => ({ place: key, spot }))
      const next = nextIn(direction, stop.spot, others.filter(({ place }) => along.has(place))) ?? nextIn(direction, stop.spot, others)
      const line = next === null ? undefined : along.get(next)
      setSaid(line === undefined ? '' : (tipOf({ is: 'line', key: line })[0] ?? ''))
      if (next) focus(next)
    } else if (event.key === '+' || event.key === '=') own?.zoomToMark(STEP, stop?.key ?? mark)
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
    if (stop?.far !== undefined) return
    if (stop) return onMenu(stop.isOpen === undefined ? { is: 'box', key: stop.key } : { is: 'group', key: stop.key }, at, null)
    const under = stage.current?.whatIsAt(event.clientX, event.clientY, (event.nativeEvent as PointerEvent).pointerType === 'touch' ? 14 : 2)
    if (under && under.mark?.is !== 'far') onMenu(under.mark, at, under.place)
  }

  /** From far away they stand at the mark that stands for the box. */
  const people = new Map<string, Looker[]>()
  for (const [key, some] of faces ?? []) {
    const mark = stage.current?.markFor(key) ?? key
    if (stops.has(mark)) people.set(mark, [...(people.get(mark) ?? []), ...some])
  }
  const far = pointed?.mark.is === 'far' ? drawn.box.get(pointed.mark.key) : undefined
  const tip = far ? [far.title, far.under, t('companyMap.graph.far.tip')] : pointed && tipOf(pointed.mark)
  return (
    <div className="relative isolate min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-sunken" data-map-picture={scene.boxes.length} data-map-far={drawn.isFar}>
      <div ref={hears} tabIndex={-1} className="absolute inset-0 cursor-grab overflow-hidden outline-none select-none [-webkit-touch-callout:none]" role="application" aria-label={t('companyMap.graph.label')} aria-describedby={help} onKeyDown={onKey} onContextMenu={openMenu}>
        <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 size-full" />
        <div ref={over} className="pointer-events-none absolute top-0 left-0 size-0 origin-top-left">
          {shown.map(({ key, spot, width, height, span = { x: spot.x - width / 2, y: spot.y - height / 2, width, height }, isOpen, far: of }) => (
            <button
              key={key} type="button" tabIndex={key === first ? 0 : -1} data-stop={key} data-over-picture="" aria-label={of === undefined ? labelOf(key) : t('companyMap.graph.far.label', { name: of })}
              {...(isOpen !== undefined && { 'aria-expanded': isOpen })} {...(key === chosen && { 'aria-current': 'true' as const })}
              onFocus={({ currentTarget }) => { setAt(key); stage.current?.bringBox(key); if (currentTarget.matches(':focus-visible')) onKeys?.() }}
              // the mouse and fingers press the picture; this is the keyboard, or a screen reader
              onClick={() => (placing !== null ? scene.box.has(key) && stage.current?.moveBox(placing, scene.box.get(key)!) : of !== undefined ? stage.current?.goInto(key) : isOpen === undefined ? onChoose(key) : onGroup(key))}
              style={{ left: span.x * ofBox, top: span.y * ofBox, width: span.width * ofBox, height: span.height * ofBox, borderRadius: 10 * ofBox }}
              className="absolute bg-transparent outline-none focus-visible:[outline:calc(3px/var(--near,1))_solid_var(--accent-text)] focus-visible:[outline-offset:calc(2px/var(--near,1))]"
            />
          ))}
          {[...people].map(([key, people]) => {
            const { spot, width, height } = stops.get(key)!
            return (
              <div key={key} aria-hidden="true" className="absolute flex w-max gap-0.5 [transform:translate(-100%,calc(-50%-var(--lift)/var(--near,1)))_scale(calc(1/var(--near,1)))] origin-right" style={{ left: (spot.x + width / 2) * ofBox, top: (spot.y - height / 2) * ofBox, '--lift': zoom < SMALL && !drawn.isFar ? '16px' : '0px' } as CSSProperties} data-faces-at={key}>
                {people.slice(0, people.length > MOST_FACES ? MOST_FACES - 1 : MOST_FACES).map((person) => <span key={person.id} className="rounded-full bg-raised shadow-lift-1"><Face person={person} className="size-6" /></span>)}
                {people.length > MOST_FACES && <span className="rounded-full bg-raised shadow-lift-1"><span className="grid size-6 place-items-center rounded-full bg-fill-hover text-[0.625rem] font-semibold">+{people.length - MOST_FACES + 1}</span></span>}
              </div>
            )
          })}
        </div>
      </div>
      <p id={help} className="sr-only">{t('companyMap.graph.help')}</p>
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
/**
 * A pixel of the picture in pixels of the buttons: about what it is on the screen, and never more than one. From far away a group is 30,000 pixels wide. Were its button as
 * large and made small by its parent alone, a browser that keeps what it has painted in its own size (WebKit) would take seconds for the line around what has the focus.
 */
const unitAt = (zoom: number): number => (zoom > 0 && zoom < 1 ? 2 ** Math.round(Math.log2(zoom)) : 1)
/** A mark of the picture from far away. A box of the map, also a folded group, is none. */
const isFarMark = (scene: Scene, key: string): boolean => !scene.box.has(key)
const nearest = ({ boxes }: Scene, { x, y }: Point, except: readonly string[] = []): string | null => {
  const left = boxes.filter(({ key }) => !except.includes(key))
  return left.length === 0 ? null : left.reduce((best, box) => (Math.hypot(box.x - x, box.y - y) < Math.hypot(best.x - x, best.y - y) ? box : best)).key
}
/** As a page is read: row after row, and in a row from the left. What begins above the middle of the first of a row still stands in that row. */
const inReading = (stops: readonly Stop[]): Stop[] => {
  const top = ({ spot, height }: Stop): number => spot.y - height / 2
  const rows: Stop[][] = []
  for (const stop of stops.toSorted((a, b) => top(a) - top(b))) {
    const row = rows.at(-1)
    if (row && top(stop) < row[0]!.spot.y) row.push(stop)
    else rows.push([stop])
  }
  return rows.flatMap((row) => row.toSorted((a, b) => a.spot.x - b.spot.x))
}
/** Beside the mouse, and on the other side of it where there is no room. */
function besides({ x, y }: Point, room: HTMLElement | null): { left?: number; right?: number; top?: number; bottom?: number } {
  const { clientWidth: width = 0, clientHeight: height = 0 } = room ?? {}
  return { ...(x > width - 300 ? { right: width - x + 12 } : { left: x + 14 }), ...(y > height - 90 ? { bottom: height - y + 12 } : { top: y + 16 }) }
}
