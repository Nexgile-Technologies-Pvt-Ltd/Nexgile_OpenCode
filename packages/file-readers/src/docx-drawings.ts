/**
 * Where the arrows of the drawings in a Word file lead (DRD-8), written after the paragraph the drawing belongs to:
 * `Arrows in this drawing:` and one step a line (`flow.ts`). Word writes a drawing in DrawingML (`wps`), one of Word
 * 2007 or older in VML. Shapes that lie on the page without a drawing around them are taken together when one paragraph
 * holds them, because Word then counts their places from the same corner.
 */
import { plainText } from './docx-comments.ts'
import { DrawingReader } from './drawing-shapes.ts'
import { flowMarkdown, labelLine, type Flow, type FlowEnd, type Point } from './flow.ts'
import { allOf, isWord } from './word-xml.ts'
import { attribute, child, children, descendants, type XmlDocument, type XmlElement } from './xml.ts'

const VML = 'urn:schemas-microsoft-com:vml'
const wordsOf = (shape: XmlElement): string => {
  const box = descendants(shape, (el) => !isWord(el, 'txbxContent')).find((el) => isWord(el, 'txbxContent'))
  return box ? labelLine(plainText(box).split(' / ')) : ''
}

/** The drawings of a paragraph, those of its text boxes left out: they have paragraphs of their own. */
const drawingsOf = (paragraph: XmlElement): XmlElement[] =>
  descendants(paragraph, (el) => el.localName !== 'Fallback' && !isWord(el, 'p') && !isWord(el, 'drawing') && !isWord(el, 'pict')).filter((el) => isWord(el, 'drawing') || isWord(el, 'pict'))

/** Each paragraph with arrows, and what they say. Before `showSkipped`, which keeps one copy of each drawing only. */
export function readArrows(document: XmlDocument): Array<{ paragraph: XmlElement; text: string }> {
  return allOf(document, 'p').flatMap((paragraph) => {
    const texts = flowsOf(drawingsOf(paragraph)).filter(({ boxes }) => boxes.length > 0).map((flow) => flowMarkdown('Arrows in this drawing:', flow))
    const text = texts.filter((part) => part !== '').join('\n\n')
    return text === '' ? [] : [{ paragraph, text }]
  })
}

function flowsOf(drawings: XmlElement[]): Flow[] {
  const flows: Flow[] = []
  const loose = new Map<string, DrawingReader>()
  const older = new VmlReader()
  for (const drawing of drawings) {
    if (isWord(drawing, 'pict')) {
      older.read(children(drawing), (p) => p)
      continue
    }
    const holder = child(drawing, 'anchor') ?? child(drawing, 'inline')
    const [content] = children(child(child(holder, 'graphic'), 'graphicData'))
    if (!holder || !content || !['wpc', 'wgp', 'wsp'].includes(content.localName)) continue
    const place = holder.localName === 'anchor' ? anchoredAt(holder) : null
    const reader = (place && loose.get(place.from)) ?? new DrawingReader(wordsOf)
    if (place) loose.set(place.from, reader)
    else flows.push(reader.flow)
    reader.read(content.localName === 'wpc' ? children(content) : [content], place?.at)
  }
  return [...flows, ...[...loose.values()].map(({ flow }) => flow), older.flow]
}

/** Where a drawing stands and what Word counts that from; null for one that is aligned instead, such as to the right. */
function anchoredAt(anchor: XmlElement): { at: Point; from: string } | null {
  const sides = ['positionH', 'positionV'].map((name) => child(anchor, name))
  const [x, y] = sides.map((side) => child(side, 'posOffset')?.textContent ?? '')
  return x && y ? { at: { x: Number(x) || 0, y: Number(y) || 0 }, from: sides.map((side) => attribute(side, 'relativeFrom')).join(' ') } : null
}

const PER_INCH: Readonly<Record<string, number>> = { in: 1, pt: 72, pc: 6, cm: 2.54, mm: 25.4, px: 96, '': 96 }

/** Shapes in VML: their places stand in a style (`margin-left:396pt`), those in a group in the group's own units. */
class VmlReader {
  readonly flow: Flow = { boxes: [], lines: [] }

  /** `place` leads from the units around the shapes to inches; outside of a group they are inches already. */
  read(shapes: XmlElement[], place: (p: Point) => Point, isInGroup = false): void {
    for (const shape of shapes) {
      if (shape.namespaceURI !== VML || shape.localName === 'shapetype') continue
      const style = new Map(attribute(shape, 'style').split(';').map((part) => part.split(':', 2).map((s) => s.trim()) as [string, string]))
      if (style.get('visibility') === 'hidden') continue
      const length = (text: string | undefined): number => {
        const [, value, unit] = /^(-?[\d.]+)([a-z]*)$/.exec(text ?? '') ?? []
        return value === undefined ? 0 : isInGroup ? Number(value) : Number(value) / (PER_INCH[unit!] ?? 96)
      }
      const [x, y, width, height] = [length(style.get(isInGroup ? 'left' : 'margin-left')), length(style.get(isInGroup ? 'top' : 'margin-top')), length(style.get('width')), length(style.get('height'))]
      if (shape.localName === 'group') this.#readGroup(shape, { x, y, width, height }, place)
      else if (shape.localName === 'line' || attribute(shape, 'connectortype') || isConnector(shape)) this.#readLine(shape, { x, y, width, height }, style.get('flip') ?? '', length, place)
      else {
        const [a, b] = [place({ x, y }), place({ x: x + width, y: y + height })]
        this.flow.boxes.push({ id: attribute(shape, 'id'), words: wordsOf(shape), box: { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y } })
      }
    }
  }

  #readGroup(group: XmlElement, { x, y, width, height }: { x: number; y: number; width: number; height: number }, place: (p: Point) => Point): void {
    const pair = (name: string, otherwise: number) => attribute(group, name).split(',').map((part) => Number(part) || otherwise)
    const [[startX = 0, startY = 0], [across = 1000, down = 1000]] = [pair('coordorigin', 0), pair('coordsize', 1000)]
    this.read(children(group), (p) => place({ x: x + ((p.x - startX) * width) / across, y: y + ((p.y - startY) * height) / down }), true)
  }

  #readLine(shape: XmlElement, { x, y, width, height }: { x: number; y: number; width: number; height: number }, flip: string, length: (text: string) => number, place: (p: Point) => Point): void {
    const point = (name: string) => {
      const [px = '', py = ''] = attribute(shape, name).split(',')
      return { x: length(px.trim()), y: length(py.trim()) }
    }
    const [left, right] = flip.includes('x') ? [x + width, x] : [x, x + width]
    const [top, bottom] = flip.includes('y') ? [y + height, y] : [y, y + height]
    const isLine = shape.localName === 'line'
    const [from, to] = [isLine ? point('from') : { x: left, y: top }, isLine ? point('to') : { x: right, y: bottom }].map(place) as [Point, Point]
    const stroke = child(shape, 'stroke')
    const end = (at: Point, tip: string): FlowEnd => ({ boxId: null, at, arrow: !['', 'none', 'oval', 'diamond'].includes(attribute(stroke, tip)) })
    this.flow.lines.push({ start: end(from, 'startarrow'), end: end(to, 'endarrow'), words: '', path: [from, to] })
  }
}

/** The straight, the bent and the curved connector of Office: its shape types 32 to 40. */
const isConnector = (shape: XmlElement) => /^#_x0000_t(3[2-9]|40)$/.test(attribute(shape, 'type'))
