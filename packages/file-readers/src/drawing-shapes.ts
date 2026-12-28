/**
 * The boxes and lines of a drawing in DrawingML (DRD-8), the way PowerPoint (`p:sp`, `p:cxnSp`) and Word (`wps:wsp` in a
 * drawing canvas or a group) write them, with their places, for `flow.ts`.
 */
import type { Flow, FlowEnd, Point } from './flow.ts'
import type { Box } from './pptx-order.ts'
import { shownChildren } from './pptx-text.ts'
import { attribute, child, children, type XmlElement } from './xml.ts'

const EMU_PER_INCH = 914_400
const number = (el: XmlElement | null, name: string) => Number(attribute(el, name)) || 0

/** From the places of a group's children to those of the drawing. */
type Place = (p: Point) => Point
const IN_INCHES: Place = ({ x, y }) => ({ x: x / EMU_PER_INCH, y: y / EMU_PER_INCH })

const settingsOf = (shape: XmlElement) => child(shape, 'spPr') ?? child(shape, 'grpSpPr')
const placeOf = (shape: XmlElement) => child(shape, 'xfrm') ?? child(settingsOf(shape), 'xfrm')
/** What a shape is called in the file; the connectors name it. */
export const propertiesOf = (shape: XmlElement): XmlElement | null => child(shape, 'cNvPr') ?? child(children(shape).find((el) => /^nv\w*Pr$/.test(el.localName)) ?? null, 'cNvPr')

function inside(group: XmlElement, place: Place): Place {
  const xfrm = placeOf(group)
  const [off, ext, chOff, chExt] = ['off', 'ext', 'chOff', 'chExt'].map((name) => child(xfrm, name))
  if (!off || !chOff) return place
  const scale = (size: string) => (number(chExt ?? null, size) > 0 ? number(ext ?? null, size) / number(chExt ?? null, size) : 1)
  const [sx, sy] = [scale('cx'), scale('cy')]
  return ({ x, y }) => place({ x: number(off, 'x') + (x - number(chOff, 'x')) * sx, y: number(off, 'y') + (y - number(chOff, 'y')) * sy })
}

/** Puts a point of a shape, from its upper left corner, where the shape's turn and flips bring it. */
function turned(shape: XmlElement, place: Place): { at: Place; width: number; height: number } | null {
  const xfrm = placeOf(shape)
  const [off, ext] = [child(xfrm, 'off'), child(xfrm, 'ext')]
  if (!off || !ext) return null
  const [width, height] = [number(ext, 'cx'), number(ext, 'cy')]
  const angle = (number(xfrm, 'rot') / 60_000 / 180) * Math.PI
  const flipped = (name: string) => ['1', 'true'].includes(attribute(xfrm, name))
  const at: Place = ({ x, y }) => {
    const [dx, dy] = [(flipped('flipH') ? width - x : x) - width / 2, (flipped('flipV') ? height - y : y) - height / 2]
    return place({ x: number(off, 'x') + width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle), y: number(off, 'y') + height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle) })
  }
  return { at, width, height }
}

function boxOf(shape: XmlElement, place: Place): Box | null {
  const shown = turned(shape, place)
  if (!shown) return null
  const corners = [[0, 0], [shown.width, 0], [0, shown.height], [shown.width, shown.height]].map(([x, y]) => shown.at({ x: x!, y: y! }))
  const [xs, ys] = [corners.map((p) => p.x), corners.map((p) => p.y)]
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

const formOf = (shape: XmlElement) => attribute(child(settingsOf(shape), 'prstGeom'), 'prst')
/** `line`, `straightConnector1`, `bentConnector3`, `curvedConnector3`. */
const isLine = (form: string) => /^(line|(straight|bent|curved)Connector\d)$/.test(form)

/** The corners of a line in its own frame. A curved line turns where the bent one of the same number does. */
function cornersOf(shape: XmlElement, width: number, height: number): Point[] {
  const bends = Number(/^(?:bent|curved)Connector([2-5])$/.exec(formOf(shape))?.[1] ?? 0)
  const set = children(child(child(settingsOf(shape), 'prstGeom'), 'avLst'))
  const adjust = (n: number) => Number(/^val (-?\d+)$/.exec(attribute(set.find((gd) => attribute(gd, 'name') === `adj${n}`), 'fmla'))?.[1] ?? 50_000) / 100_000
  const [x1, y2, x3] = [adjust(1) * width, adjust(2) * height, adjust(3) * width]
  const [start, end] = [{ x: 0, y: 0 }, { x: width, y: height }]
  if (bends === 2) return [start, { x: width, y: 0 }, end]
  if (bends === 3) return [start, { x: x1, y: 0 }, { x: x1, y: height }, end]
  if (bends === 4) return [start, { x: x1, y: 0 }, { x: x1, y: y2 }, { x: width, y: y2 }, end]
  if (bends === 5) return [start, { x: x1, y: 0 }, { x: x1, y: y2 }, { x: x3, y: y2 }, { x: x3, y: height }, end]
  return [start, end]
}

/** Thick arrows that people put between two boxes: which way each points before it is turned. */
const THICK_ARROWS: Readonly<Record<string, 'right' | 'left' | 'up' | 'down' | 'both' | 'upAndDown'>> = {
  rightArrow: 'right',
  notchedRightArrow: 'right',
  stripedRightArrow: 'right',
  leftArrow: 'left',
  upArrow: 'up',
  downArrow: 'down',
  leftRightArrow: 'both',
  upDownArrow: 'upAndDown',
}

export class DrawingReader {
  readonly flow: Flow = { boxes: [], lines: [] }

  /** `wordsOf` gives a shape's own words on one line, `isLeftOut` says which shapes nobody sees. */
  constructor(
    private readonly wordsOf: (shape: XmlElement) => string,
    private readonly isLeftOut: (shape: XmlElement) => boolean = () => false,
  ) {}

  /** `at` is where the drawing's own corner stands, in EMU, for shapes that stand alone on a page of Word. */
  read(shapes: XmlElement[], at: Point = { x: 0, y: 0 }): this {
    this.#read(shapes, ({ x, y }) => IN_INCHES({ x: x + at.x, y: y + at.y }))
    return this
  }

  #read(shapes: XmlElement[], place: Place): void {
    for (const shape of shapes) {
      if (this.isLeftOut(shape)) continue
      if (['grpSp', 'wgp'].includes(shape.localName)) this.#read(shownChildren(shape), inside(shape, place))
      else if (shape.localName === 'cxnSp' || child(shape, 'cNvCnPr') || (isLine(formOf(shape)) && this.wordsOf(shape) === '')) this.#readLine(shape, place)
      else if (['sp', 'wsp', 'pic', 'graphicFrame'].includes(shape.localName)) this.#readBox(shape, place)
    }
  }

  #readBox(shape: XmlElement, place: Place): void {
    const words = this.wordsOf(shape)
    const direction = THICK_ARROWS[formOf(shape)]
    const shown = direction && turned(shape, place)
    if (!shown) {
      this.flow.boxes.push({ id: attribute(propertiesOf(shape), 'id'), words, box: boxOf(shape, place) })
      return
    }
    const { at, width, height } = shown
    const isUpright = ['up', 'down', 'upAndDown'].includes(direction)
    const [first, last] = isUpright ? [at({ x: width / 2, y: 0 }), at({ x: width / 2, y: height })] : [at({ x: 0, y: height / 2 }), at({ x: width, y: height / 2 })]
    const end = (point: Point, ...pointing: string[]): FlowEnd => ({ boxId: null, at: point, arrow: pointing.includes(direction) })
    this.flow.lines.push({ start: end(first, 'left', 'up', 'both', 'upAndDown'), end: end(last, 'right', 'down', 'both', 'upAndDown'), words, path: [first, last], isShape: true })
  }

  #readLine(shape: XmlElement, place: Place): void {
    const shown = turned(shape, place)
    const path = shown ? cornersOf(shape, shown.width, shown.height).map(shown.at) : []
    const fastened = child(shape, 'cNvCnPr') ?? child(child(shape, 'nvCxnSpPr'), 'cNvCxnSpPr')
    const drawn = child(settingsOf(shape), 'ln')
    // `headEnd` is what stands where the line starts
    const end = (at: Point | undefined, to: string, tip: string): FlowEnd => ({ boxId: attribute(child(fastened, to), 'id') || null, at: at ?? null, arrow: !['', 'none'].includes(attribute(child(drawn, tip), 'type')) })
    this.flow.lines.push({ start: end(path[0], 'stCxn', 'headEnd'), end: end(path.at(-1), 'endCxn', 'tailEnd'), words: '', path })
  }
}
