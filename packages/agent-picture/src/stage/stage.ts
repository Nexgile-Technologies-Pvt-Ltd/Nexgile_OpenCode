/**
 * The place where a large picture is drawn: it holds from where somebody looks at it, moves it with the mouse, a finger, two fingers or the
 * wheel, and draws it anew only when something has changed. What is drawn, and what lies under a point, says the picture that extends it:
 * the whole graph of a knowledge base in the Console (KNW-5), and the company map in the web app (GRF-1).
 */
import { type Camera, closer, onScreen, onWay, type Point, type Size } from './camera.ts'

/** From where somebody looks at it. `isAll`: they have not come closer yet, or gone back to everything. */
export interface Seen {
  camera: Camera
  size: Size
  isAll: boolean
}
export interface StageEvents<Mark> {
  /** Somebody points at it, or at nothing any more. */
  onPoint(mark: Mark | null, at: Point): void
  onPress(mark: Mark | null, at: Point): void
  /** The picture stands still again. */
  onRest(seen: Seen): void
}
/** What somebody holds and moves, instead of the picture. */
export interface Held {
  to(at: Point): void
  /** `isDone` is false when the system took the pointer away, and then nothing has happened. */
  end(isDone: boolean): void
}

/** A press that moves farther than this moves the picture. */
const STILL = 5
const REST_MS = 130
const FLIGHT_MS = 420
/** One step of the wheel, of a key or of a button. */
export const STEP = 1.5

export abstract class PictureStage<Mark, Look> {
  protected camera: Camera = { x: 0, y: 0, zoom: 1 }
  protected size: Size = { width: 0, height: 0 }
  protected look: Look | null = null
  /** Nobody has moved it yet, so it always shows everything, also when its place gets another size. */
  private isAll = true
  private flight: { from: Camera; to: Camera; since: number } | null = null
  private frame = 0
  private rests: ReturnType<typeof setTimeout> | undefined
  private readonly pointers = new Map<number, Point>()
  private pressed: { at: Point; isStill: boolean; isTouch: boolean } | null = null
  private held: Held | null = null
  private last: Mark | null = null
  private readonly offs: Array<() => void> = []

  /** `hears`: what gets the presses, when more than the canvas lies there. */
  constructor(protected readonly canvas: HTMLCanvasElement, private readonly events: StageEvents<Mark>, protected readonly hears: HTMLElement = canvas) {}

  /** Everything, as somebody sees it at first. */
  protected abstract all(): Camera
  protected abstract limits(all: Camera): { least: number; most: number }
  /** The colours and letters that the page has now. */
  protected abstract dressed(room: HTMLElement): Look
  protected abstract paint(ctx: CanvasRenderingContext2D, camera: Camera, size: Size, look: Look): void
  protected abstract under(at: Point, slack: number): Mark | null
  protected abstract isSame(a: Mark | null, b: Mark | null): boolean
  /** What lies under this point can be held and moved by itself. */
  protected holds(_mark: Mark, _at: Point, _isTouch: boolean): Held | null {
    return null
  }
  protected cursorAt(mark: Mark | null, _at: Point): string {
    return mark ? 'pointer' : 'grab'
  }
  /** Whether the wheel moves the picture without Ctrl. */
  protected hasWheel(): boolean {
    return this.canvas.parentElement!.contains(document.activeElement)
  }
  /** As long as everything is seen, one finger moves the page and not the picture. */
  protected letsFingerPass(): boolean {
    return true
  }
  /** What else lies over the picture goes with it. */
  protected painted(_camera: Camera, _size: Size): void {}

  /** Begins to listen. */
  open(): this {
    const { canvas, hears } = this
    const listen = <K extends keyof HTMLElementEventMap>(type: K, act: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions): void => {
      hears.addEventListener(type, act, options)
      this.offs.push(() => hears.removeEventListener(type, act, options))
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
    return this
  }

  close(): void {
    for (const off of this.offs) off()
    cancelAnimationFrame(this.frame)
    clearTimeout(this.rests)
  }

  /** Something else is drawn from now on. The place from which one looks at it stays, unless all of it is seen. */
  protected changed(): void {
    if (this.isAll) this.camera = this.all()
    this.draw()
  }

  isMoving = (): boolean => this.flight !== null
  sees = (): Seen => ({ camera: this.flight?.to ?? this.camera, size: this.size, isAll: this.isAll })
  showAll(): void {
    this.fly(this.all())
    this.isAll = true
    this.hears.style.touchAction = this.letsFingerPass() ? 'pan-y' : 'none'
  }
  /** Goes there. Who wants less movement on the screen is there at once. */
  goTo(to: Camera): void {
    this.touched()
    this.fly(to)
  }
  /** `at`: what stays where it is. The middle, when it is left out. */
  zoomBy(factor: number, at: Point = { x: this.size.width / 2, y: this.size.height / 2 }): void {
    this.touched()
    this.fly(closer(this.flight?.to ?? this.camera, this.size, factor, at, this.limits(this.all())))
  }
  /**
   * The same with a button or a key. Coming closer goes to what is chosen, as long as it is on the screen: so every part of a large picture is reached by pressing
   * alone, also by whoever cannot pull it (WCAG 2.5.7).
   */
  zoomTo(factor: number, chosen: Point | null): void {
    const { camera, size } = this.sees()
    const at = chosen && onScreen(camera, size, chosen)
    if (factor <= 1 || !chosen || !at || at.x < 0 || at.y < 0 || at.x > size.width || at.y > size.height) return this.zoomBy(factor)
    this.touched()
    this.fly(this.around(chosen, closer(camera, size, factor, at, this.limits(this.all())).zoom))
  }
  /** From where this place is in the middle of what one sees. */
  protected around({ x, y }: Point, zoom: number): Camera {
    return { x, y, zoom }
  }

  /** As a file: of what is seen now, or of a picture of another size, `scale` times as fine. `lines`: what stands below it. Null: this browser makes none. */
  protected async filed(lines: readonly string[], colours: { ground: string; text: string; second: string; font: string }, paint: (ctx: CanvasRenderingContext2D) => void, size = this.size, scale = 2): Promise<Blob | null> {
    const foot = lines.length * 18 + 20
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.floor(size.width * scale), height: Math.floor((size.height + foot) * scale) })
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.scale(scale, scale)
    ctx.fillStyle = colours.ground
    ctx.fillRect(0, 0, size.width, size.height + foot)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, size.width, size.height)
    ctx.clip()
    paint(ctx)
    ctx.restore()
    ctx.textAlign = 'left'
    lines.forEach((line, i) => {
      ctx.font = `${i === 0 ? 650 : 400} 12px ${colours.font}`
      ctx.fillStyle = i === 0 ? colours.text : colours.second
      ctx.fillText(line, 14, size.height + 18 + i * 18, size.width - 28)
    })
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  }

  // --- How it is seen ---------------------------------------------------------------------------------------------------------------------------

  private touched(): void {
    this.isAll = false
    // one finger moves the picture from now on, and before that the page: nobody is caught in a picture that they only want to pass
    this.hears.style.touchAction = 'none'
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
    this.look ??= this.dressed(this.canvas.parentElement!)
    this.drawn()
    this.moved()
  }
  protected dress(): void {
    this.look = this.dressed(this.canvas.parentElement!)
    this.draw()
  }

  protected draw(): void {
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
    this.drawn()
  }
  private drawn(): void {
    const ctx = this.canvas.getContext('2d')
    if (!ctx || !this.look || this.size.width === 0) return
    const fine = this.canvas.width / this.size.width
    ctx.setTransform(fine, 0, 0, fine, 0, 0)
    ctx.clearRect(0, 0, this.size.width, this.size.height)
    this.paint(ctx, this.camera, this.size, this.look)
    this.painted(this.camera, this.size)
  }

  // --- The mouse, the wheel and fingers ---------------------------------------------------------------------------------------------------------

  private at({ clientX, clientY }: MouseEvent): Point {
    const { left, top } = this.canvas.getBoundingClientRect()
    return { x: clientX - left, y: clientY - top }
  }
  private point(mark: Mark | null, at: Point): void {
    if (mark === null && this.last === null) return
    this.hears.style.cursor = this.cursorAt(mark, at)
    this.last = mark
    this.events.onPoint(mark, at)
  }

  /** Whatever somebody pressed is nothing any more, as when a menu opens under their hand. */
  letGo(): void {
    this.held?.end(false)
    this.held = this.pressed = null
    this.pointers.clear()
  }
  private down = (event: PointerEvent): void => {
    if (event.button !== 0) return
    this.hears.setPointerCapture(event.pointerId)
    this.pointers.set(event.pointerId, this.at(event))
    // a second finger means the picture, whatever the first one held
    this.held?.end(false)
    this.held = null
    this.pressed = { at: this.at(event), isStill: this.pointers.size === 1, isTouch: event.pointerType === 'touch' }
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
    if (this.held) return this.held.to(at)
    if (pressed?.isStill && Math.hypot(at.x - pressed.at.x, at.y - pressed.at.y) < STILL && this.pointers.size === 1) return
    if (pressed?.isStill) {
      const mark = this.under(pressed.at, pressed.isTouch ? 8 : 2)
      this.held = mark === null ? null : this.holds(mark, pressed.at, pressed.isTouch)
    }
    if (pressed) pressed.isStill = false
    this.point(null, at)
    this.touched()
    this.hears.style.cursor = 'grabbing'
    if (this.held) return this.held.to(at)
    const [others] = [...this.pointers].flatMap(([id, point]) => (id === event.pointerId ? [] : [point]))
    this.pointers.set(event.pointerId, at)
    if (others) {
      // two fingers: how far they are apart says how near one is, and the middle between them stays under them
      const [was, is] = [{ x: (before.x + others.x) / 2, y: (before.y + others.y) / 2 }, { x: (at.x + others.x) / 2, y: (at.y + others.y) / 2 }]
      const factor = Math.hypot(at.x - others.x, at.y - others.y) / Math.max(Math.hypot(before.x - others.x, before.y - others.y), 1)
      this.camera = closer(this.camera, this.size, factor, was, this.limits(this.all()))
      this.shift(is.x - was.x, is.y - was.y)
    } else this.shift(at.x - before.x, at.y - before.y)
  }
  /** So many pixels to the side and down. */
  protected shift(x: number, y: number): void {
    this.camera = { ...this.camera, x: this.camera.x - x / this.camera.zoom, y: this.camera.y - y / this.camera.zoom }
    this.draw()
    this.moved()
  }
  private up = (event: PointerEvent): void => {
    if (!this.pointers.delete(event.pointerId)) return
    const { pressed, held } = this
    this.hears.style.cursor = 'grab'
    this.held = null
    held?.end(event.type === 'pointerup')
    if (this.pointers.size > 0) return
    this.pressed = null
    if (pressed?.isStill && event.type === 'pointerup') this.events.onPress(this.under(pressed.at, event.pointerType === 'mouse' ? 2 : 14), pressed.at)
  }
  /** The wheel scrolls the page, as everywhere, until somebody has pressed into the picture (`hasWheel`). With Ctrl, and with two fingers on a pad, it always comes closer. */
  private wheel = (event: WheelEvent): void => {
    if (!event.ctrlKey && !event.metaKey && !this.hasWheel()) return
    event.preventDefault()
    const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1
    const factor = Math.exp(-Math.min(Math.max(event.deltaY * lines, -240), 240) * (event.ctrlKey ? 0.008 : 0.0022))
    this.touched()
    this.flight = null
    this.camera = closer(this.camera, this.size, factor, this.at(event), this.limits(this.all()))
    this.draw()
    this.moved()
  }
}
