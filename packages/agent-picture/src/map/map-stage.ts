/** The place where the company map is drawn (GRF-1): `PictureStage` with its boxes and lines, and a box that somebody may move. */
import { type Camera, type Edges, inPicture, onScreen, type Point, seesAll, type Size } from '../stage/camera.ts'
import { type Held, PictureStage, type StageEvents } from '../stage/stage.ts'
import { BOX, type Place } from './arrange.ts'
import { draw, mapLookOf, measureWith } from './canvas.ts'
import { NOTHING, type Scene } from './scene.ts'
import { isSameMark, type MapLook, type MapMark, type MapMarked, markAt, type Measure, type Shape, shapesOf, UNMARKED } from './shapes.ts'
import { svgOf, type SvgText } from './svg.ts'

export interface MapEvents extends StageEvents<MapMark> {
  /** Every time it is drawn: what lies over the picture goes with it. */
  onPaint(camera: Camera, size: Size): void
  /** Somebody let go of a box here. */
  onMoved(key: string, to: Place): void
}
/** Nobody can read anything when it is nearer. */
const MOST = 3
/** Not nearer than this, when somebody is led to a box. */
const READABLE = 1
/** Boxes stand on a fine grid, so that two beside each other are easily at the same height. */
const GRID = 8
/** A canvas larger than this is refused by some browsers. */
const LARGEST = 8000

export class MapStage extends PictureStage<MapMark, MapLook> {
  private scene: Scene = NOTHING
  private marked: MapMarked = UNMARKED
  private widths: Measure = (text, size) => text.length * size * 0.6
  private measures = ''
  /** Who may move boxes, and whether the page around it scrolls. */
  canMove = false
  isInScrollingPage = false

  constructor(canvas: HTMLCanvasElement, hears: HTMLElement, private readonly told: MapEvents) {
    super(canvas, told, hears)
    this.open()
  }

  show(scene: Scene): void {
    this.scene = scene
    this.changed()
  }
  mark(marked: Omit<MapMarked, 'held'>): void {
    this.marked = { ...marked, held: this.marked.held }
    this.draw()
  }

  /** What is seen when somebody is led to this box: near enough to be read, and no farther away than they are now. */
  goToBox(key: string, { inset = 0 }: { inset?: number } = {}): void {
    const box = this.scene.box.get(key)
    if (!box) return
    const { camera } = this.sees()
    const zoom = Math.max(camera.zoom, READABLE)
    this.goTo({ x: box.x + inset / 2 / zoom, y: box.y, zoom })
  }
  /** Whether a box is on the screen with all of it. */
  isInView(key: string): boolean {
    const box = this.scene.box.get(key)
    if (!box) return false
    const { camera, size } = this.sees()
    const { x, y } = onScreen(camera, size, box)
    const [w, h] = [(box.width / 2) * camera.zoom, (box.height / 2) * camera.zoom]
    return x - w >= 0 && y - h >= 0 && x + w <= size.width && y + h <= size.height
  }
  /** Moves the picture by so many pixels, as the arrow keys do. */
  pan(x: number, y: number): void {
    const { camera } = this.sees()
    this.goTo({ ...camera, x: camera.x + x / camera.zoom, y: camera.y + y / camera.zoom })
  }

  // --- Files ------------------------------------------------------------------------------------------------------------------------------------

  /** All of the map, with every box large enough to be read. `most`: no side is longer. */
  private whole(most: number): { shapes: Shape[]; size: Size } | null {
    if (!this.look || this.scene.boxes.length === 0) return null
    const edge = 32
    const { left, top, right, bottom }: Edges = this.scene.edges
    const zoom = Math.min(1, most / (right - left + 2 * edge), most / (bottom - top + 2 * edge))
    const size = { width: Math.ceil((right - left + 2 * edge) * zoom), height: Math.ceil((bottom - top + 2 * edge) * zoom) }
    const camera = { x: (left + right) / 2, y: (top + bottom) / 2, zoom }
    return { size, shapes: shapesOf(this.scene, camera, size, this.look, { ...this.marked, pointed: null, held: null }, this.widths) }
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

  // --- What the stage asks ---------------------------------------------------------------------------------------------------------------------

  protected all = (): Camera => seesAll(this.scene.edges, this.size)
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
    draw(ctx, shapesOf(this.scene, camera, size, look, this.marked, this.widths), size, look.font)
  }
  protected override painted = (camera: Camera, size: Size): void => this.told.onPaint(camera, size)
  protected under = (at: Point, slack: number): MapMark | null => markAt(this.scene, this.camera, this.size, at, slack)
  /** Where nothing scrolls the wheel has nothing else to do. */
  protected override hasWheel = (): boolean => !this.isInScrollingPage || this.hears.contains(document.activeElement)
  /** A finger moves the picture; only the box that is open goes with it. */
  protected override holds(mark: MapMark, at: Point, isTouch: boolean): Held | null {
    const box = mark.is === 'box' ? this.scene.box.get(mark.key) : undefined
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
        if (isDone && (last.x !== box.x || last.y !== box.y)) this.told.onMoved(box.key, freeNear(this.scene, box.key, last))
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
