/**
 * The place where the whole graph is drawn (KNW-5): it holds from where somebody looks at it, moves it with the mouse, a finger, two fingers or the wheel, and draws it anew only when something has
 * changed. The page around it says what is drawn and what a press means.
 */
import { type Camera, circleAt, closer, inPicture, onWay, type Point, seesAll, type Size } from './camera.ts'
import { boxOf } from './layout.ts'
import { type Look, lineAt, lookOf, type Marked, paint } from './paint.ts'
import { HUES, isSame, type Mark, NOTHING, type Scene } from './scene.ts'

/** From where somebody looks at it. `isAll`: they have not come closer yet, or gone back to everything. */
export interface Seen {
  camera: Camera
  size: Size
  isAll: boolean
}
export interface StageEvents {
  /** Somebody points at it, or at nothing any more. */
  onPoint(mark: Mark | null, at: Point): void
  onPress(mark: Mark | null): void
  /** The picture stands still again. */
  onRest(seen: Seen): void
}

/** A press that moves farther than this moves the picture. */
const STILL = 5
const REST_MS = 130
const FLIGHT_MS = 420
/** One step of the wheel, of a key or of a button. */
export const STEP = 1.5

export class Stage {
  private camera: Camera = { x: 0, y: 0, zoom: 1 }
  private size: Size = { width: 0, height: 0 }
  private look: Look | null = null
  private scene: Scene = NOTHING
  private marked: Marked = { chosen: null, pointed: null, way: [], kept: [] }
  /** Nobody has moved it yet, so it always shows everything, also when its place gets another size. */
  private isAll = true
  private flight: { from: Camera; to: Camera; since: number } | null = null
  private frame = 0
  private rests: ReturnType<typeof setTimeout> | undefined
  private readonly pointers = new Map<number, Point>()
  private pressed: { at: Point; isStill: boolean } | null = null
  private readonly offs: Array<() => void> = []

  constructor(private readonly canvas: HTMLCanvasElement, private readonly events: StageEvents) {
    const listen = <K extends keyof HTMLElementEventMap>(type: K, act: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions): void => {
      canvas.addEventListener(type, act, options)
      this.offs.push(() => canvas.removeEventListener(type, act, options))
    }
    listen('pointerdown', this.down)
    listen('pointermove', this.move)
    listen('pointerup', this.up)
    listen('pointercancel', this.up)
    listen('pointerleave', () => this.point(null, { x: 0, y: 0 }))
    listen('wheel', this.wheel, { passive: false })
    const sized = new ResizeObserver(() => this.measure())
    sized.observe(canvas)
    // the light and the dark look, and the colours that somebody has chosen in their system
    const looks = new MutationObserver(() => this.dress())
    looks.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    const forced = matchMedia('(forced-colors: active)')
    const dress = (): void => this.dress()
    forced.addEventListener('change', dress)
    this.offs.push(() => sized.disconnect(), () => looks.disconnect(), () => forced.removeEventListener('change', dress))
    this.measure()
  }

  close(): void {
    for (const off of this.offs) off()
    cancelAnimationFrame(this.frame)
    clearTimeout(this.rests)
  }

  /** Something else is drawn from now on. The place from which one looks at it stays, unless all of it is seen. */
  show(scene: Scene): void {
    this.scene = scene
    if (this.isAll) this.camera = this.all()
    this.draw()
  }
  mark(marked: Marked): void {
    this.marked = marked
    this.draw()
  }

  isMoving = (): boolean => this.flight !== null
  sees = (): Seen => ({ camera: this.flight?.to ?? this.camera, size: this.size, isAll: this.isAll })
  showAll(): void {
    this.fly(this.all())
    this.isAll = true
    this.canvas.style.touchAction = 'pan-y'
  }
  /** Goes there. Who wants less movement on the screen is there at once. */
  goTo(to: Camera): void {
    this.touched()
    this.fly(to)
  }
  /** `at`: what stays where it is. The middle, when it is left out. */
  zoomBy(factor: number, at: Point = { x: this.size.width / 2, y: this.size.height / 2 }): void {
    this.touched()
    this.fly(closer(this.flight?.to ?? this.camera, this.size, factor, at, this.limits()))
  }

  /** As a file, as it is seen now and twice as fine. `lines`: what stands below it. Null: this browser makes none. */
  async saved(lines: readonly string[]): Promise<Blob | null> {
    const { look, size } = this
    if (!look) return null
    const scale = 2
    const foot = lines.length * 18 + 20
    const canvas = Object.assign(document.createElement('canvas'), { width: size.width * scale, height: (size.height + foot) * scale })
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.scale(scale, scale)
    ctx.fillStyle = look.ground
    ctx.fillRect(0, 0, size.width, size.height + foot)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, size.width, size.height)
    ctx.clip()
    paint(ctx, this.scene, this.camera, size, look, { ...this.marked, pointed: null, kept: [] })
    ctx.restore()
    ctx.textAlign = 'left'
    lines.forEach((line, i) => {
      ctx.font = `${i === 0 ? 650 : 400} 12px ${look.font}`
      ctx.fillStyle = i === 0 ? look.text : look.second
      ctx.fillText(line, 14, size.height + 18 + i * 18, size.width - 28)
    })
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  }

  // --- How it is seen ---------------------------------------------------------------------------------------------------------------------------

  private all = (): Camera => seesAll(boxOf(this.scene.circles.filter(({ inside }) => inside === null).map(({ spot }) => spot)), this.size)
  /** Not farther away than all of it, and not nearer than to the smallest circle. */
  private limits() {
    const smallest = Math.min(...this.scene.circles.map(({ spot }) => spot.r), 40)
    return { least: this.all().zoom * 0.7, most: Math.max(120 / smallest, 4) }
  }
  private touched(): void {
    this.isAll = false
    // one finger moves the picture from now on, and before that the page: nobody is caught in a picture that they only want to pass
    this.canvas.style.touchAction = 'none'
  }
  private fly(to: Camera): void {
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches || document.visibilityState !== 'visible'
    this.flight = isCalm || this.size.width === 0 ? null : { from: this.camera, to, since: performance.now() }
    if (!this.flight) this.camera = to
    this.draw()
    this.moved()
  }
  private moved(): void {
    clearTimeout(this.rests)
    this.rests = setTimeout(() => (this.flight ? this.moved() : this.events.onRest(this.sees())), REST_MS)
  }
  private measure(): void {
    const { width, height } = this.canvas.getBoundingClientRect()
    const fine = Math.min(globalThis.devicePixelRatio || 1, 3)
    if (width === 0 || height === 0) return
    this.size = { width, height }
    Object.assign(this.canvas, { width: Math.round(width * fine), height: Math.round(height * fine) })
    if (this.isAll) {
      this.flight = null
      this.camera = this.all()
    }
    this.look ??= lookOf(this.canvas.parentElement!, HUES)
    this.paint()
    this.moved()
  }
  private dress(): void {
    this.look = lookOf(this.canvas.parentElement!, HUES)
    this.draw()
  }

  private draw(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(this.next)
  }
  private next = (now: number): void => {
    this.frame = 0
    if (this.flight) {
      const part = Math.min(Math.max((now - this.flight.since) / FLIGHT_MS, 0), 1)
      this.camera = onWay(this.flight.from, this.flight.to, 1 - (1 - part) ** 3)
      if (part >= 1) this.flight = null
      else this.draw()
    }
    this.paint()
  }
  private paint(): void {
    const ctx = this.canvas.getContext('2d')
    if (!ctx || !this.look || this.size.width === 0) return
    const fine = this.canvas.width / this.size.width
    ctx.setTransform(fine, 0, 0, fine, 0, 0)
    ctx.clearRect(0, 0, this.size.width, this.size.height)
    paint(ctx, this.scene, this.camera, this.size, this.look, this.marked)
  }

  // --- The mouse, the wheel and fingers ---------------------------------------------------------------------------------------------------------

  private at({ clientX, clientY }: MouseEvent): Point {
    const { left, top } = this.canvas.getBoundingClientRect()
    return { x: clientX - left, y: clientY - top }
  }
  private under(at: Point, slack: number): Mark | null {
    const circle = circleAt(this.scene.circles, inPicture(this.camera, this.size, at), slack / this.camera.zoom)
    if (circle && !circle.isOpen) return { is: 'circle', place: circle.place }
    const line = lineAt(this.scene, this.camera, this.size, at)
    return line ? { is: 'line', key: line.key } : circle ? { is: 'circle', place: circle.place } : null
  }
  private last: Mark | null = null
  private point(mark: Mark | null, at: Point): void {
    if (mark === null && this.last === null) return
    if (!isSame(mark, this.last)) this.canvas.style.cursor = mark ? 'pointer' : 'grab'
    this.last = mark
    this.events.onPoint(mark, at)
  }

  private down = (event: PointerEvent): void => {
    if (event.button !== 0) return
    this.canvas.setPointerCapture(event.pointerId)
    this.pointers.set(event.pointerId, this.at(event))
    this.pressed = { at: this.at(event), isStill: this.pointers.size === 1 }
    if (this.flight) {
      this.flight = null
      this.moved()
    }
  }
  private move = (event: PointerEvent): void => {
    const at = this.at(event)
    const before = this.pointers.get(event.pointerId)
    if (!before) {
      // a finger does not point at anything before it presses
      if (event.pointerType !== 'touch') this.point(this.under(at, 2), at)
      return
    }
    const { pressed } = this
    if (pressed?.isStill && Math.hypot(at.x - pressed.at.x, at.y - pressed.at.y) < STILL && this.pointers.size === 1) return
    if (pressed) pressed.isStill = false
    this.point(null, at)
    this.touched()
    this.canvas.style.cursor = 'grabbing'
    const [others] = [...this.pointers].flatMap(([id, point]) => (id === event.pointerId ? [] : [point]))
    this.pointers.set(event.pointerId, at)
    if (others) {
      // two fingers: how far they are apart says how near one is, and the middle between them stays under them
      const [was, is] = [{ x: (before.x + others.x) / 2, y: (before.y + others.y) / 2 }, { x: (at.x + others.x) / 2, y: (at.y + others.y) / 2 }]
      const factor = Math.hypot(at.x - others.x, at.y - others.y) / Math.max(Math.hypot(before.x - others.x, before.y - others.y), 1)
      this.camera = closer(this.camera, this.size, factor, was, this.limits())
      this.shift(is.x - was.x, is.y - was.y)
    } else this.shift(at.x - before.x, at.y - before.y)
  }
  private shift(x: number, y: number): void {
    this.camera = { ...this.camera, x: this.camera.x - x / this.camera.zoom, y: this.camera.y - y / this.camera.zoom }
    this.draw()
    this.moved()
  }
  private up = (event: PointerEvent): void => {
    if (!this.pointers.delete(event.pointerId)) return
    const { pressed } = this
    this.canvas.style.cursor = 'grab'
    if (this.pointers.size > 0) return
    this.pressed = null
    if (pressed?.isStill && event.type === 'pointerup') this.events.onPress(this.under(pressed.at, event.pointerType === 'mouse' ? 2 : 14))
  }
  /** The wheel scrolls the page, as everywhere, until somebody has pressed into the picture. With Ctrl, and with two fingers on a pad, it always comes closer. */
  private wheel = (event: WheelEvent): void => {
    if (!event.ctrlKey && !event.metaKey && !this.canvas.parentElement!.contains(document.activeElement)) return
    event.preventDefault()
    const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1
    const factor = Math.exp(-Math.min(Math.max(event.deltaY * lines, -240), 240) * (event.ctrlKey ? 0.008 : 0.0022))
    this.touched()
    this.flight = null
    this.camera = closer(this.camera, this.size, factor, this.at(event), this.limits())
    this.draw()
    this.moved()
  }
}
