/** An Excel workbook with places. A cell that holds nothing but a place keeps the kind of its value: a number stays one that can be summed. */
import { type Level, isMissing, levelsOfPart, lookUp, countAt, NotWritten, valueAt, type Writing } from './data.ts'
import { type CellToWork, type Held, resultsOf } from './excel-results.ts'
import { type CellXml, ExcelStyles, inCell } from './excel-values.ts'
import { lettersOf, MOST_ROWS, moveFormula, moveRanges, numberOf, type RowBlock, RowCopy, RowsAreGone, shareFormula } from './excel-rows.ts'
import { type Room, writePieces } from './fill.ts'
import { blocksOf, plainLines } from './markdown.ts'
import { marksIn, sayMark, type Mark } from './marks.ts'
import type { OfficeFile } from './office-file.ts'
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
}
export interface ExcelTemplate {
  workbook: string
  sheets: Sheet[]
  isFrom1904: boolean
  hasPlaces: boolean
  /** The texts that cells name by their number. */
  texts: string[]
}

const WORKBOOK = 'spreadsheetml.sheet.main+xml'

export function readExcel(file: OfficeFile, problems: Problems): { template: ExcelTemplate; pieces: Array<Piece<unknown>> } | null {
  const [workbook] = file.partsOf(WORKBOOK)
  const xml = workbook === undefined ? '' : file.text(workbook)
  const root = xml === '' ? null : mapXml(xml)
  if (workbook === undefined || !root) return null
  const relations = new Map(file.relationsOf(workbook).map((one) => [one.id, one]))
  const texts = sharedTexts(file.text(file.relationsOf(workbook).find(({ kind }) => kind === 'sharedStrings')?.target ?? ''))
  const pieces: Array<Piece<unknown>> = []
  const sheets = (childNamed(root, 'sheets')?.children ?? []).flatMap((one) => {
    const [name, id] = [attributeIn(xml, one, 'name') ?? '', attributeIn(xml, one, 'r:id') ?? '']
    const relation = relations.get(id)
    if (relation?.kind !== 'worksheet' || !file.has(relation.target)) return []
    const sheet = readSheet(file.text(relation.target), name, relation.target, texts, problems)
    if (!sheet) {
      problems.add(name, 'This sheet cannot be read. Open the workbook in Excel, and save it again.')
      return []
    }
    pieces.push(...sheet.pieces)
    return [sheet.sheet]
  })
  const isFrom1904 = /<workbookPr\b[^>]*\sdate1904="(?:1|true)"/.test(xml)
  return { template: { workbook, sheets, isFrom1904, hasPlaces: pieces.some((piece) => typeof piece !== 'string'), texts: texts.map(textIn) }, pieces }
}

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

function readSheet(xml: string, name: string, part: string, texts: readonly Run[][], problems: Problems): { sheet: Sheet; pieces: Array<Piece<unknown>> } | null {
  const root = mapXml(xml)
  const data = childNamed(root, 'sheetData')
  if (!root || !data) return null
  const raw: Array<{ number: number; attributes: string; cells: Raw[] }> = []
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
      number: at, cells: cells.map((cell) => readCell(cell, sayCell(cell), marksOf.get(cell) ?? [], ofRows, pairs)),
      // Excel finds the height of a row itself, unless somebody has set it
      attributes: hasPlaces && !/\scustomHeight="(?:1|true)"/.test(attributes) ? attributes.replace(/\sht="[^"]*"/, '') : attributes,
    }
  })
  const sheet: Sheet = { name, part, head: xml.slice(0, data.from), tail: xml.slice(data.to), rows, gone, blocks: blocksOfRows(outer, problems) }
  for (const [text] of (sheet.head + sheet.tail).matchAll(/\{\{[^{}<>]{1,80}\}\}/g)) problems.add(name, `${text} stands in the head or the foot of the printed page, or in a rule of the sheet, where no place is filled. Write it into a cell.`)
  return { sheet, pieces: piecesOfRows(rows, sheet.blocks) }
}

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

function readCell({ column, style, attributes, inside, runs, formula }: Raw, where: string, marks: readonly Mark[], ofRows: ReadonlySet<Mark>, pairs: ReadonlyArray<PairOfMarks<Spot>>): Cell {
  if (formula) return { is: 'formula', column, style, open: formula.open, formula: formula.text }
  if (!runs || marks.length === 0) return { is: 'kept', column, style, attributes, inside }
  const own = marks.filter((mark) => !ofRows.has(mark))
  const text = textIn(runs)
  const [first, second] = own
  // {{#price}}{{price}}{{/price}} says what holds for every cell: without a value it is empty
  const only = own.length === 3 && first!.kind === 'begin' && first!.way.join('.') === second!.way.join('.') ? second! : own.length === 1 ? first! : null
  if (only && (only.kind === 'value' || only.kind === 'count') && besides(text, marks).trim() === '') return { is: only.kind, way: only.way, column, style, where }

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
function piecesOfRows(rows: readonly Row[], blocks: readonly Block[], from = 0, to = Number.POSITIVE_INFINITY): Array<Piece<unknown>> {
  const pieces: Array<Piece<unknown>> = []
  const plain = (first: number, last: number) => {
    for (const { number, cells } of rows) {
      if (number < first || number > last) continue
      for (const cell of cells) {
        if (cell.is === 'value' || cell.is === 'count') pieces.push({ is: cell.is, way: cell.way, where: cell.where, isCell: true, at: null })
        else if (cell.is === 'text') pieces.push(...cell.pieces)
      }
    }
  }
  let at = from
  for (const block of blocks) {
    plain(at, block.from - 1)
    pieces.push({ is: 'part', ...block.part, body: piecesOfRows(rows, block.blocks, block.from, block.to) })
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

export function fillExcel(file: OfficeFile, { workbook, sheets, isFrom1904, hasPlaces, texts }: ExcelTemplate, levels: readonly Level[], writing: Writing, room: Room): void {
  if (!hasPlaces) return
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
        const xml = writePieces(pieces, around, writing, { value: (text, { letters }) => put(text, letters), free: (text, { letters }) => put(plainLines(blocksOf(text)), letters), ownNumber: () => 0 }, room)
        return xml === '' ? empty : styles.words(hasLetters ? xml : `<t xml:space="preserve">${xml}</t>`, cell.style)
      }
    }
  }

  const written: Array<Array<Array<CellXml & CellToWork>>> = []
  const around: Array<[before: string, behind: string]> = []
  for (const { sheet, all, rows } of placed) {
    const move: Move = (formula, copy) => moveFormula(formula, (name) => (name === null || name.toLowerCase() === sheet.name.toLowerCase() ? copy : rowsOf(name)))
    written.push(rows.map((one) => one.row.cells.map((cell) => {
      const made = { ...write(cell, one, sheet.name, move), row: one.out, column: cell.column }
      room.take(made.inside.length + made.attributes.length + MARKS_OF_A_CELL)
      return made
    })))
    const rules = (xml: string) => moveRules(xml, all, move)
    around.push([rules(sheet.head), rules(sheet.tail)])
    moveOthers(file, sheet.part, all)
  }
  const results = hasFormulas ? resultsOf(placed.map(({ sheet }, at) => ({ name: sheet.name, cells: written[at]!.flatMap((row) => row.map((cell) => Object.assign(cell, cell.formula === undefined && { held: heldIn(cell, texts) }))) }))) : []
  for (const [at, { sheet, rows }] of placed.entries()) {
    const lines = rows.map(({ out, row }, index) => `<row r="${out}"${row.attributes}>${written[at]![index]!.map((cell) => sayCell(cell, results[at]?.get(cell))).join('')}</row>`)
    file.write(sheet.part, `${around[at]![0]}<sheetData>${lines.join('')}</sheetData>${around[at]![1]}`)
  }
  moveNames(file, workbook, (formula) => moveFormula(formula, rowsOf), hasFormulas)
  styles.save()
}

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
/** What a cell without a formula holds, for the formulas that need it. */
function heldIn({ attributes, inside }: CellXml, texts: readonly string[]): Held {
  if (inside === '') return null
  const type = /\st="([^"]*)"/.exec(attributes)?.[1] ?? 'n'
  const value = /<v\b[^>]*>([^<]*)<\/v>/.exec(inside)?.[1]
  if (type === 'inlineStr') return [...inside.matchAll(/<t\b[^>]*>([^<]*)<\/t>/g)].map(([, text]) => textOfXml(text!)).join('')
  if (value === undefined) return null
  return type === 's' ? (texts[Number(value)] ?? '') : type === 'b' ? value === '1' : type === 'n' ? Number(value) : textOfXml(value)
}

/** Says for each row of the template where it stands in the file, and with which entry of the data. */
function layOut({ name, rows, gone, blocks }: Sheet, levels: readonly Level[]): { all: RowCopy; rows: Placed[] } {
  const all = new RowCopy(null)
  const placed: Placed[] = []
  const byNumber = new Map(rows.map((row) => [row.number, row]))
  const last = rows.reduce((most, { number }) => Math.max(most, number), 0)
  let out = 1
  const write = (copy: RowCopy, from: number, to: number, some: readonly Block[], around: readonly Level[], isEmpty: boolean): void => {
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
      const one = (inside: readonly Level[], isBlank: boolean) => {
        const next = new RowCopy(copy)
        copies.push(next)
        write(next, block.from, block.to, block.blocks, inside, isBlank)
      }
      if (each.length === 0 && (isEmpty || isList)) one(around, true)
      else for (const inside of each) one(inside, false)
      at = block.to + 1
    }
    plain(to)
  }
  write(all, 1, last, blocks, levels, false)
  all.segments.push({ from: last + 1, to: MOST_ROWS, out, copies: null })
  return { all, rows: placed }
}

const firstRowIn = (ranges: string): number => Number(/\d+/.exec(ranges)?.[0] ?? 1)

/** All that stands beside the rows of a sheet and names one: merged cells, rules, filters, links. */
function moveRules(xml: string, all: RowCopy, move: Move): string {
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
  return xml
    .replace(/<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/, (_, inside: string) => {
      const merged = [...inside.matchAll(/\sref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].flatMap(([, column, from, other, to]) =>
        all.copiesOf(Number(from), Number(to)).flatMap((copy) => {
          const rows = copy.range(Number(from), Number(to))
          return rows && (column !== other || rows[0] !== rows[1]) ? [`<mergeCell ref="${column}${rows[0]}:${other}${rows[1]}"/>`] : []
        }))
      return merged.length === 0 ? '' : `<mergeCells count="${merged.length}">${merged.join('')}</mergeCells>`
    })
    .replace(/<hyperlink\b[^>]*\sref="([A-Z]+)(\d+)"[^>]*\/>/g, (link, column: string, row: string) =>
      all.copiesOf(Number(row), Number(row)).flatMap((copy) => copy.rowsOf(Number(row)) ?? []).filter((one, index, some) => some.indexOf(one) === index)
        .map((one) => link.replace(/\sref="[^"]*"/, ` ref="${column}${one}"`)).join(''))
    .replace(/<brk\b[^>]*\/>/g, (one) => one.replace(/\sid="(\d+)"/, (_, row: string) => ` id="${all.nearest(Number(row))}"`))
    .replace(/<(?:selection|pane|sheetView)\b[^>]*>/g, (one) => one.replace(/(\s(?:activeCell|topLeftCell|sqref)=")([^"]*)"/g, (_, open: string, range: string) => `${open}${cell(range)}"`))
    // a rule reads its formula from the first cell that it holds for
    .replace(/<((?:x14:)?(?:conditionalFormatting|dataValidation|sparkline))\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g, (rule) => {
      const at = /(?:\ssqref="|<xm:sqref>)([^"<]*)/.exec(rule)?.[1] ?? ''
      const row = firstRowIn(at)
      return ranges(formulas(rule, all.copiesOf(row, row)[0] ?? all)).replace(/\s(ref|sqref)="/g, ' \u0000$1="').replace('<xm:sqref>', '<\u0000xm:sqref>')
    })
    .replace(/<(?!hyperlink|mergeCell|selection|pane|sheetView)[\w:]+\b[^>]*>/g, (tag) => ranges(tag))
    .replaceAll('\u0000', '')
}

/** Tables, drawings, notes and their charts are parts of their own. Not every program writes the prefixes that Excel does. */
function moveOthers(file: OfficeFile, part: string, all: RowCopy): void {
  const row = (_: string, open: string, number: string, close: string) => `${open}${all.nearest(Number(number) + 1) - 1}${close}`
  for (const { kind, target, isOutside } of file.relationsOf(part)) {
    if (isOutside || !file.has(target)) continue
    const xml = file.text(target)
    if (kind === 'table') file.write(target, xml.replace(/(\sref=")([^"]*)"/g, (_, open: string, range: string) => `${open}${moveRanges(range, all)}"`))
    else if (kind === 'drawing') file.write(target, xml.replace(/(<(?:\w+:)?row>)(\d+)(<\/)/g, row))
    else if (kind === 'comments' || kind === 'threadedComment') file.write(target, xml.replace(/(<(?:comment|threadedComment)\b[^>]*?\sref="[A-Z]+)(\d+)"/g, (_, open: string, number: string) => `${open}${all.nearest(Number(number))}"`))
    else if (kind === 'vmlDrawing') {
      file.write(target, xml.replace(/(<\w+:Row>\s*)(\d+)(\s*<\/)/g, row).replace(/(<\w+:Anchor>)([^<]*)/g, (_, open: string, numbers: string) => {
        const each = numbers.split(',').map((one) => one.trim())
        for (const index of [2, 6]) if (each[index] !== undefined) each[index] = String(all.nearest(Number(each[index]) + 1) - 1)
        return `${open}${each.join(', ')}`
      }))
    }
  }
}

/** The names of the workbook, the charts and the pivot tables say in which sheet their cells stand. */
function moveNames(file: OfficeFile, workbook: string, move: (formula: string) => string, hasFormulas: boolean): void {
  const moved = (whole: string, open: string, formula: string, close: string) => {
    try {
      return `${open}${escapeXml(move(readText(formula, 0, formula.length).text))}${close}`
    } catch (error) {
      if (error instanceof RowsAreGone) return whole
      throw error
    }
  }
  let xml = file.text(workbook).replace(/(<definedName\b[^>]*>)([^<]*)(<\/definedName>)/g, moved)
  if (hasFormulas) {
    // the results in the file are for whoever does not calculate, so Excel works out all of them when it opens
    if (/<calcPr\b/.test(xml)) xml = xml.replace(/<calcPr\b([^>]*?)(\/?)>/, (_, attributes: string, end: string) => `<calcPr${attributes.replace(/\sfullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"${end}>`)
    else xml = xml.replace(/<(?:oleSize|customWorkbookViews|pivotCaches|smartTagPr|smartTagTypes|webPublishing|fileRecoveryPr|webPublishObjects|extLst|\/workbook)\b/, (next) => `<calcPr fullCalcOnLoad="1"/>${next}`)
  }
  file.write(workbook, xml)
  file.drop(workbook, 'calcChain')
  for (const name of file.names) {
    if (/\/charts\/[^/]*\.xml$/.test(name)) {
      const chart = file.text(name)
      const written = chart.replace(/(<(?:c:)?f>)([^<]*)(<\/)/g, moved)
      // the numbers that the chart remembers are those of the template
      if (written !== chart) file.write(name, written.replace(/<((?:c:)?(?:numCache|strCache|multiLvlStrCache))>[\s\S]*?<\/\1>/g, ''))
    } else if (/pivotCacheDefinition[^/]*\.xml$/.test(name)) {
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
