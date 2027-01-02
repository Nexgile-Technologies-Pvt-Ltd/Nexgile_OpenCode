/**
 * Reads the places of a text that flows: Word and PowerPoint, which write paragraphs, tables and runs with the same grammar and other names.
 *
 * A place can be cut into several runs, because Word begins a new one where somebody typed on. So the marks are looked for in the text of a whole
 * paragraph, and the value stands in the first of its runs, in the letters of that one.
 *
 * | Where a part begins and ends | What is there for each entry |
 * | --- | --- |
 * | in the same paragraph, with other words beside it | the words between the marks |
 * | in the same paragraph, and nothing else stands in it | the paragraph |
 * | in two paragraphs beside each other | the paragraphs and tables between them, without the lines that only hold a mark |
 * | in the same row of a table, in two cells | the row |
 * | in two rows | the rows, without those that only hold a mark |
 */
import { marksIn, sayMark, type Mark } from './marks.ts'
import { type PartPiece, type Piece, pairsOf, type Problems, shortly } from './pieces.ts'
import { above, attributeIn, childNamed, elementsNamed, type MappedElement, mapXml, readText } from './xml-map.ts'

/** What Word or PowerPoint calls its things. */
export interface Dialect {
  /** How the names of its own elements begin: `w:`. */
  root: string
  paragraph: string
  /** The properties of a paragraph. */
  paragraphHead: string
  run: string
  runHead: string
  text: string
  row: string
  table: string
  /** Elements whose inside is a flow of its own, with paragraphs in it: a text box in a paragraph. */
  hasOwnFlow: string
  /** A paragraph with one of these stays, also when no text but a mark stands in it. */
  keeps: readonly string[]
  /** The code of a field, in which no value can be put. */
  code: string
  /** What has to hold a paragraph as its last thing, whatever a condition leaves out. */
  rooms: readonly string[]
  /** What goes together with a table that has no rows left. Null: the table alone. */
  frame: string | null
}

/** A place in a run. A new line and a tab are elements there, so whoever writes a value closes the run and opens it again. */
export interface InRun {
  /** The properties of the run as they stand there, or nothing. */
  runHead: string
  /** Of the paragraph. Only a free place needs it, whose paragraph is made anew. */
  paragraphHead: string
  /** The paragraph stands on the page itself, and not in a table, in a box or at the edge of the page. */
  isOnPage?: true
  /** The room for its words where it stands in a cell of a table or in a box, in twentieths of a point. */
  width?: number
}

interface Leaf {
  element: MappedElement
  run: MappedElement | null
  /** Where its text begins in that of the paragraph. */
  at: number
  text: string
  places: Int32Array | null
}
interface Spot {
  paragraph: Paragraph
  /** Where the mark begins and ends in the XML. */
  from: number
  to: number
  leaf: Leaf
}
interface Paragraph {
  element: MappedElement
  leaves: Leaf[]
  text: string
  marks: Mark[]
}
/** `from` to `to` of the XML is this instead. */
type Change = { from: number; to: number } & ({ put: Array<Piece<InRun>> } | PartChange)
interface PartChange {
  from: number
  to: number
  part: Omit<PartPiece<InRun>, 'body'>
  /** Where its two marks stand: of two parts at the same place, one is around the other one, or they are beside each other in a row. */
  begins: number
  ends: number
  /** What closes and opens the run around it, and in it. */
  before: string
  first: string
  last: string
  behind: string
}

export function readFlow(xml: string, dialect: Dialect, problems: Problems, name: string): Array<Piece<InRun>> {
  // most parts of a file have no place at all
  if (!xml.includes('{')) return [xml]
  const root = mapXml(xml)
  // some programs call the same things by other prefixes, and then not one paragraph would be found
  if (root === null || !root.name.startsWith(dialect.root)) {
    problems.add(name, 'This part of the file cannot be read. Open the file in the program that wrote it, and save it again.')
    return [xml]
  }
  for (const { 0: text } of [...xml.matchAll(/<[^<>]*\{\{[^{}<>]*\}\}/g)].flatMap(([tag]) => [...tag.matchAll(/\{\{[^{}]*\}\}/g)])) problems.add(name, `${text} stands behind a picture or a link, where nobody would put a value in. Write it into the text.`)
  if (dialect.code !== '') for (const code of elementsNamed(root, dialect.code)) if (xml.slice(code.inside, code.outside).includes('{{')) problems.add(name, 'A place stands in the code of a field, where nobody would put a value in. Write it into the text.')
  const paragraphs = elementsNamed(root, dialect.paragraph).map((element) => paragraphOf(xml, element, dialect))
  const changes: Change[] = []
  const marks = paragraphs.flatMap((paragraph) => {
    const { marks: some, wrong } = marksIn(paragraph.text)
    paragraph.marks = some
    problems.wrong(shortly(paragraph.text) || name, wrong)
    return some.map((mark) => ({ mark, where: shortly(paragraph.text, mark.from), spot: spotOf(paragraph, mark) }))
  })
  if (marks.length === 0) return [xml]

  /** Whether something else than a text stands before or behind these places of the XML. */
  const holdsMore = ({ element }: Paragraph, from = element.to, to = element.to): boolean => dialect.keeps.some((name) => elementsNamed(element, name).some((one) => one.from < from || one.from >= to))
  const byElement = new Map(paragraphs.map((paragraph) => [paragraph.element, paragraph]))
  const isBare = (element: MappedElement): boolean => {
    const paragraph = byElement.get(element)!
    return paragraph.marks.length > 0 && besideParts(paragraph).trim() === '' && !holdsMore(paragraph)
  }
  /** Rows and paragraphs that only hold marks: they go. */
  const gone = new Set<MappedElement>()

  for (const { begin, end } of pairsOf(marks, problems)) {
    const { mark, where, spot } = begin
    const part = { is: 'part', way: mark.way, isWithout: mark.kind === 'without', where } as const
    const [first, last] = [spot.paragraph, end.spot.paragraph]
    if (first === last) {
      // the marks of a part around this one are no words
      const isAlone = first.marks.every(({ kind, from }) => (from < mark.from ? kind === 'begin' || kind === 'without' : from <= end.mark.from || kind === 'end')) && besideParts(first, 0, mark.from).trim() === '' && besideParts(first, end.mark.to).trim() === ''
      const isAll = isAlone && !holdsMore(first, spot.from, end.spot.to)
      if (isAll) {
        changes.push({ from: first.element.from, to: first.element.to, part, begins: spot.from, ends: end.spot.to, before: '', first: '', last: '', behind: '' })
        continue
      }
      if (spot.leaf.run?.parent !== end.spot.leaf.run?.parent) {
        problems.add(where, `${sayMark(mark)} and ${sayMark(end.mark)} have to stand in the same words: one of them is in a link or in a field, and the other one is not.`)
        continue
      }
      const [open, close] = [runOf(xml, spot.leaf, dialect), runOf(xml, end.spot.leaf, dialect)]
      changes.push({ from: spot.from, to: end.spot.to, part, begins: spot.from, ends: end.spot.to, before: open.end, first: open.begin, last: close.end, behind: close.begin })
      continue
    }
    const range = rangeOf(first.element, last.element, dialect)
    if (typeof range === 'string') {
      problems.add(where, `${sayMark(mark)} ${range}`)
      continue
    }
    const [from, to] = range
    if (from.name === dialect.row) {
      const rows = from.parent!.children.slice(from.parent!.children.indexOf(from), from.parent!.children.indexOf(to) + 1).filter((one) => one.name === dialect.row)
      for (const row of new Set([from, to])) {
        if (rows.length > 1 && elementsNamed(row, dialect.paragraph).every((one) => isBare(one) || byElement.get(one)!.text.trim() === '')) gone.add(row)
      }
      // a line of a cell in which only the mark stands, above the one with the words
      for (const { element } of [first, last]) if (isBare(element) && element.parent!.children.some((one) => one.name === dialect.paragraph && !isBare(one))) gone.add(element)
    } else for (const { element } of [first, last]) if (isBare(element)) gone.add(element)
    changes.push({ from: from.from, to: to.to, part, begins: spot.from, ends: end.spot.to, before: '', first: '', last: '', behind: '' })
  }

  for (const element of gone) changes.push({ from: element.from, to: element.to, put: [] })
  for (const paragraph of paragraphs) {
    if (paragraph.marks.length > 0) changes.push(...changesIn(xml, paragraph, dialect, problems))
  }
  return restOf(xml, changes, problems)
}

function paragraphOf(xml: string, element: MappedElement, dialect: Dialect): Paragraph {
  let text = ''
  const leaves = elementsNamed(element, dialect.text, (one) => one.name !== dialect.hasOwnFlow).map((leaf): Leaf => {
    const read = readText(xml, leaf.inside, leaf.outside)
    const at = text.length
    text += read.text
    return { element: leaf, run: above(leaf, ({ name }) => name === dialect.run), at, ...read }
  })
  return { element, leaves, text, marks: [] }
}

/** The text without the marks at which a part begins or ends. */
const besideParts = ({ text, marks }: Paragraph, first = 0, last = text.length): string =>
  marks.reduceRight((left, { kind, from, to }) => ((kind === 'begin' || kind === 'without' || kind === 'end') && from >= first && to <= last ? left.slice(0, from - first) + left.slice(to - first) : left), text.slice(first, last))
const sayFree = (text: string, { from, to }: Mark): string => text.slice(from, to)

const rawAt = ({ element, at, places }: Leaf, index: number): number => (places ? places[index - at]! : element.inside + index - at)
const leafAt = ({ leaves }: Paragraph, index: number): Leaf => leaves.findLast(({ at, text }) => at <= index && text !== '')!

function spotOf(paragraph: Paragraph, mark: Mark): Spot {
  const [leaf, last] = [leafAt(paragraph, mark.from), leafAt(paragraph, mark.to - 1)]
  return { paragraph, leaf, from: rawAt(leaf, mark.from), to: last.places ? last.places[mark.to - last.at]! : rawAt(last, mark.to) }
}

const headOf = (xml: string, run: MappedElement | null, name: string): string => {
  const head = childNamed(run, name)
  return head ? xml.slice(head.from, head.to) : ''
}

/** How a run is closed in the middle of its text, and opened again with the same letters. */
function runOf(xml: string, { run, element }: Leaf, dialect: Dialect): { end: string; begin: string } {
  const open = run ? xml.slice(run.from, run.inside) : ''
  return { end: `</${element.name}>${run ? `</${run.name}>` : ''}`, begin: `${open}${headOf(xml, run, dialect.runHead)}${openText(dialect)}` }
}
export const openText = ({ text }: Dialect): string => (text === 'w:t' ? '<w:t xml:space="preserve">' : `<${text}>`)

/** The things beside each other that hold both paragraphs, or why there are none. */
function rangeOf(first: MappedElement, last: MappedElement, dialect: Dialect): [MappedElement, MappedElement] | string {
  const wayTo = (element: MappedElement): MappedElement[] => {
    const way: MappedElement[] = []
    for (let one: MappedElement | null = element; one; one = one.parent) way.unshift(one)
    return way
  }
  const [one, other] = [wayTo(first), wayTo(last)]
  let depth = 0
  while (one[depth + 1] === other[depth + 1]) depth++
  const common = one[depth]!
  const [from, to] = [one[depth + 1]!, other[depth + 1]!]
  if (common.name === dialect.row) return [common, common]
  if (common.name === dialect.table) return [from, to]
  if (from === first && to === last) return [from, to]
  const table = (element: MappedElement, way: MappedElement[]) => element !== way.at(-1) && way.some(({ name }) => name === dialect.table)
  if (table(from, one) !== table(to, other)) return `begins ${table(from, one) ? 'in a table and ends outside of it' : 'outside of a table and ends in it'}. Both have to stand in the table, or both outside.`
  return 'and its end stand in two different places of the page. Write both into the same text box, the same cell or the same row.'
}

/** Only for Word, where a table can stand in the place of a paragraph. */
function roomAround(xml: string, paragraph: MappedElement): Pick<InRun, 'isOnPage' | 'width'> {
  if (paragraph.parent?.name === 'w:body') return { isOnPage: true }
  for (let around = paragraph.parent; around; around = around.parent) {
    if (around.name === 'w:tc') {
      const [properties] = around.children.filter(({ name }) => name === 'w:tcPr')
      const size = properties?.children.find(({ name }) => name === 'w:tcW')
      const width = size && ['dxa', null].includes(attributeIn(xml, size, 'w:type')) ? Number(attributeIn(xml, size, 'w:w')) : 0
      // what Word leaves free on both sides of the words of a cell
      return width > 0 ? { width: Math.max(600, width - 216) } : {}
    }
    if (around.name === 'wp:inline' || around.name === 'wp:anchor') {
      const size = around.children.find(({ name }) => name === 'wp:extent')
      const width = size ? Math.round(Number(attributeIn(xml, size, 'cx')) / 635) : 0
      return width > 0 ? { width: Math.max(600, width - 288) } : {}
    }
  }
  return {}
}

/** The marks of one paragraph, each with what stands in its place. */
function changesIn(xml: string, paragraph: Paragraph, dialect: Dialect, problems: Problems): Change[] {
  const changes: Change[] = []
  const touched = new Set<Leaf>()
  const head = headOf(xml, paragraph.element, dialect.paragraphHead)
  for (const mark of paragraph.marks) {
    const where = shortly(paragraph.text, mark.from)
    const { leaf } = spotOf(paragraph, mark)
    const at: InRun = { runHead: headOf(xml, leaf.run, dialect.runHead), paragraphHead: head, ...roomAround(xml, paragraph.element) }
    if (mark.kind === 'free') {
      if (besideParts(paragraph).trim() !== sayFree(paragraph.text, mark)) {
        problems.add(where, `${sayMark(mark)} has to stand alone in its line: what somebody writes freely can have several paragraphs.`)
        continue
      }
      return [{ from: paragraph.element.from, to: paragraph.element.to, put: [{ is: 'free', way: mark.way, where, at }] }]
    }
    if (leaf.run === null) {
      problems.add(where, `${sayMark(mark)} stands in a field that the program fills itself, such as the number of the page. Write it beside the field.`)
      continue
    }
    let put: Array<Piece<InRun>> = mark.kind === 'value' || mark.kind === 'count' ? [{ is: mark.kind, way: mark.way, where, at }] : []
    for (const one of paragraph.leaves) {
      const [from, to] = [Math.max(mark.from, one.at), Math.min(mark.to, one.at + one.text.length)]
      if (from >= to) continue
      changes.push({ from: rawAt(one, from), to: one.places ? one.places[to - one.at]! : rawAt(one, to), put })
      touched.add(one)
      // in the first run stands the value, and in the others nothing
      put = []
    }
  }
  // Without this, Word leaves out a space at the end of what stands before a value
  if (dialect.text === 'w:t') for (const { element } of touched) changes.push({ from: element.from, to: element.inside, put: [openText(dialect)] })
  return changes
}

/** The numbers of the drawings and what a program notes for itself at a paragraph. In a part that is there twice, both would be there twice. */
const OWN = /(<(?:wp:docPr|p:cNvPr)\b[^>]*?\sid=")\d+(")|\s(?:w14:paraId|w14:textId)="[^"]*"|<w:bookmark(?:Start|End)\b[^>]*\/>|(<a16:rowId\b[^>]*?\sval=")\d+(")/g

function inParts(xml: string): Array<Piece<InRun>> {
  const pieces: Array<Piece<InRun>> = []
  let at = 0
  for (const { 0: all, 1: drawing, 2: end, 3: row, 4: rowEnd, index } of xml.matchAll(OWN)) {
    pieces.push(xml.slice(at, index))
    if (drawing !== undefined) pieces.push(drawing, { is: 'own_number' }, end!)
    else if (row !== undefined) pieces.push(row, { is: 'own_number' }, rowEnd!)
    at = index + all.length
  }
  pieces.push(xml.slice(at))
  return pieces.filter((piece) => piece !== '')
}

/** The whole text with its changes. Those that lie in something that goes are not needed. */
function restOf(xml: string, changes: Change[], problems: Problems): Array<Piece<InRun>> {
  const outside = (change: Change) => ('part' in change ? change.begins : Number.MAX_SAFE_INTEGER)
  const sorted = changes.sort((a, b) => a.from - b.from || b.to - a.to || outside(a) - outside(b))
  let next = 0
  const say = ({ part: { way, isWithout } }: PartChange) => sayMark({ kind: isWithout ? 'without' : 'begin', way })
  const read = (from: number, to: number, around: PartChange | null): Array<Piece<InRun>> => {
    const pieces: Array<Piece<InRun>> = []
    const keep = (end: number) => {
      if (end <= at) return
      const text = xml.slice(at, end)
      pieces.push(...(around ? inParts(text) : [text]))
    }
    let at = from
    while (next < sorted.length && sorted[next]!.from < to) {
      const change = sorted[next]!
      if (change.to > to) {
        if ('part' in change) problems.add(change.part.where, `${say(change)} begins in a line in which another part ends. Give each of them a line of its own.`)
        next++
        continue
      }
      next++
      if (change.from < at) continue
      keep(change.from)
      if ('put' in change) pieces.push(...change.put)
      else {
        const { part, before, first, last, behind } = change
        if (around && change.begins >= around.ends) problems.add(part.where, `${say(change)} stands in the same row as ${say(around)}, and a row can be there again for only one of them. Give each of them a table of its own.`)
        pieces.push(before, { ...part, body: [first, ...read(change.from, change.to, change), last].filter((piece) => piece !== '') }, behind)
      }
      at = change.to
      // what lies inside of a paragraph that goes
      while (next < sorted.length && sorted[next]!.from < at) next++
    }
    keep(to)
    return pieces.filter((piece) => piece !== '')
  }
  return read(0, xml.length, null)
}

/** What a condition or an empty list left out can leave a table without rows, or a cell without a paragraph. The programs call such a file broken. */
export function mend(xml: string, { paragraph, table, row, rooms, frame }: Dialect): string {
  const root = mapXml(xml)
  if (!root) return xml
  const isGone = new Set<MappedElement>()
  const changes: Array<{ from: number; to: number; put: string }> = []
  // from the inside to the outside: a cell can lose its only table
  for (const one of elementsNamed(root, table).reverse()) {
    if (one.children.some(({ name }) => name === row || !/(?:Pr|Grid)$/.test(name))) continue
    const all = (frame && above(one, ({ name }) => name === frame)) || one
    isGone.add(all)
    changes.push({ from: all.from, to: all.to, put: '' })
  }
  for (const name of rooms) {
    for (const element of name === root.name ? [root] : elementsNamed(root, name)) {
      const last = element.children.findLast((one) => !isGone.has(one))
      if (last?.name !== paragraph) changes.push({ from: element.outside, to: element.outside, put: `<${paragraph}/>` })
    }
  }
  let [text, at] = ['', 0]
  for (const { from, to, put } of changes.sort((a, b) => a.from - b.from)) {
    text += xml.slice(at, from) + put
    at = to
  }
  return text + xml.slice(at)
}
