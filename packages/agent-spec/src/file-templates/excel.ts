/** An Excel workbook with places. A cell that holds nothing but a place keeps the kind of its value: a number stays one that can be summed. */
import { type DrawnPart, fillDrawn, ON_A_SHEET, readCharts, readDrawn } from './drawn.ts'
import { type Level, isMissing, levelsOfPart, lookUp, countAt, NotWritten, valueAt, type Writing } from './data.ts'
import { type Around, type CellToWork, type Held, resultsOf } from './excel-results.ts'
import { type CellXml, ExcelStyles, inCell } from './excel-values.ts'
import { lettersOf, MOST_ROWS, moveFormula, moveRanges, numberOf, type RowBlock, RowCopy, RowsAreGone, shareFormula } from './excel-rows.ts'
import { columnNames, forgetPivots, type Head, headsOf, pivotsOf, tableNames, tablesOf } from './excel-tables.ts'
import { type Room, writePieces } from './fill.ts'
import { readLine } from './line.ts'
import { type Links, LinkWriter, readLinks } from './links.ts'
import { blocksOf, plainLines } from './markdown.ts'
import { marksIn, sayMark, type Mark } from './marks.ts'
import { A_PLACE, type OfficeFile } from './office-file.ts'
import { type MarkAt, type PairOfMarks, pairsOf, type PartPiece, type Piece, type Problems, shortly } from './pieces.ts'
import { attributeIn, childNamed, elementsNamed, escapeXml, type MappedElement, mapXml, readText } from './xml-map.ts'

/** The letters of a run in a cell, or nothing. */
interface InText {
  letters: string
}
type Cell = { column: number; style: number } & (
  | { is: 'kept'; attributes: string; inside: string }
  | { is: 'formula'; /** `<f …>` with its attributes. */ open: string; formula: string }
  | { is: 'value' | 'count'; way: readonly string[]; where: string }
  | { is: 'text'; pieces: Array<Piece<InText>>; hasLetters: boolean; where: string }
)
interface Row {
  number: number
  attributes: string
  cells: Cell[]
}
type Block = RowBlock<Pick<PartPiece<never>, 'way' | 'isWithout' | 'where'>>
interface Sheet {
  name: string
  part: string
  /** Before the rows, and behind them. */
  head: string
  tail: string
  rows: Row[]
  /** Rows in which only marks stand. */
  gone: Set<number>
  blocks: Block[]
  links: Links
  /** The head and the foot of the printed page, by the names of their elements. */
  edges: ReadonlyMap<string, Array<Piece<null>>>
  /** The tables of Excel whose columns have a place in their names. */
  heads: readonly Head[]
}
export interface ExcelTemplate {
  workbook: string
  sheets: Sheet[]
  isFrom1904: boolean
  hasPlaces: boolean
  /** The texts that cells name by their number. */
  texts: string[]
  /** Those texts without the ones that have places: no cell names them any more. */
  shared: { part: string; xml: string } | null
  /** Text boxes, and the titles of charts. */
  drawn: DrawnPart[]
}

const WORKBOOK = 'spreadsheetml.sheet.main+xml'

export function readExcel(file: OfficeFile, problems: Problems): { template: ExcelTemplate; pieces: Array<Piece<unknown>>; /** The parts whose places are filled. */ names: string[] } | null {
  const [workbook] = file.partsOf(WORKBOOK)
  const xml = workbook === undefined ? '' : file.text(workbook)
  const root = xml === '' ? null : mapXml(xml)
  if (workbook === undefined || !root) return null
  const relations = new Map(file.relationsOf(workbook).map((one) => [one.id, one]))
  const sharedStrings = file.relationsOf(workbook).find(({ kind }) => kind === 'sharedStrings')?.target ?? ''
  const texts = sharedTexts(file.text(sharedStrings))
  const pieces: Array<Piece<unknown>> = []
  const all = childNamed(root, 'sheets')
  if (!all) problems.add('', 'This workbook cannot be read. Open it in Excel, and save it again.')
  const sheets = (all?.children ?? []).flatMap((one) => {
    const [name, id] = [attributeIn(xml, one, 'name') ?? '', attributeIn(xml, one, 'r:id') ?? '']
    const relation = relations.get(id)
    if (relation?.kind !== 'worksheet' || !file.has(relation.target)) return []
    const sheet = readSheet(file, name, relation.target, texts, problems)
    if (!sheet) {
      problems.add(name, 'This sheet cannot be read. Open the workbook in Excel, and save it again.')
      return []
    }
    pieces.push(...sheet.pieces)
    return [sheet.sheet]
  })
  const isFrom1904 = /<workbookPr\b[^>]*\sdate1904="(?:1|true)"/.test(xml)
  forgetPivots(file)
  // what a chart remembers of its cells is that of the template
  for (const name of file.names) if (A_CHART.test(name) && A_PLACE.test(file.text(name))) file.write(name, withoutMemory(file.text(name)))
  const drawn = [...sheets.flatMap(({ part }) => file.relationsOf(part).filter(({ kind, isOutside }) => kind === 'drawing' && !isOutside).map(({ target }) => textBoxes(file, target, problems))), ...readCharts(file, problems)]
  pieces.push(...drawn.flatMap((one) => one.pieces))
  return {
    template: { workbook, sheets, isFrom1904, hasPlaces: pieces.some((piece) => typeof piece !== 'string'), texts: texts.map(textIn), shared: withoutPlaces(file.text(sharedStrings), sharedStrings, texts), drawn }, pieces,
    names: [sharedStrings, ...sheets.flatMap(({ part, heads }) => [part, ...heads.map((head) => head.part)]), ...drawn.map(({ name }) => name)],
  }
}

/** A text box that shows a cell keeps its text, as a field. Excel fills it when it opens the file, and everybody else sees the value in it. */
function textBoxes(file: OfficeFile, part: string, problems: Problems): DrawnPart {
  const xml = file.text(part)
  const written = xml.replace(/<a:fld\b[^>]*\stype="TxLink"[^>]*>([\s\S]*?)<\/a:fld>/g, (field, inside: string) => (field.includes('{{') ? `<a:r>${inside.replace(/<a:pPr\b(?:[^>]*\/>|[\s\S]*?<\/a:pPr>)/, '')}</a:r>` : field))
  if (written !== xml) file.write(part, written)
  return readDrawn(file, part, ON_A_SHEET, 'a text box', problems)
}

const A_CHART = /\/charts\/[^/]*\.xml$/
/** The texts and numbers of its cells that a chart keeps, for whoever cannot open the workbook behind it. */
const withoutMemory = (chart: string): string => chart.replace(/<(c:(?:numCache|strCache|multiLvlStrCache)|cx:lvl)\b[\s\S]*?<\/\1>/g, '')

interface Run {
  letters: string
  text: string
}
function runsOf(xml: string, item: MappedElement): Run[] {
  return item.children.flatMap((one): Run[] => {
    if (one.name === 't') return [{ letters: '', text: readText(xml, one.inside, one.outside).text }]
    if (one.name !== 'r') return []
    const [letters, text] = [childNamed(one, 'rPr'), childNamed(one, 't')]
    return text ? [{ letters: letters ? xml.slice(letters.from, letters.to) : '', text: readText(xml, text.inside, text.outside).text }] : []
  })
}
function sharedTexts(xml: string): Run[][] {
  const root = xml === '' ? null : mapXml(xml)
  return root ? elementsNamed(root, 'si').map((item) => runsOf(xml, item)) : []
}
/** With the same numbers for all texts. */
function withoutPlaces(xml: string, part: string, texts: readonly Run[][]): ExcelTemplate['shared'] {
  if (!texts.some((runs) => textIn(runs).includes('{{'))) return null
  let [left, at] = ['', 0]
  for (const [index, { from, to }] of elementsNamed(mapXml(xml)!, 'si').entries()) {
    if (!textIn(texts[index]!).includes('{{')) continue
    left += `${xml.slice(at, from)}<si><t/></si>`
    at = to
  }
  return { part, xml: left + xml.slice(at) }
}
const textIn = (runs: readonly Run[]): string => runs.map(({ text }) => text).join('')

/** A cell as it was read, before it is known which marks belong to whole rows. */
interface Raw {
  row: number
  column: number
  style: number
  attributes: string
  inside: string
  runs: Run[] | null
  formula: { open: string; text: string } | null
}
interface Spot {
  cell: Raw
  order: number
}

function readSheet(file: OfficeFile, name: string, part: string, texts: readonly Run[][], problems: Problems): { sheet: Sheet; pieces: Array<Piece<unknown>> } | null {
  const xml = file.text(part)
  const root = mapXml(xml)
  const data = childNamed(root, 'sheetData')
  if (!root || !data) return null
  const raw: Array<{ number: number; attributes: string; cells: Raw[] }> = []
  const [heads, pivots] = [headsOf(file, part, problems), pivotsOf(file, part)]
  const shared = new Map<string, { formula: string; row: number; column: number }>()
  let number = 0
  for (const row of data.children) {
    number = Number(attributeIn(xml, row, 'r') ?? number + 1)
    let column = 0
    const cells = row.children.filter((one) => one.name === 'c').map((cell): Raw => {
      const at = attributeIn(xml, cell, 'r')
      column = at ? numberOf(at.replace(/\d+$/, '')) : column + 1
      const [value, item, formula] = [childNamed(cell, 'v'), childNamed(cell, 'is'), childNamed(cell, 'f')]
      const type = attributeIn(xml, cell, 't')
      if (pivots.some((pivot) => pivot(number, column))) return { row: number, column, style: Number(attributeIn(xml, cell, 's') ?? 0), runs: null, formula: null, attributes: attributesOf(xml, cell, 'r', 't'), inside: '' }
      const runs = type === 's' && value ? (texts[Number(xml.slice(value.inside, value.outside))] ?? null) : type === 'inlineStr' && item ? runsOf(xml, item) : null
      return {
        row: number, column, style: Number(attributeIn(xml, cell, 's') ?? 0), runs, formula: formula && readFormula(xml, formula, { row: number, column }, shared),
        attributes: attributesOf(xml, cell, 'r'), inside: xml.slice(cell.inside, cell.outside),
      }
    })
    raw.push({ number, attributes: attributesOf(xml, row, 'r', 'spans'), cells })
  }

  const sayCell = ({ row, column }: Raw) => `${name}!${lettersOf(column)}${row}`
  const marksOf = new Map<Raw, Mark[]>()
  const marks: Array<MarkAt<Spot>> = []
  for (const { cells } of raw) {
    for (const cell of cells) {
      const [inFormula] = A_PLACE.exec(cell.formula?.text ?? '') ?? []
      if (inFormula) problems.add(sayCell(cell), `${inFormula} stands in a formula, where no place is filled. Write it into a cell of its own, and the name of that cell into the formula.`)
      if (!cell.runs) continue
      const text = textIn(cell.runs)
      if (!text.includes('{{')) continue
      const found = marksIn(text)
      problems.wrong(sayCell(cell), found.wrong)
      marksOf.set(cell, found.marks)
      for (const mark of found.marks) marks.push({ mark, where: sayCell(cell), spot: { cell, order: marks.length } })
    }
  }
  const pairs = pairsOf(marks, problems)
  const outer = pairs.filter(({ begin, end }) => begin.spot.cell !== end.spot.cell)
  const ofRows = new Set(outer.flatMap(({ begin, end }) => [begin.mark, end.mark]))

  // rows that hold nothing but the marks around others
  const gone = new Set<number>()
  for (const { begin, end } of outer) {
    if (begin.spot.cell.row === end.spot.cell.row) continue
    for (const { spot } of [begin, end]) {
      const row = raw.find(({ number: one }) => one === spot.cell.row)!
      if (row.cells.every((cell) => cell.formula === null && (cell.runs === null ? cell.inside === '' : besides(textIn(cell.runs), (marksOf.get(cell) ?? []).filter((mark) => ofRows.has(mark))).trim() === ''))) gone.add(row.number)
    }
  }

  const rows = raw.map(({ number: at, attributes, cells }): Row => {
    const hasPlaces = cells.some((cell) => marksOf.has(cell))
    return {
      number: at, cells: cells.map((cell) => readCell(cell, sayCell(cell), marksOf.get(cell) ?? [], ofRows, pairs, heads.some(({ isHead }) => isHead(at, cell.column)))),
      // Excel finds the height of a row itself, unless somebody has set it
      attributes: hasPlaces && !/\scustomHeight="(?:1|true)"/.test(attributes) ? attributes.replace(/\sht="[^"]*"/, '') : attributes,
    }
  })
  const [links, edges] = [readLinks(file, part, problems, { canBeEmpty: true }), new Map<string, Array<Piece<null>>>()]
  // the words of a link are those of its cell, and Excel notes them once more
  const tail = xml.slice(data.to).replace(/<hyperlink\b[^>]*>/g, (link) => link.replace(/\sdisplay="[^"]*\{\{[^"]*"/, ''))
  const plain = tail.replace(EDGE, (_, open: string, element: string, inside: string, close: string) => {
    const { text } = readText(inside, 0, inside.length)
    if (text.includes('{{')) edges.set(element, readLine(text, { where: `${name}, ${SAID_EDGE[element.slice(-6)]} of the printed page`, at: null, keep: escapeXml }, problems))
    return open + close
  })
  const sheet: Sheet = { name, part, head: xml.slice(0, data.from), tail, rows, gone, blocks: blocksOfRows(outer, problems), links, edges, heads: heads.filter(({ hasPlaces }) => hasPlaces) }
  for (const [text] of (sheet.head + plain).matchAll(/\{\{[^{}<>]{1,80}\}\}/g)) problems.add(name, `${text} stands in a rule of the sheet, such as one for a format or for what may be typed, where no place is filled. Write it into a cell, and the name of that cell into the rule.`)
  const linksAt = new Map<number, Array<Piece<unknown>>>()
  for (const [, , row, id] of tail.matchAll(HYPERLINK)) linksAt.set(Number(row), [...(linksAt.get(Number(row)) ?? []), ...(links.get(id ?? '') ?? [])])
  return { sheet, pieces: [...piecesOfRows(rows, sheet.blocks, linksAt), ...[...edges.values()].flat()] }
}

/** `&C` and the like say where the words behind them stand. */
const EDGE = /(<((?:odd|even|first)(?:Header|Footer))>)([^<]*)(<\/)/g
const SAID_EDGE: Readonly<Record<string, string>> = { Header: 'the head', Footer: 'the foot' }
const HYPERLINK = /<hyperlink\b(?=[^>]*\sref="([A-Z]+)(\d+)")(?:(?=[^>]*\sr:id="([^"]*)"))?[^>]*\/>/g

function readFormula(xml: string, element: MappedElement, { row, column }: { row: number; column: number }, shared: Map<string, { formula: string; row: number; column: number }>): Raw['formula'] {
  const { text } = readText(xml, element.inside, element.outside)
  if (attributeIn(xml, element, 't') !== 'shared') return { open: `<f${attributesOf(xml, element)}>`, text }
  const id = attributeIn(xml, element, 'si') ?? ''
  const first = shared.get(id)
  if (text !== '' || !first) {
    shared.set(id, { formula: text, row, column })
    return { open: '<f>', text }
  }
  return { open: '<f>', text: shareFormula(first.formula, row - first.row, column - first.column) }
}

const attributesOf = (xml: string, element: MappedElement, ...without: string[]): string => {
  const tag = xml.slice(element.from + 1 + element.name.length, element.inside).replace(/\/?>$/, '')
  return without.reduce((left, name) => left.replace(new RegExp(String.raw`\s${name}\s*=\s*(?:"[^"]*"|'[^']*')`), ''), tag).trimEnd()
}
const besides = (text: string, marks: readonly Mark[]): string => marks.reduceRight((left, { from, to }) => left.slice(0, from) + left.slice(to), text)

function readCell({ column, style, attributes, inside, runs, formula }: Raw, where: string, marks: readonly Mark[], ofRows: ReadonlySet<Mark>, pairs: ReadonlyArray<PairOfMarks<Spot>>, isText: boolean): Cell {
  if (formula) return { is: 'formula', column, style, open: formula.open, formula: formula.text }
  if (!runs || marks.length === 0) return { is: 'kept', column, style, attributes, inside }
  const own = marks.filter((mark) => !ofRows.has(mark))
  const text = textIn(runs)
  const [first, second] = own
  // {{#price}}{{price}}{{/price}} says what holds for every cell: without a value it is empty
  const only = own.length === 3 && first!.kind === 'begin' && first!.way.join('.') === second!.way.join('.') ? second! : own.length === 1 ? first! : null
  // the name of a column of a table is a text, whatever its value is
  if (!isText && only && (only.kind === 'value' || only.kind === 'count') && besides(text, marks).trim() === '') return { is: only.kind, way: only.way, column, style, where }

  const hasLetters = runs.some(({ letters }) => letters !== '')
  const words = (from: number, to: number): string => {
    let [xml, at] = ['', 0]
    for (const run of runs) {
      const some = run.text.slice(Math.max(0, from - at), Math.max(0, to - at))
      if (some !== '') xml += inLetters(some, hasLetters ? run.letters : null)
      at += run.text.length
    }
    return xml
  }
  const lettersAt = (index: number): string => {
    let at = 0
    for (const run of runs) if ((at += run.text.length) > index) return run.letters
    return ''
  }
  const around = shortly(text)
  const read = (some: readonly Mark[], from: number, to: number): Array<Piece<InText>> => {
    const pieces: Array<Piece<InText>> = []
    let at = from
    for (let index = 0; index < some.length; index++) {
      const mark = some[index]!
      pieces.push(words(at, mark.from))
      at = mark.to
      if (ofRows.has(mark) || mark.kind === 'end') continue
      if (mark.kind !== 'begin' && mark.kind !== 'without') {
        pieces.push({ is: mark.kind, way: mark.way, where: `${where}: ${around}`, at: { letters: lettersAt(mark.from) } })
        continue
      }
      const end = pairs.find(({ begin }) => begin.mark === mark)?.end.mark
      if (!end) continue
      const last = some.indexOf(end)
      pieces.push({ is: 'part', way: mark.way, isWithout: mark.kind === 'without', where, body: read(some.slice(index + 1, last), mark.to, end.from) })
      index = last
      at = end.to
    }
    pieces.push(words(at, to))
    return pieces.filter((piece) => piece !== '')
  }
  return { is: 'text', column, style, hasLetters, where, pieces: read(marks, 0, text.length) }
}
/** `letters` is null in a cell whose text has no letters of its own: it is one text. */
const inLetters = (text: string, letters: string | null): string => (letters === null ? inCell(text) : `<r>${letters}<t xml:space="preserve">${inCell(text)}</t></r>`)

/** The parts that hold whole rows, in each other as their marks are. */
function blocksOfRows(pairs: ReadonlyArray<PairOfMarks<Spot>>, problems: Problems): Block[] {
  const top: Block[] = []
  const open: Array<{ block: Block; end: number; mark: Mark }> = []
  for (const { begin, end } of [...pairs].sort((a, b) => a.begin.spot.order - b.begin.spot.order)) {
    const { mark, where, spot } = begin
    while (open.length > 0 && open.at(-1)!.end < spot.order) {
      const { block, mark: other } = open.pop()!
      if (block.to >= spot.cell.row) problems.add(where, `${sayMark(mark)} stands in the same row as the end of ${sayMark(other)}, and a row can be repeated for only one of them. Write one below the other, or on a sheet of its own.`)
    }
    const block: Block = { from: spot.cell.row, to: end.spot.cell.row, part: { way: mark.way, isWithout: mark.kind === 'without', where }, blocks: [] };
    (open.at(-1)?.block.blocks ?? top).push(block)
    open.push({ block, end: end.spot.order, mark })
  }
  return top
}

/** The places of a sheet for the check. */
function piecesOfRows(rows: readonly Row[], blocks: readonly Block[], links: ReadonlyMap<number, Array<Piece<unknown>>>, from = 0, to = Number.POSITIVE_INFINITY): Array<Piece<unknown>> {
  const pieces: Array<Piece<unknown>> = []
  const plain = (first: number, last: number) => {
    for (const { number, cells } of rows) {
      if (number < first || number > last) continue
      for (const cell of cells) {
        if (cell.is === 'value' || cell.is === 'count') pieces.push({ is: cell.is, way: cell.way, where: cell.where, isCell: true, at: null })
        else if (cell.is === 'text') pieces.push(...cell.pieces)
      }
    }
    for (const [row, some] of links) if (row >= first && row <= last) pieces.push(...some)
  }
  let at = from
  for (const block of blocks) {
    plain(at, block.from - 1)
    pieces.push({ is: 'part', ...block.part, body: piecesOfRows(rows, block.blocks, links, block.from, block.to) })
    at = block.to + 1
  }
  plain(at, to)
  return pieces
}

// --- Filling --------------------------------------------------------------------------------------------------------------------------------

interface Placed {
  row: Row
  out: number
  copy: RowCopy
  levels: readonly Level[]
  /** The one row that an empty list leaves, so that its table and the sums below keep their place. */
  isEmpty: boolean
}

type Move = (formula: string, copy: RowCopy) => string

export function fillExcel(file: OfficeFile, { workbook, sheets, isFrom1904, hasPlaces, texts, shared, drawn }: ExcelTemplate, levels: readonly Level[], writing: Writing, room: Room): void {
  if (!hasPlaces) return
  if (shared) file.write(shared.part, shared.xml)
  fillDrawn(file, drawn, levels, writing, room)
  const styles = new ExcelStyles(file, workbook)
  const placed = sheets.map((sheet) => ({ sheet, ...layOut(sheet, levels) }))
  const byName = new Map(placed.map(({ sheet, all }) => [sheet.name.toLowerCase(), all]))
  const rowsOf = (sheet: string | null) => (sheet === null ? null : (byName.get(sheet.toLowerCase()) ?? null))
  let hasFormulas = false

  /** The cell as it stands in the file. A formula still needs its result. */
  const write = (cell: Cell, { levels: around, copy, isEmpty, row }: Placed, name: string, move: Move): CellXml & { formula?: string } => {
    const empty = { attributes: cell.style > 0 ? ` s="${cell.style}"` : '', inside: '' }
    if (isEmpty) return empty
    switch (cell.is) {
      case 'kept':
        return cell
      case 'formula':
        hasFormulas = true
        try {
          const open = cell.open.replace(/(\sref=")([^"]*)"/, (_, before: string, ref: string) => `${before}${moveRanges(ref, copy)}"`)
          const formula = move(cell.formula, copy)
          // one for several cells together, or a table of what would be, has no result that is known here
          return { ...empty, inside: `${open}${escapeXml(formula)}</f>`, formula: /\st="/.test(open) ? '' : formula }
        } catch (error) {
          if (!(error instanceof RowsAreGone)) throw error
          throw new NotWritten(`The formula in ${name}!${lettersOf(cell.column)}${row.number} names ${error.message}, and with these values that row is left out.`)
        }
      case 'count':
        return styles.value(countAt(around), { kind: 'whole' }, cell.style, isFrom1904, writing, cell.where)
      case 'value': {
        if (isMissing(lookUp(cell.way, around).value)) return empty
        const { value, type } = valueAt(cell.way, around, cell.where)
        return styles.value(value, type, cell.style, isFrom1904, writing, cell.where)
      }
      case 'text': {
        const { hasLetters, pieces } = cell
        const put = (text: string, letters: string) => inLetters(text, hasLetters ? letters : null)
        const xml = writePieces(pieces, around, writing, { value: (text, { letters }) => put(text, letters), free: (text, { letters }) => put(plainLines(blocksOf(text, { isFree: true })), letters), ownNumber: () => 0 }, room)
        return xml === '' ? empty : styles.words(hasLetters ? xml : `<t xml:space="preserve">${xml}</t>`, cell.style)
      }
    }
  }

  const written: Array<Array<Array<CellXml & CellToWork>>> = []
  const around: Array<[before: string, behind: string]> = []
  for (const { sheet, all, rows, around: inside } of placed) {
    const move: Move = (formula, copy) => moveFormula(formula, (name) => (name === null || name.toLowerCase() === sheet.name.toLowerCase() ? copy : rowsOf(name)))
    written.push(rows.map((one) => one.row.cells.map((cell) => {
      const made = { ...write(cell, one, sheet.name, move), row: one.out, column: cell.column }
      room.take(made.inside.length + made.attributes.length + MARKS_OF_A_CELL)
      return made
    })))
    const links = new LinkWriter(file, sheet.part, sheet.links, writing, room)
    const linkOf = (link: string, copy: RowCopy): string | null => {
      const [id, { levels: with_, isEmpty } = { levels, isEmpty: false }] = [/\sr:id="([^"]*)"/.exec(link)?.[1], inside.get(copy)]
      if (id === undefined || !sheet.links.has(id)) return link
      const own = isEmpty ? null : links.idOf(id, with_)
      return own === null ? null : link.replace(/\sr:id="[^"]*"/, ` r:id="${own}"`)
    }
    const rules = (xml: string) => moveRules(xml, all, move, linkOf)
    around.push([rules(sheet.head), moveTables(file, sheet.part, rules(sheet.tail), all).replace(EDGE, (whole, open: string, element: string, _, close: string) => {
      const pieces = sheet.edges.get(element)
      return pieces ? open + edgeOf(writePieces(pieces, levels, writing, { value: inEdge, free: (text) => inEdge(plainLines(blocksOf(text, { isFree: true }))), ownNumber: () => 0 }, room), sheet.name, element) + close : whole
    })])
    links.save()
    moveOthers(file, sheet.part, all, (formula) => move(formula, all))
    for (const head of sheet.heads) {
      const cells = rows.find(({ row }) => row.number === head.row)
      if (cells && file.has(head.part)) file.write(head.part, tableNames(file.text(head.part), columnNames(head, (column) => wordsIn(written.at(-1)![rows.indexOf(cells)]!.find((cell) => cell.column === column) ?? NO_CELL, texts)), sheet.name, head))
    }
  }
  moveNames(file, workbook, (formula) => moveFormula(formula, rowsOf), hasFormulas)
  const results = hasFormulas ? resultsOf(placed.map(({ sheet, rows }, at) => ({
    name: sheet.name, cells: written[at]!.flatMap((row) => row.map((cell) => Object.assign(cell, cell.formula === undefined && heldIn(cell, texts)))),
    hidden: new Set(rows.flatMap(({ out, row }) => (/\shidden="(?:1|true)"/.test(row.attributes) ? [out] : []))),
  })), { tables: placed.flatMap(({ sheet }) => tablesOf(file, sheet.part, sheet.name)), names: namesIn(file.text(workbook)), isFrom1904 }) : []
  for (const [at, { sheet, rows }] of placed.entries()) {
    const lines = rows.map(({ out, row }, index) => `<row r="${out}"${row.attributes}>${written[at]![index]!.map((cell) => sayCell(cell, results[at]?.get(cell))).join('')}</row>`)
    file.write(sheet.part, `${around[at]![0]}<sheetData>${lines.join('')}</sheetData>${around[at]![1]}`)
  }
  styles.save()
}

const NO_CELL: CellXml = { attributes: '', inside: '' }

/** A value in the head or the foot of the page. An `&` there begins a code, and a second one says that it does not. */
const inEdge = (text: string): string => `\ue000${escapeXml(text.replaceAll('\ue000', '').replaceAll('&', '&&'))}`
function edgeOf(written: string, sheet: string, element: string): string {
  // behind the size of the letters, `&12`, a number would be read as a part of it
  const xml = written.replace(/(&amp;\d+)\ue000(?=\d)/g, '$1 ').replaceAll('\ue000', '')
  const signs = readText(xml, 0, xml.length).text.length
  if (signs > MOST_SIGNS_IN_AN_EDGE) throw new NotWritten(`With these values ${SAID_EDGE[element.slice(-6)]} of the printed page of the sheet “${sheet}” would have ${signs} characters, and Excel allows ${MOST_SIGNS_IN_AN_EDGE}.`)
  return xml
}
const MOST_SIGNS_IN_AN_EDGE = 255

/** `<c r="AB12"></c>`, so that a sheet of nothing but empty cells has an end too. */
const MARKS_OF_A_CELL = 16

/** With the result of its formula, for whoever does not calculate. */
function sayCell({ row, column, attributes, inside }: CellXml & CellToWork, result: Held | undefined): string {
  const type = typeof result === 'string' ? ' t="str"' : typeof result === 'boolean' ? ' t="b"' : ''
  const all = result === undefined || result === null ? inside : `${inside}<v>${typeof result === 'string' ? inCell(result) : Number(result)}</v>`
  const open = `<c r="${lettersOf(column)}${row}"${attributes}${type}`
  return all === '' ? `${open}/>` : `${open}>${all}</c>`
}
const textOfXml = (xml: string): string => readText(xml, 0, xml.length).text.replaceAll('_x005F_', '_')
/** What a cell without a formula holds, for the formulas that need it. An error that stands there works like a formula with nothing but this error. */
function heldIn(cell: CellXml, texts: readonly string[]): Pick<CellToWork, 'held' | 'formula'> {
  const held = wordsIn(cell, texts)
  return /\st="e"/.test(cell.attributes) && typeof held === 'string' ? { formula: held } : { held }
}
function wordsIn({ attributes, inside }: CellXml, texts: readonly string[]): Held {
  if (inside === '') return null
  const type = /\st="([^"]*)"/.exec(attributes)?.[1] ?? 'n'
  const value = /<v\b[^>]*>([^<]*)<\/v>/.exec(inside)?.[1]
  if (type === 'inlineStr') return [...inside.matchAll(/<t\b[^>]*>([^<]*)<\/t>/g)].map(([, text]) => textOfXml(text!)).join('')
  if (value === undefined) return null
  return type === 's' ? (texts[Number(value)] ?? '') : type === 'b' ? value === '1' : type === 'n' ? Number(value) : textOfXml(value)
}

/** Says for each row of the template where it stands in the file, and with which entry of the data. */
function layOut({ name, rows, gone, blocks }: Sheet, levels: readonly Level[]): { all: RowCopy; rows: Placed[]; /** With which data each copy is written. */ around: Map<RowCopy, Pick<Placed, 'levels' | 'isEmpty'>> } {
  const all = new RowCopy(null)
  const inside = new Map<RowCopy, Pick<Placed, 'levels' | 'isEmpty'>>()
  const placed: Placed[] = []
  const byNumber = new Map(rows.map((row) => [row.number, row]))
  const last = rows.reduce((most, { number }) => Math.max(most, number), 0)
  let out = 1
  const write = (copy: RowCopy, from: number, to: number, some: readonly Block[], around: readonly Level[], isEmpty: boolean): void => {
    inside.set(copy, { levels: around, isEmpty })
    let at = from
    const plain = (end: number) => {
      for (; at <= end; at++) {
        if (gone.has(at)) continue
        const before = copy.segments.at(-1)
        if (before && !before.copies && before.to === at - 1) before.to = at
        else copy.segments.push({ from: at, to: at, out, copies: null })
        const row = byNumber.get(at)
        if (row) placed.push({ row, out, copy, levels: around, isEmpty })
        if (++out > MOST_ROWS) throw new NotWritten(`With these values the sheet “${name}” would have more than ${MOST_ROWS.toLocaleString('en-US')} rows, and Excel has no more.`)
      }
    }
    for (const block of some) {
      plain(block.from - 1)
      const { way, isWithout } = block.part
      const each = isEmpty ? [] : levelsOfPart(way, isWithout, around)
      const isList = !isEmpty && !isWithout && (lookUp(way, around).type.kind === 'list' || Array.isArray(lookUp(way, around).value))
      const copies: RowCopy[] = []
      copy.segments.push({ from: block.from, to: block.to, out, copies })
      const one = (with_: readonly Level[], isBlank: boolean) => {
        const next = new RowCopy(copy)
        copies.push(next)
        write(next, block.from, block.to, block.blocks, with_, isBlank)
      }
      if (each.length === 0 && (isEmpty || isList)) one(around, true)
      else for (const entry of each) one(entry, false)
      at = block.to + 1
    }
    plain(to)
  }
  write(all, 1, last, blocks, levels, false)
  all.segments.push({ from: last + 1, to: MOST_ROWS, out, copies: null })
  return { all, rows: placed, around: inside }
}

const firstRowIn = (ranges: string): number => Number(/\d+/.exec(ranges)?.[0] ?? 1)

/** All that stands beside the rows of a sheet and names one: merged cells, rules, filters, links. */
function moveRules(xml: string, all: RowCopy, move: Move, linkOf: (link: string, copy: RowCopy) => string | null): string {
  const formulas = (text: string, copy: RowCopy) => text.replace(/(<(formula[12]?|xm:f)>)([^<]*)(<\/\2>)/g, (whole, open: string, _name, formula: string, close: string) => {
    try {
      return `${open}${escapeXml(move(readText(formula, 0, formula.length).text, copy))}${close}`
    } catch (error) {
      if (error instanceof RowsAreGone) return whole
      throw error
    }
  })
  const ranges = (text: string) => text
    .replace(/(\s(?:ref|sqref)=")([^"]*)"/g, (_, open: string, range: string) => `${open}${moveRanges(range, all)}"`)
    .replace(/(<xm:sqref>)([^<]*)/g, (_, open: string, range: string) => `${open}${moveRanges(range, all)}`)
  const cell = (range: string) => range.split(' ')[0]!.replace(/:.*/, '').replace(/\d+/, (row) => String(all.nearest(Number(row))))
  const moved = xml
    .replace(/<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/, (_, inside: string) => {
      const merged = [...inside.matchAll(/\sref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].flatMap(([, column, from, other, to]) =>
        all.copiesOf(Number(from), Number(to)).flatMap((copy) => {
          const rows = copy.range(Number(from), Number(to))
          return rows && (column !== other || rows[0] !== rows[1]) ? [`<mergeCell ref="${column}${rows[0]}:${other}${rows[1]}"/>`] : []
        }))
      return merged.length === 0 ? '' : `<mergeCells count="${merged.length}">${merged.join('')}</mergeCells>`
    })
    .replace(/<hyperlink\b[^>]*\sref="([A-Z]+)(\d+)"[^>]*\/>/g, (link, column: string, row: string) =>
      all.copiesOf(Number(row), Number(row)).flatMap((copy) => {
        const own = copy.rowsOf(Number(row)) && linkOf(link, copy)
        return own ? [...new Set(copy.rowsOf(Number(row)))].map((one) => own.replace(/\sref="[^"]*"/, ` ref="${column}${one}"`)) : []
      }).join(''))
    .replace(/<hyperlinks>\s*<\/hyperlinks>/, '')
    .replace(/<brk\b[^>]*\/>/g, (one) => one.replace(/\sid="(\d+)"/, (_, row: string) => ` id="${all.nearest(Number(row))}"`))
    .replace(/<(?:selection|pane|sheetView)\b[^>]*>/g, (one) => one.replace(/(\s(?:activeCell|topLeftCell|sqref)=")([^"]*)"/g, (_, open: string, range: string) => `${open}${cell(range)}"`))
    // a rule reads its formula from the first cell that it holds for
    .replace(/<((?:x14:)?(?:conditionalFormatting|dataValidation|sparkline))\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g, (rule) => {
      const at = /(?:\ssqref="|<xm:sqref>)([^"<]*)/.exec(rule)?.[1] ?? ''
      if (at !== '' && moveRanges(at, all) === '') return ' \u0001'
      const row = firstRowIn(at)
      return ranges(formulas(rule, all.copiesOf(row, row)[0] ?? all)).replace(/\s(ref|sqref)="/g, ' \u0000$1="').replace('<xm:sqref>', '<\u0000xm:sqref>')
    })
    .replace(/<(?!hyperlink|mergeCell|selection|pane|sheetView)[\w:]+\b[^>]*>/g, (tag) => ranges(tag))
    .replaceAll('\u0000', '')
  return moved.includes('ref=""') || moved.includes(' \u0001') ? withoutEmpty(moved.replaceAll(' \u0001', '')) : moved
}

/** What held for rows that are all left out. */
const FOR_NOTHING = /<(autoFilter|dimension|protectedRange|ignoredError|sortState)\b[^>]*\s(?:sq)?ref=""[^>]*(?:\/>|>[\s\S]*?<\/\1>)/g
/** What holds such rules, from the innermost one. Excel repairs a file in which one of them has no entry. */
const HOLDERS = ['dataValidations', 'protectedRanges', 'ignoredErrors', 'x14:dataValidations', 'x14:conditionalFormattings', 'x14:sparklines', 'x14:sparklineGroup', 'x14:sparklineGroups', 'ext', 'extLst']
function withoutEmpty(xml: string): string {
  return HOLDERS.reduce((left, name) => left.replace(new RegExp(String.raw`<${name}\b([^>]*)>([\s\S]*?)</${name}>`, 'g'), (_, attributes: string, inside: string) => {
    if (!(name === 'x14:sparklineGroup' ? inside.includes('<x14:sparkline>') : inside.includes('<'))) return ''
    const entries = inside.split(new RegExp(String.raw`<${name.slice(0, -1)}\b`)).length - 1
    return `<${name}${attributes.replace(/\scount="\d+"/, ` count="${entries}"`)}>${inside}</${name}>`
  }), xml.replace(FOR_NOTHING, ''))
}

/** Tables, drawings, notes and their charts are parts of their own. Not every program writes the prefixes that Excel does. */
function moveOthers(file: OfficeFile, part: string, all: RowCopy, move: (formula: string) => string): void {
  const row = (_: string, open: string, number: string, close: string) => `${open}${all.nearest(Number(number) + 1) - 1}${close}`
  for (const { kind, target, isOutside } of file.relationsOf(part)) {
    if (isOutside || !file.has(target)) continue
    const xml = file.text(target)
    if (kind === 'drawing') {
      // a text box that shows a cell names it
      file.write(target, xml.replace(/(<(?:\w+:)?row>)(\d+)(<\/)/g, row).replace(/(\stextlink=")([^"]+)(")/g, (...[whole, open, formula, close]: string[]) => movedIn(move, whole!, open!, formula!, close!)))
    }
    if (kind === 'comments' || kind === 'threadedComment') file.write(target, xml.replace(/(<(?:comment|threadedComment)\b[^>]*?\sref="[A-Z]+)(\d+)"/g, (_, open: string, number: string) => `${open}${all.nearest(Number(number))}"`))
    else if (kind === 'vmlDrawing') {
      file.write(target, xml.replace(/(<\w+:Row>\s*)(\d+)(\s*<\/)/g, row).replace(/(<\w+:Anchor>)([^<]*)/g, (_, open: string, numbers: string) => {
        const each = numbers.split(',').map((one) => one.trim())
        for (const index of [2, 6]) if (each[index] !== undefined) each[index] = String(all.nearest(Number(each[index]) + 1) - 1)
        return `${open}${each.join(', ')}`
      }))
    }
  }
}

/** The tables of a sheet with their rows. One whose rows are all left out goes with them. The text behind the rows of the sheet. */
function moveTables(file: OfficeFile, part: string, tail: string, all: RowCopy): string {
  let written = tail
  for (const relation of file.relationsOf(part)) {
    const { kind, target, isOutside, id } = relation
    if (kind !== 'table' || isOutside || !file.has(target)) continue
    const xml = file.text(target)
    if (moveRanges(/\sref="([^"]*)"/.exec(xml)?.[1] ?? '', all) !== '') {
      file.write(target, xml.replace(/(\sref=")([^"]*)"/g, (_, open: string, range: string) => `${open}${moveRanges(range, all)}"`))
      continue
    }
    file.unrelate(part, relation)
    written = written.replace(new RegExp(`<tablePart\\b[^>]*\\sr:id="${id}"[^>]*/>`), '')
  }
  return written === tail ? tail : written.replace(/<tableParts\b[^>]*>([\s\S]*?)<\/tableParts>/, (_, inside: string) => (inside.trim() === '' ? '' : `<tableParts count="${inside.split('<tablePart').length - 1}">${inside}</tableParts>`))
}

/** A formula in a text of XML, as its rows stand now. One that names rows that are left out stays as it is. */
function movedIn(move: (formula: string) => string, whole: string, open: string, formula: string, close: string): string {
  try {
    return `${open}${escapeXml(move(readText(formula, 0, formula.length).text))}${close}`
  } catch (error) {
    if (error instanceof RowsAreGone) return whole
    throw error
  }
}

/** The names that somebody has given to cells or to a value, as the workbook has them now. One of a single sheet says which one by its place. */
function namesIn(xml: string): NonNullable<Around['names']> {
  const root = mapXml(xml)
  const sheets = (childNamed(root, 'sheets')?.children ?? []).map((one) => attributeIn(xml, one, 'name') ?? '')
  return (childNamed(root, 'definedNames')?.children ?? []).map((one) => {
    const place = attributeIn(xml, one, 'localSheetId')
    return { name: attributeIn(xml, one, 'name') ?? '', sheet: place === null ? null : (sheets[Number(place)] ?? ''), formula: readText(xml, one.inside, one.outside).text }
  })
}

/** The names of the workbook, the charts and the pivot tables say in which sheet their cells stand. */
function moveNames(file: OfficeFile, workbook: string, move: (formula: string) => string, hasFormulas: boolean): void {
  const moved = (whole: string, open: string, formula: string, close: string) => movedIn(move, whole, open, formula, close)
  let xml = file.text(workbook).replace(/(<definedName\b[^>]*>)([^<]*)(<\/definedName>)/g, moved)
  if (hasFormulas) {
    // the results in the file are for whoever does not calculate, so Excel works out all of them when it opens
    if (/<calcPr\b/.test(xml)) xml = xml.replace(/<calcPr\b([^>]*?)(\/?)>/, (_, attributes: string, end: string) => `<calcPr${attributes.replace(/\sfullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"${end}>`)
    else xml = xml.replace(/<(?:oleSize|customWorkbookViews|pivotCaches|smartTagPr|smartTagTypes|webPublishing|fileRecoveryPr|webPublishObjects|extLst|\/workbook)\b/, (next) => `<calcPr fullCalcOnLoad="1"/>${next}`)
  }
  file.write(workbook, xml)
  file.drop(workbook, 'calcChain')
  for (const name of file.names) {
    // the numbers that the chart remembers are those of the template, also where it still names the same cells
    if (A_CHART.test(name)) file.write(name, withoutMemory(file.text(name).replace(/(<(?:c:|cx:)?f(?:\s[^>]*)?>)([^<]*)(<\/)/g, moved)))
    else if (/pivotCacheDefinition[^/]*\.xml$/.test(name)) {
      const pivot = file.text(name).replace(/<worksheetSource\b[^>]*>/, (tag) => {
        const [ref, sheet] = [/\sref="([^"]*)"/.exec(tag)?.[1], /\ssheet="([^"]*)"/.exec(tag)?.[1]]
        if (ref === undefined || sheet === undefined) return tag
        const quoted = `'${readText(sheet, 0, sheet.length).text.replaceAll("'", "''")}'!`
        return tag.replace(/\sref="[^"]*"/, () => ` ref="${move(quoted + ref).slice(quoted.length)}"`)
      })
      file.write(name, pivot.replace(/<pivotCacheDefinition\b([^>]*)>/, (_, attributes: string) => `<pivotCacheDefinition${attributes.replace(/\srefreshOnLoad="[^"]*"/, '')} refreshOnLoad="1">`))
    }
  }
}
