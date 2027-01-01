/** The place where the company map is drawn (GRF-1): `PictureStage` with its boxes and lines, and a box that somebody may move. */
import { type Camera, type Edges, inPicture, onScreen, type Point, seesAll, type Size } from '../stage/camera.ts'
import { type Held, PictureStage, type StageEvents } from '../stage/stage.ts'
import { BOX, type Place } from './arrange.ts'
import { draw, mapLookOf, measureWith } from './canvas.ts'
import { Distances, isLarge, nearEnough } from './far.ts'
import { NOTHING, type Scene, type SceneBox } from './scene.ts'
import { isSameMark, type MapLook, type MapMark, type MapMarked, markAt, type Measure, portsOf, type Rect, rectOf, type Shape, shapesOf, spanOf, UNMARKED } from './shapes.ts'
import { svgOf, type SvgText } from './svg.ts'

export interface MapEvents extends StageEvents<MapMark> {
  /** Every time it is drawn: what lies over the picture goes with it. */
  onPaint(camera: Camera, size: Size): void
  /** Somebody let go of a box here: its place as `Scene.places` has it. */
  onMoved(key: string, to: Place): void
  /** Somebody drew a line from one box to another one. */
  onDrawn?(from: string, to: string): void
}
/** Nobody can read anything when it is nearer. */
const MOST = 3
/** Not nearer than this, when somebody is led to a box. */
const READABLE = 1
/** From here on it can be read as it is. */
const SEEN = 0.8
/** Boxes stand on a fine grid, so that two beside each other are easily at the same height. */
const GRID = 8
/** With less room than this, in pixels, nobody sees anything between what lies over the picture. */
const LEAST = 100
/** So much room, in pixels, stays around a box that somebody is led to when it was seen in part. */
const AIR = 16
/** A canvas larger than this is refused by some browsers. */
const LARGEST = 8000
/** So near to the beginning of a line, in pixels, a press means it. */
const AT_PORT = { mouse: 9, touch: 16 } as const

export class MapStage extends PictureStage<MapMark, MapLook> {
  private scene: Scene = NOTHING
  /** Of a picture with thousands of boxes: what of it is seen from where somebody looks at it. */
  private distances: Distances | null = null
  /** What is in the boxes, for a picture that does not hold it itself. */
  private rows: ReadonlyMap<string, readonly string[]> | null = null
  private filled = new WeakMap<Scene, Scene>()
  private marked: MapMarked = UNMARKED
  private widths: Measure = (text, size) => text.length * size * 0.6
  private measures = ''
  /** Somebody may move boxes here. */
  canMove = false
  /** Between which boxes somebody may draw a line. */
  canDraw: ((key: string) => boolean) | null = null
  private isInScrollingPage = false
  /** What lies over the picture at its edges, in pixels: nothing that somebody is led to stands below it. */
  inset = { top: 0, right: 0, bottom: 0, left: 0 }
  /** The part of its height, from below, over which a sheet lies on a small screen. */
  lid = 0

  constructor(canvas: HTMLCanvasElement, hears: HTMLElement, private readonly told: MapEvents) {
    super(canvas, { onPoint: (mark, at) => told.onPoint(mark, at), onPress: (mark, at) => (mark?.is === 'far' && this.placing === null ? this.goInto(mark.key) : this.press(mark, at)), onRest: (seen) => told.onRest(seen) }, hears)
    this.open()
  }

  /** Whether the page around the picture scrolls: then the wheel and one finger are for the page until somebody has come closer. */
  inPage(scrolls: boolean): void {
    this.isInScrollingPage = scrolls
    this.hears.style.touchAction = scrolls && this.sees().isAll ? 'pan-y' : 'none'
  }
  show(scene: Scene): void {
    this.scene = scene
    this.distances = isLarge(scene) ? new Distances(scene) : null
    this.distances?.hold(this.marked.way)
    this.changed()
  }
  /** What stands in these boxes, for whoever comes near to them. The picture stays as it is. */
  fill(rows: ReadonlyMap<string, readonly string[]>): void {
    this.rows = rows
    this.filled = new WeakMap()
    this.draw()
  }
  /** What is drawn from here: everything, or of a large picture a part of it, or marks that stand for many. */
  shown(camera: Camera = this.sees().camera): Scene {
    const scene = this.distances?.at(camera, this.size) ?? this.scene
    if (!this.rows || scene.isFar) return scene
    const there = this.filled.get(scene)
    if (there) return there
    const { rows } = this
    const box = new Map([...scene.box].map(([key, one]) => [key, rows.has(key) ? { ...one, rows: rows.get(key)! } : one]))
    const filled = { ...scene, box, boxes: scene.boxes.map(({ key }) => box.get(key)!), lines: scene.lines.map((line) => ({ ...line, a: box.get(line.from) ?? line.a, b: box.get(line.to) ?? line.b })) }
    this.filled.set(scene, filled)
    return filled
  }
  /** The mark that stands for this box from here, or the box itself. */
  markFor(key: string | null): string | null {
    return this.distances?.markOf(key, this.sees().camera, this.size) ?? key
  }
  /** Closer to a mark that stands for many, until something of what is in it is seen. */
  goInto(key: string): void {
    const mark = this.shown().box.get(key)
    if (!mark) return
    const { x, y, zoom } = seesAll({ left: mark.x - mark.width / 2, right: mark.x + mark.width / 2, top: mark.y - mark.height / 2, bottom: mark.y + mark.height / 2 }, this.free(), READABLE)
    const near = nearEnough(this.size)
    let to = Math.max(zoom, Math.min(this.sees().camera.zoom * 1.25, near))
    // all of it on the screen may still be the same mark, only larger
    while (to < near && this.shown({ x, y, zoom: to }).box.has(key)) to = Math.min(to * 1.1, near)
    this.lookAt({ x, y }, to)
  }
  mark(marked: Pick<MapMarked, 'chosen' | 'pointed' | 'way'>): void {
    const ports = [marked.pointed, marked.chosen].find((key) => key !== null && this.scene.box.has(key) && this.canDraw?.(key)) ?? null
    this.marked = { ...this.marked, ...marked, ports }
    this.distances?.hold(marked.way)
    this.draw()
  }
  /** The next press says where this box goes, for whoever cannot pull it. */
  placing: string | null = null
  private press(mark: MapMark | null, at: Point): void {
    if (this.placing === null) return this.told.onPress(mark, at)
    const spot = inPicture(this.camera, this.size, at)
    this.moveBox(this.placing, { x: Math.round(spot.x / GRID) * GRID, y: Math.round(spot.y / GRID) * GRID })
  }
  /** What lies under this point of the page, and which place it is for a new box. */
  whatIsAt(x: number, y: number, slack = 2): { mark: MapMark | null; place: Place } {
    const { left, top } = this.canvas.getBoundingClientRect()
    const at = { x: x - left, y: y - top }
    const spot = inPicture(this.camera, this.size, at)
    return { mark: this.under(at, slack), place: { x: Math.round(spot.x / GRID) * GRID, y: Math.round(spot.y / GRID) * GRID } }
  }

  /** What is seen when somebody is led to this box: near enough to be read, and no farther away than they are now. Nothing moves when it is seen well already. */
  goToBox(key: string): void {
    const box = this.scene.box.get(key)
    if (!box) return
    const { zoom } = this.sees().camera
    if (zoom < SEEN || !this.isFree(box)) this.lookAt(box, Math.max(zoom, READABLE))
  }
  /** Both ends of this line are seen. */
  goToLine(key: string): void {
    const line = this.scene.lines.find((one) => one.key === key)
    if (line) this.goToAll([line.a, line.b])
  }
  /** All the boxes of a way are seen, as near as that is possible. */
  goToWay(keys: readonly string[]): void {
    const boxes = keys.flatMap((key) => this.scene.box.get(key) ?? [])
    if (boxes.length > 0) this.goToAll(boxes)
  }
  private goToAll(spots: readonly Point[]): void {
    const edges = { left: Math.min(...spots.map(({ x }) => x)) - BOX.width, right: Math.max(...spots.map(({ x }) => x)) + BOX.width, top: Math.min(...spots.map(({ y }) => y)) - BOX.height, bottom: Math.max(...spots.map(({ y }) => y)) + BOX.height }
    const { x, y, zoom } = seesAll(edges, this.free(), READABLE)
    this.lookAt({ x, y }, zoom)
  }
  /** What lies over each edge now. Would it leave nothing, as for a moment when the page gets another size, it does not count. */
  private over(): MapStage['inset'] {
    const { top, right, left } = this.inset
    const bottom = Math.max(this.inset.bottom, this.size.height * this.lid)
    const [isWide, isHigh] = [this.size.width - left - right >= LEAST, this.size.height - top - bottom >= LEAST]
    return { left: isWide ? left : 0, right: isWide ? right : 0, top: isHigh ? top : 0, bottom: isHigh ? bottom : 0 }
  }
  private free(): Size {
    const { top, right, bottom, left } = this.over()
    return { width: this.size.width - left - right, height: this.size.height - top - bottom }
  }
  /** This place is in the middle of what is free. */
  protected override around({ x, y }: Point, zoom: number): Camera {
    const { top, right, bottom, left } = this.over()
    return { x: x + (right - left) / 2 / zoom, y: y + (bottom - top) / 2 / zoom, zoom }
  }
  private lookAt(spot: Point, zoom: number): void {
    this.goTo(this.around(spot, zoom))
  }
  /** Closer to this box, or to the middle of this line. */
  zoomToMark(factor: number, key: string | null): void {
    const line = key === null ? undefined : this.scene.lines.find((one) => one.key === key)
    this.zoomTo(factor, line ? { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 } : key === null ? null : (this.scene.box.get(key) ?? this.shown().box.get(key) ?? null))
  }
  /** Goes there when it is not on the screen with all of it: of what is seen in part, no farther than is needed for the rest. */
  bringBox(key: string): void {
    const box = this.scene.box.get(key) ?? this.shown().box.get(key)
    if (!box || this.isFree(box)) return
    const { camera, size } = this.sees()
    const [{ top, right, bottom, left }, free] = [this.over(), this.free()]
    const { x, y, width, height } = rectOf(box, camera, size)
    const isSeen = x + width > left && y + height > top && x < size.width - right && y < size.height - bottom
    if (!isSeen || width + 2 * AIR > free.width || height + 2 * AIR > free.height) return this.lookAt(box, camera.zoom)
    const by = (from: number, to: number, least: number, most: number): number => (from < least ? from - least : Math.max(to - most, 0))
    this.pan(by(x, x + width, left + AIR, size.width - right - AIR), by(y, y + height, top + AIR, size.height - bottom - AIR))
  }
  /** Goes there when none of its ends is seen. */
  bringLine(key: string): void {
    const line = this.scene.lines.find((one) => one.key === key)
    if (line && !this.isFree(line.a) && !this.isFree(line.b)) this.goToLine(key)
  }
  /** All of it is on the screen, and nothing lies over it. */
  private isFree(box: SceneBox): boolean {
    const { camera, size } = this.sees()
    const { top, right, bottom, left } = this.over()
    const { x, y, width, height } = rectOf(box, camera, size)
    return x >= left && y >= top && x + width <= size.width - right && y + height <= size.height - bottom
  }
  /** The boxes that are on the screen now, those with the most lines first. */
  boxesInView(): SceneBox[] {
    const { camera, size } = this.sees()
    return this.shown(camera).boxes.filter((box) => {
      const { x, y, width, height } = rectOf(box, camera, size)
      return x + width > 0 && y + height > 0 && x < size.width && y < size.height
    }).sort((a, b) => b.lines - a.lines || (a.key < b.key ? -1 : 1))
  }
  /** What is seen of a box of this scene from there, in the picture: from far away its name is wider than it is. */
  spanOf = (scene: Scene, box: SceneBox, zoom: number): Rect => spanOf(scene, box, zoom, this.widths)
  /** Moves the picture by so many pixels, as the arrow keys do. */
  pan(x: number, y: number): void {
    const { camera } = this.sees()
    this.goTo({ ...camera, x: camera.x + x / camera.zoom, y: camera.y + y / camera.zoom })
  }

  // --- Files ------------------------------------------------------------------------------------------------------------------------------------

  /** Whether a file has all of the map. */
  hasAllInFile = (): boolean => this.distances === null
  /** All of the map, with every box large enough to be read. `most`: no side is longer. */
  private whole(most: number): { shapes: Shape[]; size: Size } | null {
    if (!this.look || this.scene.boxes.length === 0) return null
    // thousands of boxes on one sheet are nothing that somebody can read: it is the part that they look at
    if (this.distances) {
      const { camera, size } = this.sees()
      return { size, shapes: this.shapesFrom(camera, size, this.look, { ...this.marked, pointed: null, held: null, ports: null, drawn: null }) }
    }
    const edge = 32
    const { left, top, right, bottom }: Edges = this.scene.edges
    const zoom = Math.min(1, most / (right - left + 2 * edge), most / (bottom - top + 2 * edge))
    const size = { width: Math.ceil((right - left + 2 * edge) * zoom), height: Math.ceil((bottom - top + 2 * edge) * zoom) }
    const camera = { x: (left + right) / 2, y: (top + bottom) / 2, zoom }
    return { size, shapes: shapesOf(this.scene, camera, size, this.look, { ...this.marked, pointed: null, held: null, ports: null, drawn: null }, this.widths) }
  }
  asSvg(words: SvgText): string | null {
    const whole = this.whole(Infinity)
    return whole && svgOf(whole.shapes, whole.size, this.look!, words)
  }
  /** Twice as fine as the screen, when the browser can make one so large. Null: it makes none. */
  async asPng(lines: readonly string[]): Promise<Blob | null> {
    const whole = this.whole(LARGEST)
    if (!whole) return null
    const foot = lines.length * 18 + 20
    const fine = Math.min(2, LARGEST / whole.size.width, LARGEST / (whole.size.height + foot))
    return this.filed(lines, this.look!, (ctx) => draw(ctx, whole.shapes, whole.size, this.look!.font), whole.size, fine)
  }

  /** A box goes there, or to the nearest place where it lies on no other one. */
  moveBox(key: string, to: Place): void {
    const box = this.scene.box.get(key)
    if (!box || !this.canMove) return
    const { x, y } = freeNear(this.scene, key, to)
    this.told.onMoved(key, { x: x - box.from.x, y: y - box.from.y })
  }

  // --- What the stage asks ---------------------------------------------------------------------------------------------------------------------

  protected all = (): Camera => {
    const { top, right, bottom, left } = this.over()
    const { x, y, zoom } = seesAll(this.scene.edges, this.free())
    return { x: x + (right - left) / 2 / zoom, y: y + (bottom - top) / 2 / zoom, zoom }
  }
  protected limits = (all: Camera): { least: number; most: number } => ({ least: Math.min(all.zoom * 0.7, 0.7), most: MOST })
  protected dressed(room: HTMLElement): MapLook {
    const look = mapLookOf(room)
    if (look.font !== this.measures) {
      this.widths = measureWith(look.font)
      this.measures = look.font
    }
    return look
  }
  /** The letters of the page have come: every width is asked anew. */
  hasLetters(): void {
    this.measures = ''
    this.dress()
  }
  protected isSame = isSameMark
  protected paint(ctx: CanvasRenderingContext2D, camera: Camera, size: Size, look: MapLook): void {
    draw(ctx, this.shapesFrom(camera, size, look, this.marked), size, look.font)
  }
  private shapesFrom(camera: Camera, size: Size, look: MapLook, marked: MapMarked): Shape[] {
    const scene = this.shown(camera)
    // a mark that stands for many is lit when what somebody has opened is in it
    const seen = scene.isFar && this.distances ? { ...marked, chosen: this.distances.markOf(marked.chosen, camera, size), way: this.distances.wayOf(marked.way, camera, size), ports: null } : marked
    return shapesOf(scene, camera, size, look, seen, this.widths)
  }
  protected override painted = (camera: Camera, size: Size): void => this.told.onPaint(camera, size)
  protected under = (at: Point, slack: number): MapMark | null => (this.portAt(at, slack > 2) === null ? markAt(this.shown(this.camera), this.camera, this.size, at, slack) : { is: 'box', key: this.marked.ports! })
  /** The beginning of a line on which this point lies. */
  private portAt(at: Point, isTouch: boolean): Point | null {
    const box = this.marked.ports === null ? undefined : this.shown(this.camera).box.get(this.marked.ports)
    const far = AT_PORT[isTouch ? 'touch' : 'mouse']
    return (box && portsOf(this.shown(this.camera), box, this.camera, this.size).find((port) => { const { x, y } = onScreen(this.camera, this.size, port); return Math.hypot(x - at.x, y - at.y) <= far })) ?? null
  }
  protected override cursorAt = (mark: MapMark | null, at: Point): string => (this.portAt(at, false) === null ? (mark ? 'pointer' : 'grab') : 'crosshair')
  protected override letsFingerPass(): boolean {
    return this.isInScrollingPage
  }
  /** Where nothing scrolls the wheel has nothing else to do. */
  protected override hasWheel = (): boolean => !this.isInScrollingPage || this.hears.contains(document.activeElement)
  private draws(key: string, from: Point): Held {
    return {
      to: (point) => {
        const mark = markAt(this.shown(this.camera), this.camera, this.size, point, 4)
        this.marked = { ...this.marked, drawn: { from, at: inPicture(this.camera, this.size, point), to: mark?.is === 'box' && mark.key !== key && this.canDraw?.(mark.key) ? mark.key : null } }
        this.draw()
      },
      end: (isDone) => {
        const to = this.marked.drawn?.to
        this.marked = { ...this.marked, drawn: null }
        this.draw()
        if (isDone && to) this.told.onDrawn?.(key, to)
      },
    }
  }
  /** A finger moves the picture; only the box that is open goes with it. */
  protected override holds(mark: MapMark, at: Point, isTouch: boolean): Held | null {
    const box = mark.is === 'box' ? this.scene.box.get(mark.key) : undefined
    const port = this.portAt(at, isTouch)
    if (box && port) return this.draws(box.key, port)
    if (!this.canMove || !box || (isTouch && this.marked.chosen !== box.key)) return null
    const start = inPicture(this.camera, this.size, at)
    const spot = (to: Point): Place => {
      const now = inPicture(this.camera, this.size, to)
      return { x: Math.round((box.x + now.x - start.x) / GRID) * GRID, y: Math.round((box.y + now.y - start.y) / GRID) * GRID }
    }
    let last = { x: box.x, y: box.y }
    return {
      to: (point) => {
        last = spot(point)
        this.marked = { ...this.marked, held: { key: box.key, at: last } }
        this.draw()
      },
      end: (isDone) => {
        this.marked = { ...this.marked, held: null }
        this.draw()
        if (isDone && (last.x !== box.x || last.y !== box.y)) this.moveBox(box.key, last)
      },
    }
  }
}

/** The nearest place to this one where the box lies on no other. */
export function freeNear(scene: Scene, key: string, place: Place): Place {
  const others = scene.boxes.filter((box) => box.key !== key)
  const isFree = ({ x, y }: Place): boolean => others.every((box) => Math.abs(box.x - x) >= BOX.width + GRID || Math.abs(box.y - y) >= BOX.height + GRID)
  for (let ring = 0; ring < 200; ring++) {
    let best: (Place & { far: number }) | null = null
    for (let c = -ring; c <= ring; c++) {
      for (let r = -ring; r <= ring; r++) {
        if (Math.max(Math.abs(c), Math.abs(r)) !== ring) continue
        const spot = { x: place.x + c * GRID, y: place.y + r * GRID }
        const far = Math.hypot(c, r)
        if ((!best || far < best.far) && isFree(spot)) best = { ...spot, far }
      }
    }
    if (best) return { x: best.x, y: best.y }
  }
  return place
}
