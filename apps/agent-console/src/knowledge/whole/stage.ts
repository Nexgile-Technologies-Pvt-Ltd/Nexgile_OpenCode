/**
 * The place where the whole graph is drawn (KNW-5). How it is moved with the mouse, a finger, two fingers or the wheel is the same as for every large picture (`PictureStage`); here stands what this
 * one shows. The page around it says what is drawn and what a press means.
 */
import { type Camera, inPicture, PictureStage, type Point, seesAll, type Size, type StageEvents as Events } from '@nexgile/agent-picture/stage'
import { circleAt } from './camera.ts'
import { boxOf } from './layout.ts'
import { type Look, lineAt, lookOf, type Marked, paint } from './paint.ts'
import { HUES, isSame, type Mark, NOTHING, type Scene } from './scene.ts'

export { type Seen, STEP } from '@nexgile/agent-picture/stage'
export type StageEvents = Events<Mark>

export class Stage extends PictureStage<Mark, Look> {
  private scene: Scene = NOTHING
  private marked: Marked = { chosen: null, pointed: null, way: [], kept: [] }

  constructor(canvas: HTMLCanvasElement, events: StageEvents) {
    super(canvas, events)
    this.open()
  }

  /** Something else is drawn from now on. The place from which one looks at it stays, unless all of it is seen. */
  show(scene: Scene): void {
    this.scene = scene
    this.changed()
  }
  mark(marked: Marked): void {
    this.marked = marked
    this.draw()
  }
  /** As a file, as it is seen now and twice as fine. `lines`: what stands below it. Null: this browser makes none. */
  async saved(lines: readonly string[]): Promise<Blob | null> {
    const { look, camera, size } = this
    return look && this.filed(lines, look, (ctx) => paint(ctx, this.scene, camera, size, look, { ...this.marked, pointed: null, kept: [] }))
  }

  protected all = (): Camera => seesAll(boxOf(this.scene.circles.filter(({ inside }) => inside === null).map(({ spot }) => spot)), this.size)
  /** Not farther away than all of it, and not nearer than to the smallest circle. */
  protected limits(all: Camera) {
    const smallest = Math.min(...this.scene.circles.map(({ spot }) => spot.r), 40)
    return { least: all.zoom * 0.7, most: Math.max(120 / smallest, 4) }
  }
  protected dressed = (room: HTMLElement): Look => lookOf(room, HUES)
  protected isSame = isSame
  protected paint(ctx: CanvasRenderingContext2D, camera: Camera, size: Size, look: Look): void {
    paint(ctx, this.scene, camera, size, look, this.marked)
  }
  protected under(at: Point, slack: number): Mark | null {
    const circle = circleAt(this.scene.circles, inPicture(this.camera, this.size, at), slack / this.camera.zoom)
    if (circle && !circle.isOpen) return { is: 'circle', place: circle.place }
    const line = lineAt(this.scene, this.camera, this.size, at)
    return line ? { is: 'line', key: line.key } : circle ? { is: 'circle', place: circle.place } : null
  }
}
