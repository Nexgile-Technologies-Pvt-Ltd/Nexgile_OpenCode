/**
 * Visio drawings (`.vsdx`) to Markdown (DRD-8), one section a page, as `drawing-text.ts` writes it. What a shape does not
 * say itself it has from its master, the shape of the stencil it was made from.
 *
 * - What stands in a container or a lane is listed below it, and the data of a shape follows its words:
 *   `Check order (Owner: Sales)`.
 * - An arrow leads where Visio has glued it, or to the shape its end lies at. The ends of an entity diagram read
 *   `Customer -- [exactly one to zero or more] -- Order`.
 * - A picture that is not a mere icon is marked and counted (`pictures.ts`).
 * - Comments follow their page, counted in `comments`. Words on hidden layers, or that a shape hides, are left out and
 *   counted in `hidden_text`. The words of background pages stand once at the top.
 *
 * Runs in the converter's child process only.
 */
import { type FileBytes } from './bytes.ts'
import { drawingMarkdown, type DrawnPage, type DrawnShape } from './drawing-text.ts'
import { howManyToHowMany, labelLine, type FlowEnd, type Point } from './flow.ts'
import { withoutMarks } from './marks.ts'
import type { ReadingNote } from './notes.ts'
import { byId, openPackage, partText, readPart, relationshipId, relationships, type Parts, type Relationship } from './office-package.ts'
import { pictureBytes, Pictures, type Converted } from './pictures.ts'
import type { Box } from './pptx-order.ts'
import { attribute, child, children, descendants, parseXml, type XmlElement } from './xml.ts'

/** Line ends that do not point (dots, squares, diamonds and strokes), and those of an entity diagram. */
const NO_HEAD = new Set(['', '0', '9', '10', '11', ...Array.from({ length: 19 }, (_, i) => String(20 + i)), '41', '42'])
const HOW_MANY: Readonly<Record<string, string>> = { 24: 'one', 25: 'exactly one', 27: 'many', 28: 'one or more', 29: 'zero or more', 30: 'zero or one' }

/** From the places in a shape to those on the page, in inches from its upper left corner. */
type Place = (p: Point) => Point

const named = (el: XmlElement | null, kind: string, name: string) => children(el).find((c) => c.localName === kind && attribute(c, 'N') === name) ?? null
const isOn = (value: string) => ['1', 'true'].includes(value.toLowerCase())

/** `Dynamic connector.23` is another copy of a master, `UMLDecisionBlock` a name that a program gave. */
const nameOf = (el: XmlElement) =>
  labelLine([
    (attribute(el, 'Name') || attribute(el, 'NameU'))
      .replace(/\.\d+$/, '')
      .replace(/^.*\./, '')
      .replace(/([a-z])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$2 '),
  ])

class VisioFile {
  readonly #parts: Parts
  readonly #main: string
  readonly #masters = new Map<string, { name: string; part: string }>()
  readonly #read = new Map<string, XmlElement | null>()
  /** What the pictures of a page are, by the page's part. */
  readonly #images = new Map<string, ReadonlyMap<string, Relationship>>()
  readonly styles = new Map<string, XmlElement>()

  constructor(private readonly bytes: FileBytes) {
    this.#parts = openPackage(bytes, (path) => !/^visio\/(embeddings|media)\//i.test(path))
    this.#main = relationships(this.#parts, '').find((r) => r.kind === 'document' && !r.external)?.target ?? 'visio/document.xml'
    const document = this.part(this.#main)
    if (!document) throw new Error('the file holds no drawing')
    for (const style of children(child(document, 'StyleSheets'))) this.styles.set(attribute(style, 'ID'), style)
    for (const { el, part } of this.#list('masters')) this.#masters.set(attribute(el, 'ID'), { name: nameOf(el), part })
  }

  part(path: string): XmlElement | null {
    if (!this.#read.has(path)) {
      const text = partText(this.#parts, path)
      this.#read.set(path, text === null ? null : parseXml(withoutMarks(text)).documentElement)
    }
    return this.#read.get(path)!
  }

  #related = (path: string, kind: string): Relationship[] => relationships(this.#parts, path).filter((r) => r.kind === kind && !r.external)

  /** The entries of `pages.xml` or `masters.xml`, and the part each one names. */
  #list(kind: 'pages' | 'masters'): Array<{ el: XmlElement; part: string }> {
    const [list] = this.#related(this.#main, kind)
    if (!list) return []
    const parts = byId(relationships(this.#parts, list.target))
    return children(this.part(list.target)).map((el) => ({ el, part: parts.get(relationshipId(child(el, 'Rel') ?? el))?.target ?? '' }))
  }
  pages = () => this.#list('pages')

  comments = (): XmlElement[] => this.#related(this.#main, 'comments').flatMap((r) => (this.part(r.target) ? descendants(this.part(r.target)!).filter((el) => el.localName === 'CommentEntry') : []))

  /** The end that the drawing's theme gives a line (`start`, `end`), by the number of the line's style in it. */
  themedEnd(style: string, end: 'start' | 'end'): string {
    const [theme] = this.#related(this.#main, 'theme')
    const styles = theme && this.part(theme.target) ? descendants(this.part(theme.target)!).find((el) => el.localName === 'fmtConnectorSchemeLineStyles') : undefined
    return attribute(child(children(styles)[Number(style) - 1], 'lineEx'), end)
  }

  /** The picture that a shape shows, on the page in `part`. */
  picture(part: string, shape: XmlElement): { name: string; bytes: () => Uint8Array | null } {
    const id = relationshipId(child(child(shape, 'ForeignData'), 'Rel') ?? shape)
    let images = this.#images.get(part)
    if (!images) this.#images.set(part, (images = byId(relationships(this.#parts, part).filter((r) => !r.external))))
    const image = images.get(id)?.target ?? ''
    return { name: image, bytes: pictureBytes((max) => readPart(this.bytes, image, max)) }
  }

  masterName = (id: string): string => this.#masters.get(id)?.name ?? ''
  /** The shape of a master with the id, or its first one. */
  masterShape(master: string, id: string): XmlElement | null {
    const contents = this.part(this.#masters.get(master)?.part ?? '')
    if (!contents) return null
    if (id === '') return child(child(contents, 'Shapes'), 'Shape')
    return descendants(contents, (el) => ['Shapes', 'Shape'].includes(el.localName)).find((el) => el.localName === 'Shape' && attribute(el, 'ID') === id) ?? null
  }
}

/** A shape on a page, with the one of its master that it is made from. */
class Shape {
  readonly id: string
  readonly master: string
  readonly #from: XmlElement | null
  readonly #cells: Map<string, string>

  constructor(
    readonly file: VisioFile,
    readonly el: XmlElement,
    around: string,
  ) {
    this.id = attribute(el, 'ID')
    this.master = attribute(el, 'Master') || around
    this.#from = this.master ? file.masterShape(this.master, attribute(el, 'Master') ? '' : attribute(el, 'MasterShape')) : null
    this.#cells = new Map([...children(this.#from), ...children(el)].filter((c) => c.localName === 'Cell').map((c) => [attribute(c, 'N'), attribute(c, 'V')]))
  }

  cell = (name: string): string => this.#cells.get(name) ?? ''
  number = (name: string): number => Number(this.cell(name)) || 0
  has = (name: string): boolean => this.#cells.has(name)

  /** A setting of its line, from the nearest style that has it. */
  lineCell(name: string): string {
    if (this.has(name)) return this.cell(name)
    const seen = new Set<string>()
    for (let id = attribute(this.el, 'LineStyle') || attribute(this.#from, 'LineStyle'); id && !seen.has(id); ) {
      seen.add(id)
      const style = this.file.styles.get(id) ?? null
      const cell = named(style, 'Cell', name)
      if (cell) return attribute(cell, 'V')
      id = attribute(style, 'LineStyle')
    }
    return ''
  }

  words(): string {
    const text = child(this.el, 'Text') ?? child(this.#from, 'Text')
    return labelLine((text?.textContent ?? '').split(/[\n\u2028]/))
  }

  /** What somebody wrote into its fields: `Owner: Sales`. What the stencil filled in says nothing about this drawing. */
  data(): string[] {
    const rows = (el: XmlElement | null) => new Map(children(named(el, 'Section', 'Property')).map((row) => [attribute(row, 'N') || attribute(row, 'IX'), row]))
    const from = rows(this.#from)
    return [...rows(this.el)].flatMap(([key, row]) => {
      const cell = (name: string) => named(row, 'Cell', name) ?? named(from.get(key) ?? null, 'Cell', name)
      const value = named(row, 'Cell', 'Value')
      // an empty field is a 0 without a unit
      const isEmpty = attribute(value, 'F') === 'Inh' || (attribute(value, 'V') === '0' && attribute(value, 'U') === '')
      const [label, text] = [attribute(cell('Label'), 'V') || key, attribute(value, 'V').replace(/T00:00:00(\.0+)?$/, '')].map((part) => labelLine([part]))
      return text === '' || isEmpty || isOn(attribute(cell('Invisible'), 'V')) ? [] : [`${label}: ${text}`]
    })
  }

  /** Whether the words are its own, not those that the stencil gave it. */
  hasOwnWords = (): boolean => child(this.el, 'Text') !== null

  /** The rows of its first outline, those of its master where it has none. */
  outline(): XmlElement[] {
    const of = (el: XmlElement | null) => children(named(el, 'Section', 'Geometry')).filter((row) => row.localName === 'Row')
    return of(this.el).length > 0 ? of(this.el) : of(this.#from)
  }

  isLine = (): boolean => this.has('BeginX') && this.has('EndX')

  /** Its frame in the one around it. */
  frame(place: Place): Place {
    const angle = this.number('Angle')
    const [flipX, flipY] = [isOn(this.cell('FlipX')) ? -1 : 1, isOn(this.cell('FlipY')) ? -1 : 1]
    return ({ x, y }) => {
      const [dx, dy] = [(x - this.number('LocPinX')) * flipX, (y - this.number('LocPinY')) * flipY]
      return place({ x: this.number('PinX') + dx * Math.cos(angle) - dy * Math.sin(angle), y: this.number('PinY') + dx * Math.sin(angle) + dy * Math.cos(angle) })
    }
  }

  box(place: Place): Box {
    const frame = this.frame(place)
    const corners = [0, this.number('Width')].flatMap((x) => [0, this.number('Height')].map((y) => frame({ x, y })))
    const [xs, ys] = [corners.map((p) => p.x), corners.map((p) => p.y)]
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
  }
}

interface Read {
  id: string
  drawn: DrawnShape
  /** The containers and the lists it stands in. */
  in: string[]
}

class PageReader {
  readonly page: DrawnPage
  hidden = 0
  readonly #ends = new Map<string, string>()
  readonly #hiddenLayers = new Set<string>()
  /** The parts of a shape that were drawn with it belong to it. */
  readonly #whole = new Map<string, string>()
  readonly #words = new Map<string, string>()

  constructor(
    private readonly file: VisioFile,
    entry: XmlElement,
    contents: XmlElement | null,
    private readonly pictureMark: (shape: XmlElement, box: Box) => string,
  ) {
    this.page = { name: labelLine([attribute(entry, 'Name') || attribute(entry, 'NameU')]), shapes: [], flow: { boxes: [], lines: [] } }
    const sheet = child(entry, 'PageSheet')
    const cell = (name: string) => Number(attribute(named(sheet, 'Cell', name), 'V')) || 0
    for (const row of children(named(sheet, 'Section', 'Layer'))) if (attribute(named(row, 'Cell', 'Visible'), 'V') === '0') this.#hiddenLayers.add(attribute(row, 'IX'))
    for (const glue of children(child(contents, 'Connects'))) this.#ends.set(`${attribute(glue, 'FromSheet')} ${attribute(glue, 'FromCell')}`, attribute(glue, 'ToSheet'))

    // Visio counts up from the lower left corner, in the units of what is drawn
    const [height, scale] = [cell('PageHeight'), cell('DrawingScale') > 0 && cell('PageScale') > 0 ? cell('PageScale') / cell('DrawingScale') : 1]
    const place: Place = ({ x, y }) => ({ x: x * scale, y: (height - y) * scale })
    const tops = children(child(contents, 'Shapes')).flatMap((el) => this.#read(new Shape(this.file, el, ''), place))
    this.page.shapes = nested(tops)
    for (const line of this.page.flow.lines) for (const end of [line.start, line.end]) if (end.boxId) end.boxId = this.#whole.get(end.boxId) ?? end.boxId
  }

  wordsAt = (shape: string): string => this.#words.get(this.#whole.get(shape) ?? shape) ?? ''

  #isHidden(shape: Shape): boolean {
    const layers = shape.cell('LayerMember').split(';').filter((layer) => layer !== '')
    return layers.length > 0 && layers.every((layer) => this.#hiddenLayers.has(layer))
  }

  #read(shape: Shape, place: Place): Read[] {
    if (this.#isHidden(shape)) {
      if (this.#allWords(shape).length > 0) this.hidden += 1
      return []
    }
    if (shape.isLine()) {
      this.#readLine(shape, place)
      return []
    }
    const inside = this.#inside(shape)
    const parts = shape.master ? inside.filter((part) => attribute(part.el, 'MasterShape')) : []
    for (const part of parts) for (const el of [part.el, ...descendants(part.el)]) if (el.localName === 'Shape') this.#whole.set(attribute(el, 'ID'), shape.id)
    const shown = this.#shownWords(shape)
    const name = shown || labelLine(parts.flatMap((part) => this.#allWords(part)))
    const data = shape.data()
    const box = shape.box(place)
    const said = name && data.length > 0 ? `${name} (${data.join(', ')})` : name || data.join(', ')
    const words = [said, child(shape.el, 'ForeignData') ? this.pictureMark(shape.el, box) : ''].filter((part) => part !== '').join(' ')
    this.#words.set(shape.id, name)
    this.page.flow.boxes.push({ id: shape.id, words: name, kind: this.file.masterName(attribute(shape.el, 'Master')), box, isLabel: shape.master === '' })
    const own = inside.filter((part) => !parts.includes(part)).flatMap((part) => this.#read(part, shape.frame(place)))
    const formula = attribute(named(shape.el, 'Cell', 'Relationships'), 'F')
    const holders = [...formula.matchAll(/DEPENDSON\([45],([^)]*(?:\(\)[^)]*)*)\)/g)].flatMap(([, list]) => [...list!.matchAll(/Sheet\.(\d+)!/g)].map(([, id]) => id!))
    return [{ id: shape.id, drawn: { words, box, inside: own.map(({ drawn }) => drawn) }, in: holders }]
  }

  #inside = (shape: Shape): Shape[] => children(child(shape.el, 'Shapes')).map((el) => new Shape(this.file, el, shape.master))

  #shownWords(shape: Shape): string {
    const words = shape.words()
    if (words === '' || !isOn(shape.cell('HideText'))) return words
    if (shape.hasOwnWords()) this.hidden += 1
    return ''
  }

  /** The words of a shape and of all its parts. */
  #allWords = (shape: Shape): string[] => [this.#shownWords(shape), ...this.#inside(shape).flatMap(this.#allWords)].filter((words) => words !== '')

  #readLine(shape: Shape, place: Place): void {
    const at = (side: 'Begin' | 'End') => place({ x: shape.number(`${side}X`), y: shape.number(`${side}Y`) })
    const tip = (side: 'Begin' | 'End') => {
      const set = shape.lineCell(`${side}Arrow`)
      return set === 'Themed' ? this.file.themedEnd(shape.lineCell('QuickStyleLineMatrix'), side === 'Begin' ? 'start' : 'end') : set
    }
    const end = (side: 'Begin' | 'End'): FlowEnd => ({ boxId: this.#ends.get(`${shape.id} ${side}X`) ?? null, at: at(side), arrow: !NO_HEAD.has(tip(side)) })
    const frame = shape.frame(place)
    const corners = shape.outline().map((row) => ['X', 'Y'].map((name) => attribute(named(row, 'Cell', name), 'V')))
    const path = corners.length > 2 && corners.every((corner) => !corner.includes('')) ? corners.map(([x, y]) => frame({ x: Number(x), y: Number(y) })) : [at('Begin'), at('End')]
    const labels = [...this.#allWords(shape), howManyToHowMany([HOW_MANY[tip('Begin')] ?? '', HOW_MANY[tip('End')] ?? ''])].filter((label) => label !== '')
    this.page.flow.lines.push({ start: end('Begin'), end: end('End'), words: labels.join(' / '), path })
  }
}

/** Puts what stands in a container below it, in the smallest one when there are several. */
function nested(shapes: Read[]): DrawnShape[] {
  const byId = new Map(shapes.map((shape) => [shape.id, shape]))
  const holderOf = new Map<Read, Read>()
  const area = ({ drawn: { box } }: Read) => (box ? box.width * box.height : 0)
  for (const shape of shapes) {
    const [holder] = shape.in.flatMap((id) => byId.get(id) ?? []).filter((other) => other !== shape).sort((a, b) => area(a) - area(b))
    let up: Read | undefined = holder
    while (up && up !== shape) up = holderOf.get(up)
    if (holder && !up) holderOf.set(shape, holder)
  }
  for (const [shape, holder] of holderOf) holder.drawn.inside.push(shape.drawn)
  return shapes.filter((shape) => !holderOf.has(shape)).map(({ drawn }) => drawn)
}

/** The drawing's text as Markdown, and the notes of what it holds beside plain text. */
export function convertVsdx(bytes: FileBytes): Converted {
  const pictures = new Pictures()
  const file = new VisioFile(bytes)
  const all = file.pages().map(({ el, part }) => ({ id: attribute(el, 'ID'), isBehind: isOn(attribute(el, 'Background')), reader: new PageReader(file, el, file.part(part), (shape, box) => pictures.mark({ ...file.picture(part, shape), width: box.width * 96, height: box.height * 96, place: `on page ${attribute(el, 'Name')}` })) }))
  const wordsOf = (shapes: DrawnShape[]): string[] => shapes.flatMap(({ words, inside }) => [words, ...wordsOf(inside)]).filter((words) => words !== '')
  const behind = new Set(all.filter((page) => page.isBehind).flatMap(({ reader }) => wordsOf(reader.page.shapes)))

  let comments = 0
  const entries = file.comments()
  const sections = all.filter((page) => !page.isBehind).map(({ id, reader }) => {
    const remarks = entries.filter((entry) => attribute(entry, 'PageID') === id).flatMap((entry) => {
      const text = labelLine((entry.textContent ?? '').split('\n'))
      if (text === '') return []
      comments += 1
      const about = reader.wordsAt(attribute(entry, 'ShapeID'))
      return [`[Comment ${comments}${about ? ` on ${about}` : ''}: ${text}]`]
    })
    return { page: reader.page, remarks }
  })
  const notes: ReadingNote[] = []
  const hidden = all.reduce((sum, { reader }) => sum + reader.hidden, 0)
  if (hidden > 0) notes.push({ code: 'hidden_text', count: hidden, places: [] })
  if (comments > 0) notes.push({ code: 'comments', count: comments, places: [] })
  const placed = pictures.place([...[...behind].map((words) => `Behind the pages: ${words}`), drawingMarkdown(sections)].join('\n\n'))
  return { ...placed, notes: [...notes, ...placed.notes] }
}
