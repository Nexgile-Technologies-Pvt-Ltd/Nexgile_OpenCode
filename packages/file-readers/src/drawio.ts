/**
 * draw.io drawings (`.drawio`) to Markdown (DRD-8), one section a page, as `drawing-text.ts` writes it. The file is XML;
 * a page is either written as such or packed (deflate, base64), which is what older versions of draw.io save.
 *
 * - A shape's words are its label without its formatting. What stands in a lane, a group or a table is listed below it,
 *   and the data somebody gave a shape follows its words: `Check order (Owner: Sales)`.
 * - An arrow's words are its own and those of the labels on it. The ends of an entity diagram read
 *   `Customer -- [exactly one to zero or more] -- Order`.
 * - A picture that is not a mere icon is marked and counted (`pictures.ts`).
 * - Layers and shapes that draw.io hides are left out and counted in `hidden_text`.
 *
 * Runs in the converter's child process only.
 */
import { inflateRawSync } from 'node:zlib'
import { drawingMarkdown, type DrawnPage, type DrawnShape } from './drawing-text.ts'
import { howManyToHowMany, labelLine, type FlowEnd, type Point } from './flow.ts'
import { elementsOf, isElement, parseHtml, type HtmlNode } from './html-dom.ts'
import { withoutMarks } from './marks.ts'
import { OFFICE_XML_MAX_BYTES } from './office-package.ts'
import { pictureBytes, pictureKey, Pictures, type Converted } from './pictures.ts'
import type { Box } from './pptx-order.ts'
import { attribute, child, children, descendants, parseXml, type XmlElement } from './xml.ts'

/** draw.io draws 100 points an inch. */
const PER_INCH = 100
const number = (el: XmlElement | null, name: string) => Number(attribute(el, name)) || 0

const BLOCKS = new Set(['p', 'div', 'li', 'tr', 'table', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr'])

const oneLine = (text: string) => labelLine(text.split('\n'))

/** The words of a label written in HTML. */
function htmlWords(html: string): string {
  if (!/[<&]/.test(html)) return oneLine(html)
  const page = parseHtml(html.replaceAll('\n', ' '))
  for (const el of elementsOf(page)) if (['script', 'style'].includes(el.localName)) el.parentNode?.removeChild(el)
  let text = ''
  const read = (node: HtmlNode) => {
    if (!isElement(node)) {
      if (node.nodeType === 3) text += node.textContent ?? ''
      return
    }
    const isBlock = BLOCKS.has(node.localName)
    if (isBlock) text += '\n'
    for (let n = node.firstChild; n; n = n.nextSibling) read(n)
    if (isBlock) text += '\n'
    else if (['td', 'th'].includes(node.localName)) text += ' '
  }
  read(page)
  return oneLine(text)
}

/** `rounded=1;html=1;endArrow=none`, with `text` and the like as names without a value. */
const styleOf = (cell: XmlElement) =>
  new Map(
    attribute(cell, 'style')
      .split(';')
      .map((part) => part.split('='))
      .map(([name, ...value]) => [name!.trim(), value.join('=').trim()]),
  )

/** The ends of the lines of an entity diagram: how many stand there. */
const HOW_MANY: Readonly<Record<string, string>> = { ERone: 'one', ERmandOne: 'exactly one', ERmany: 'many', ERoneToMany: 'one or more', ERzeroToOne: 'zero or one', ERzeroToMany: 'zero or more' }
/** Ends that point nowhere: a line without a head, the dots and diamonds of a class diagram. */
const NO_HEAD = /^(none|oval|circle|circlePlus|diamond|diamondThin|dash|cross|box|halfCircle|ER.*)$/

/** Attributes that draw.io itself writes beside the data somebody gave a shape. */
const OWN_ATTRIBUTES = new Set(['id', 'label', 'link', 'linktarget', 'placeholders', 'placeholder', 'tooltip', 'tags', 'xmlns'])

interface Cell {
  id: string
  parent: string
  words: string
  style: Map<string, string>
  el: XmlElement
  isEdge: boolean
  isVertex: boolean
  isHidden: boolean
  below: Cell[]
}

function cellOf(el: XmlElement): Cell | null {
  // the data of a shape stands on an element around it
  const cell = el.localName === 'mxCell' ? el : child(el, 'mxCell')
  if (!cell) return null
  const style = styleOf(cell)
  const label = attribute(el, el === cell ? 'value' : 'label')
  const data: string[] = []
  if (el !== cell) {
    const attributes = (el as unknown as { attributes: { length: number; item(i: number): { name: string; value: string } } }).attributes
    for (let i = 0; i < attributes.length; i++) {
      const { name, value } = attributes.item(i)
      if (!OWN_ATTRIBUTES.has(name.toLowerCase()) && value.trim() !== '') data.push(`${name.replaceAll('_', ' ')}: ${oneLine(value)}`)
    }
  }
  const filled = attribute(el, 'placeholders') === '1' ? label.replace(/%(\w+)%/g, (all, name: string) => attribute(el, name) || all) : label
  const words = style.get('html') === '1' ? htmlWords(filled) : oneLine(filled)
  return {
    id: attribute(el, 'id') || attribute(cell, 'id'),
    parent: attribute(cell, 'parent'),
    words: words && data.length > 0 ? `${words} (${data.join(', ')})` : words,
    style,
    el: cell,
    isEdge: attribute(cell, 'edge') === '1',
    isVertex: attribute(cell, 'vertex') === '1',
    isHidden: attribute(cell, 'visible') === '0',
    below: [],
  }
}

const KINDS: Readonly<Record<string, string>> = { rhombus: 'decision', ellipse: 'circle', startState: 'start', endState: 'end', cylinder: 'database', cylinder3: 'database', umlActor: 'actor' }

/** What a shape is by its style: `shape=mxgraph.cisco.routers.router`, `resIcon=mxgraph.aws4.lambda`, `image=…/Key_Vaults.svg`. */
function kindOf(style: Map<string, string>): string {
  const plain = Object.keys(KINDS).find((name) => style.has(name) || style.get('shape') === name)
  if (plain) return KINDS[plain]!
  const drawn = [style.get('resIcon'), style.get('prIcon'), style.get('shape')].find((name) => name?.startsWith('mxgraph.'))?.split('.').at(-1)
  const picture = /([^/]+)\.(?:svg|png)$/.exec(style.get('image') ?? '')?.[1]
  return (drawn ?? picture ?? '').replace(/[_\s]+/g, ' ').trim().toLowerCase()
}

/** The names of an entity or a class stand before those of its rows, which are the same in many of them. */
const isStack = (cell: Cell) => cell.style.get('childLayout') === 'stackLayout' || cell.style.get('childLayout') === 'tableLayout' || cell.style.get('shape') === 'table'

class PageReader {
  readonly page: DrawnPage
  hidden = 0
  readonly #cells = new Map<string, Cell>()

  constructor(
    name: string,
    model: XmlElement | null,
    private readonly pictures: Pictures,
  ) {
    this.page = { name, shapes: [], flow: { boxes: [], lines: [] } }
    for (const el of children(child(model, 'root'))) {
      const cell = cellOf(el)
      if (cell) this.#cells.set(cell.id, cell)
    }
    const tops: Cell[] = []
    for (const cell of this.#cells.values()) {
      const above = this.#cells.get(cell.parent)
      if (above && above !== cell) above.below.push(cell)
      else tops.push(cell)
    }
    this.page.shapes = tops.flatMap((cell) => this.#read(cell, { x: 0, y: 0 }, '', false))
  }

  /** `at` is the corner that the cell's place is counted from. */
  #read(cell: Cell, at: Point, owner: string, isHidden: boolean): DrawnShape[] {
    if (cell.isHidden || isHidden) {
      if (cell.words && (cell.isVertex || cell.isEdge)) this.hidden += 1
      for (const inner of cell.below) this.#read(inner, at, '', true)
      return []
    }
    const geometry = child(cell.el, 'mxGeometry')
    if (cell.isEdge) {
      this.#readEdge(cell, geometry, at)
      return []
    }
    if (!cell.isVertex) return cell.below.flatMap((inner) => this.#read(inner, at, '', false))
    const box = this.#boxOf(cell, geometry, at)
    const named = owner && cell.words ? `${owner}: ${cell.words}` : cell.words
    this.page.flow.boxes.push({ id: cell.id, words: named || this.#rowWords(cell, owner), kind: kindOf(cell.style), box, isLabel: cell.style.has('text') && owner === '' })
    const name = isStack(cell) ? cell.words : cell.style.get('shape') === 'tableRow' ? owner : ''
    const corner = box ? { x: box.x * PER_INCH, y: box.y * PER_INCH } : at
    const words = [cell.words, this.#pictureMark(cell, geometry)].filter((part) => part !== '').join(' ')
    return [{ words, box, inside: cell.below.flatMap((inner) => this.#read(inner, corner, name, false)) }]
  }

  #pictureMark(cell: Cell, geometry: XmlElement | null): string {
    const data = styledPicture(cell.el)
    if (data === null) return ''
    const place = this.page.name ? `on page ${this.page.name}` : null
    return this.pictures.mark({ name: data, bytes: pictureBytes(() => new Uint8Array(Buffer.from(data, 'base64'))), width: number(geometry, 'width'), height: number(geometry, 'height'), place })
  }

  /** A row of a table has its words in its cells. */
  #rowWords(cell: Cell, owner: string): string {
    if (cell.style.get('shape') !== 'tableRow') return ''
    const words = cell.below.map((inner) => inner.words).filter((text) => text !== '')
    return words.length > 0 ? `${owner ? `${owner}: ` : ''}${words.join(' ')}` : ''
  }

  #boxOf(cell: Cell, geometry: XmlElement | null, at: Point): Box | null {
    if (!geometry) return null
    const [width, height] = [number(geometry, 'width'), number(geometry, 'height')]
    let [x, y] = [number(geometry, 'x'), number(geometry, 'y')]
    // a place within its holder, in parts of its size
    if (attribute(geometry, 'relative') === '1') {
      const around = child(this.#cells.get(cell.parent)?.el, 'mxGeometry')
      const offset = children(geometry).find((el) => attribute(el, 'as') === 'offset') ?? null
      ;[x, y] = [x * number(around, 'width') + number(offset, 'x'), y * number(around, 'height') + number(offset, 'y')]
    }
    return { x: (at.x + x) / PER_INCH, y: (at.y + y) / PER_INCH, width: width / PER_INCH, height: height / PER_INCH }
  }

  #readEdge(cell: Cell, geometry: XmlElement | null, at: Point): void {
    const point = (el: XmlElement): Point => ({ x: (at.x + number(el, 'x')) / PER_INCH, y: (at.y + number(el, 'y')) / PER_INCH })
    const named = (name: string) => children(geometry).find((el) => attribute(el, 'as') === name) ?? null
    const end = (side: 'source' | 'target', arrow: string, usual: string): FlowEnd => {
      const loose = named(`${side}Point`)
      return { boxId: attribute(cell.el, side) || null, at: loose && point(loose), arrow: !NO_HEAD.test(cell.style.get(arrow) || usual) }
    }
    const [start, stop] = [end('source', 'startArrow', 'none'), end('target', 'endArrow', 'classic')]
    const counts = [cell.style.get('startArrow') ?? '', cell.style.get('endArrow') ?? ''].map((name) => HOW_MANY[name] ?? '')
    const labels = [cell.words, ...cell.below.filter((inner) => !inner.isHidden).map((inner) => inner.words), howManyToHowMany(counts)]
    const ends = [start, stop].map(({ boxId, at: loose }) => loose ?? (boxId === null ? null : this.#middleOf(boxId)))
    const path = [ends[0], ...children(named('points')).map(point), ends[1]].filter((p) => p !== null && p !== undefined)
    this.page.flow.lines.push({ start, end: stop, words: labels.filter((label) => label !== '').join(' / '), path })
  }

  /** The middle of a cell, wherever it is in the file. */
  #middleOf(id: string): Point | null {
    const cell = this.#cells.get(id)
    let at: Point = { x: 0, y: 0 }
    const above: Cell[] = []
    for (let up = cell; up && !above.includes(up) && above.length < 100; up = this.#cells.get(up.parent)) above.unshift(up)
    let box: Box | null = null
    for (const holder of above) {
      if (!holder.isVertex) continue
      box = this.#boxOf(holder, child(holder.el, 'mxGeometry'), at)
      if (!box) return null
      at = { x: box.x * PER_INCH, y: box.y * PER_INCH }
    }
    return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
}

/** The model of a page, unpacked when it is packed; null for a page without any. */
function modelOf(diagram: XmlElement): XmlElement | null {
  const plain = child(diagram, 'mxGraphModel')
  const packed = (diagram.textContent ?? '').trim()
  if (plain || packed === '') return plain
  const text = packed.startsWith('%') || packed.startsWith('<') ? packed : inflateRawSync(Buffer.from(packed, 'base64'), { maxOutputLength: OFFICE_XML_MAX_BYTES }).toString('utf8')
  return parseXml(withoutMarks(text.startsWith('%') ? decodeURIComponent(text) : text)).documentElement
}

/** A picture that somebody put into a drawing stands in its shape's style: `image=data:image/png,iVBOR…`. */
const PICTURE_IN_STYLE = /(?:^|;)image=data:image\/[\w.+-]+(?:;base64)?,([A-Za-z0-9+/=]+)/
const styledPicture = (cell: XmlElement): string | null => PICTURE_IN_STYLE.exec(attribute(cell, 'style'))?.[1] ?? null

/** The file's pages, unpacked. */
function diagramsOf(text: string): Array<{ name: string; model: XmlElement | null }> {
  const root = parseXml(withoutMarks(text)).documentElement
  if (!['mxfile', 'mxGraphModel'].includes(root.localName)) throw new Error('the file holds no drawing')
  // the parser closes what a file cut short leaves open
  if (!text.trimEnd().endsWith(`</${root.localName}>`)) throw new Error('the file is not whole')
  if (root.localName === 'mxGraphModel') return [{ name: '', model: root }]
  return children(root).flatMap((el) => (el.localName === 'diagram' ? [{ name: oneLine(attribute(el, 'name')), model: modelOf(el) }] : []))
}

/** The picture with this key, or null. */
export function drawioPicture(text: string, key: string): Uint8Array | null {
  for (const { model } of diagramsOf(text)) {
    for (const cell of model ? descendants(model) : []) {
      const data = cell.localName === 'mxCell' ? styledPicture(cell) : null
      const bytes = data === null ? null : new Uint8Array(Buffer.from(data, 'base64'))
      if (bytes && pictureKey(bytes) === key) return bytes
    }
  }
  return null
}

/** The drawing's text as Markdown, and the notes of what it holds beside plain text. */
export function convertDrawio(text: string): Converted {
  const pictures = new Pictures()
  const pages = diagramsOf(text).map(({ name, model }) => new PageReader(name, model, pictures))
  const hidden = pages.reduce((sum, page) => sum + page.hidden, 0)
  const placed = pictures.place(drawingMarkdown(pages))
  return { ...placed, notes: [...(hidden > 0 ? [{ code: 'hidden_text' as const, count: hidden, places: [] }] : []), ...placed.notes] }
}
