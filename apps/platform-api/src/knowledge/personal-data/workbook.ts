/**
 * Personal data in an Excel workbook (DSI-6.2), read from its own XML: the finder judges the columns a person sees
 * ("Column C of Customers"), not those of the converted text, and hiding changes the cells and leaves formats,
 * widths, formulas and the other columns as they are.
 *
 * - Every sheet is one table (hidden sheets too). A judged column's cells give way to a marker, a column that is left
 *   out is emptied; a cell of another column loses only the values in it.
 * - Cells that share a text (`xl/sharedStrings.xml`) stop sharing it: a hidden cell holds its marker itself, and a
 *   shared text no cell uses any more is emptied, so the value is not left in the file.
 * - A formula's stored result that holds a hidden value goes; Excel works it out again from the hidden cells.
 * - Links, comments, charts and pivot tables repeat values of cells: `hideLoose` (markup.ts) goes through them.
 * - `xl/calcChain.xml` names the cells with formulas and is wrong once one is gone; Excel builds it again.
 *
 * Sheets are read and written in pieces (zip.ts) and kept as numbers of shared texts, so a workbook of 25 MB with
 * three million cells stays far below the converter's memory limit.
 */
import { FindingList, findInText, judgeTable, PERSONAL_DATA_MARKERS, type CellTable, type JudgedTable, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { attributeOf, decodeEntities, encodeEntities, Hidden, hideLoose, readMarkup, type HideChoice } from './markup.ts'
import type { ZipParts, ZipWriter } from '@nexgile/file-readers/zip-parts'

const SHARED = 'xl/sharedStrings.xml'
const CALC_CHAIN = 'xl/calcChain.xml'
const TYPES = '[Content_Types].xml'
const WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels'
/** Excel's own limits; a cell outside them is no cell. */
const MAX_COLUMN = 16_384
const MAX_ROW = 1_048_576

interface Sheet {
  name: string
  path: string
}

/** `../worksheets/sheet1.xml` of a part in `xl/`, as a path of the zip. */
function targetPath(target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const out = ['xl']
  for (const part of target.split('/')) {
    if (part === '..') out.pop()
    else if (part !== '.' && part !== '') out.push(part)
  }
  return out.join('/')
}

/** The sheets in the workbook's order. */
export function sheetsOf(zip: ZipParts): Sheet[] {
  const paths = new Map<string, string>()
  for (const m of zip.text(WORKBOOK_RELS).matchAll(/<(?:\w+:)?Relationship\s[^>]*>/g)) {
    const id = attributeOf(m[0], 'Id')
    const target = attributeOf(m[0], 'Target')
    if (id && target) paths.set(id, targetPath(target))
  }
  const out: Sheet[] = []
  for (const m of zip.text('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)) {
    const path = paths.get(attributeOf(m[0], 'r:id') ?? '')
    if (path && zip.has(path)) out.push({ name: attributeOf(m[0], 'name') ?? '', path })
  }
  return out
}

// ── elements of a long text ─────────────────────────────────────────────────

/**
 * Cuts a text that comes in pieces into the elements `name` (`<c …>…</c>`, `<c …/>`) and what stands between them.
 * An element of more than `ELEMENT_MAX` characters is no cell and no shared text.
 */
const ELEMENT_MAX = 4_000_000

function elements(name: string, onElement: (xml: string) => void, onBetween: (xml: string) => void): { push(piece: string): void; end(): void } {
  const open = `<${name}`
  const close = `</${name}>`
  let rest = ''
  const work = (last: boolean) => {
    let at = 0
    for (;;) {
      let start = rest.indexOf(open, at)
      // `<cols>` is no `<c>`
      while (start !== -1 && start + open.length < rest.length && !/[\s/>]/.test(rest[start + open.length]!)) start = rest.indexOf(open, start + open.length)
      if (start === -1 || start + open.length >= rest.length) {
        // a tag's start may be cut at the piece's end
        const keep = last ? rest.length : start !== -1 ? start : Math.max(at, rest.length - open.length)
        if (keep > at) onBetween(rest.slice(at, keep))
        rest = rest.slice(keep)
        return
      }
      const tagEnd = rest.indexOf('>', start)
      const end = tagEnd === -1 ? -1 : rest.charCodeAt(tagEnd - 1) === 47 ? tagEnd + 1 : rest.indexOf(close, tagEnd)
      if (end === -1) {
        if (rest.length - start > ELEMENT_MAX) throw new TypeError('not a workbook')
        if (start > at) onBetween(rest.slice(at, start))
        rest = rest.slice(start)
        if (last && rest) onBetween(rest)
        return
      }
      if (start > at) onBetween(rest.slice(at, start))
      at = rest.charCodeAt(end) === 60 ? end + close.length : end
      onElement(rest.slice(start, at))
    }
  }
  return {
    push(piece) {
      rest += piece
      work(false)
    },
    end() {
      work(true)
    },
  }
}

/** The text of `<t>` elements in `xml`, without the reading aids (`<rPh>`) of East Asian texts. */
function textOf(xml: string): string {
  const plain = xml.includes('<rPh') ? xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '') : xml
  let out = ''
  for (let at = plain.indexOf('<t'); at !== -1; at = plain.indexOf('<t', at + 2)) {
    const c = plain.charCodeAt(at + 2)
    if (c !== 62 && c !== 32) continue
    const open = plain.indexOf('>', at)
    if (open === -1) break
    if (plain.charCodeAt(open - 1) === 47) continue
    const close = plain.indexOf('</t>', open)
    if (close === -1) break
    out += plain.slice(open + 1, close)
    at = close
  }
  return decodeEntities(out)
}

function sharedTexts(zip: ZipParts): string[] {
  const out: string[] = []
  if (!zip.has(SHARED)) return out
  const read = elements('si', (xml) => out.push(copied(textOf(xml))), () => undefined)
  zip.eachText(SHARED, (piece) => read.push(piece))
  read.end()
  return out
}

// ── cells ───────────────────────────────────────────────────────────────────

/** Column and row (from 0) of a cell's name such as `BC12`, or null. */
export function cellAt(name: string): { column: number; row: number } | null {
  let column = 0
  let i = 0
  for (; i < name.length; i++) {
    const c = name.charCodeAt(i)
    if (c < 65 || c > 90) break
    column = column * 26 + c - 64
  }
  const row = Number(name.slice(i))
  return column >= 1 && column <= MAX_COLUMN && Number.isInteger(row) && row >= 1 && row <= MAX_ROW ? { column: column - 1, row: row - 1 } : null
}

interface Cell {
  row: number
  column: number
  text: string
  /** Its number in the shared texts, or -1. */
  shared: number
  formula: boolean
}

/** `4.9301234567E11` as the number a person sees. */
const plainNumber = (value: string) => (/e/i.test(value) && Number.isSafeInteger(Number(value)) ? String(Number(value)) : value)

/** An attribute of a tag Excel and its kin write: no spaces around `=`, double quotes. */
function plainAttribute(tag: string, name: string): string | null {
  const at = tag.indexOf(` ${name}="`)
  if (at === -1) return null
  const from = at + name.length + 3
  const to = tag.indexOf('"', from)
  return to === -1 ? null : tag.slice(from, to)
}

/** Calls `onCell` for each cell in order (its XML too), and `onBetween` for all other XML of the sheet. */
function eachCell(zip: ZipParts, path: string, shared: readonly string[], onCell: (cell: Cell, xml: string) => void, onBetween: (xml: string) => void = () => undefined): void {
  let row = -1
  let column = -1
  const read = elements(
    'c',
    (xml) => {
      const tagEnd = xml.indexOf('>')
      const tag = xml.slice(0, tagEnd)
      const at = cellAt(plainAttribute(tag, 'r') ?? '')
      if (at) {
        row = at.row
        column = at.column
      } else column++
      const type = plainAttribute(tag, 't') ?? 'n'
      let text = ''
      let number = -1
      if (type === 'inlineStr') text = textOf(xml.slice(tagEnd + 1))
      else {
        const v = xml.indexOf('<v', tagEnd)
        const from = v === -1 ? -1 : xml.indexOf('>', v) + 1
        const to = from <= 0 ? -1 : xml.indexOf('</v>', from)
        const value = to === -1 ? '' : xml.slice(from, to)
        if (type === 's' && value !== '') {
          number = Number(value)
          text = shared[number] ?? ''
        } else if (type !== 'b' && type !== 'e') text = type === 'n' ? plainNumber(value) : decodeEntities(value)
      }
      onCell({ row, column, text, shared: number, formula: xml.includes('<f', tagEnd) }, xml)
    },
    (xml) => {
      // cells without names count from their row's start
      for (let at = xml.indexOf('<row'); at !== -1; at = xml.indexOf('<row', at + 4)) {
        const r = Number(plainAttribute(xml.slice(at, xml.indexOf('>', at) + 1), 'r') ?? row + 2)
        row = Number.isInteger(r) && r >= 1 ? r - 1 : row + 1
        column = -1
      }
      onBetween(xml)
    },
  )
  zip.eachText(path, (piece) => read.push(piece))
  read.end()
}

/** Numbers one after another, in a memory that grows. */
class Numbers {
  private values = new Int32Array(1024)
  length = 0

  push(value: number): void {
    if (this.length === this.values.length) {
      const next = new Int32Array(this.values.length * 2)
      next.set(this.values)
      this.values = next
    }
    this.values[this.length++] = value
  }

  at(i: number): number {
    return this.values[i]!
  }
}

/** A copy of `text`: a piece cut out of a long string keeps all of that string in memory. */
const copied = (text: string) => Buffer.from(text, 'utf16le').toString('utf16le')

/**
 * A sheet's filled rows. A cell is its column and the number of its text: a shared text from 0 up; below 0, by turns,
 * a text of its own and a number (a sheet has millions of them, which would be as many strings).
 */
class SheetTable implements CellTable {
  columns = 0
  /** The sheet's row (from 0) of each row here, and where its cells start. */
  private readonly sheetRows = new Numbers()
  private readonly starts = new Numbers()
  private readonly cellColumns = new Numbers()
  private readonly texts = new Numbers()
  private readonly own: string[] = []
  private readonly numbers: number[] = []

  constructor(
    readonly sheet: string,
    private readonly shared: readonly string[],
  ) {}

  get rows(): number {
    return this.sheetRows.length
  }

  add(cell: Cell): void {
    if (cell.text === '') return
    if (this.rows === 0 || this.sheetRows.at(this.rows - 1) !== cell.row) {
      this.sheetRows.push(cell.row)
      this.starts.push(this.texts.length)
    }
    this.cellColumns.push(cell.column)
    if (cell.shared >= 0) this.texts.push(cell.shared)
    else {
      const number = Number(cell.text)
      if (String(number) === cell.text) this.texts.push(-2 * this.numbers.push(number))
      else this.texts.push(1 - 2 * this.own.push(copied(cell.text)))
    }
    if (cell.column >= this.columns) this.columns = cell.column + 1
  }

  rowOfSheet(row: number): number {
    return row < this.rows ? this.sheetRows.at(row) : MAX_ROW
  }

  /** Every cell in order, with the sheet's row. */
  each(on: (row: number, column: number, text: string) => void): void {
    for (let row = 0; row < this.rows; row++) {
      const end = row + 1 < this.rows ? this.starts.at(row + 1) : this.texts.length
      for (let i = this.starts.at(row); i < end; i++) on(this.sheetRows.at(row), this.cellColumns.at(i), this.textAt(i))
    }
  }

  private textAt(i: number): string {
    const text = this.texts.at(i)
    if (text >= 0) return this.shared[text] ?? ''
    return text % 2 === 0 ? String(this.numbers[-text / 2 - 1]) : this.own[(1 - text) / 2 - 1]!
  }

  cell(row: number, column: number): string {
    if (row >= this.rows) return ''
    const end = row + 1 < this.rows ? this.starts.at(row + 1) : this.texts.length
    for (let i = this.starts.at(row); i < end; i++) {
      if (this.cellColumns.at(i) === column) return this.textAt(i)
    }
    return ''
  }
}

interface JudgedSheet extends Sheet {
  table: SheetTable
  judged: JudgedTable
  /** What the finder says of a cell: the kind of its column, or the values in its text. */
  look(row: number, column: number, text: string): { column: PersonalDataKind } | { hits: ReturnType<typeof findInText> }
  /** The first row of data, as the sheet counts. */
  firstRow: number
}

function judgeSheet(zip: ZipParts, sheet: Sheet, shared: readonly string[], hitsOf: (text: string) => ReturnType<typeof findInText>): JudgedSheet {
  const table = new SheetTable(sheet.name, shared)
  eachCell(zip, sheet.path, shared, (cell) => table.add(cell))
  const judged = judgeTable(table)
  const kinds = new Map(judged.columns.map((c) => [c.column, c.kind]))
  const codes = new Set(judged.codes)
  const firstRow = table.rowOfSheet(judged.firstRow)
  return {
    ...sheet,
    table,
    judged,
    firstRow,
    look(row, column, text) {
      const kind = row >= firstRow ? kinds.get(column) : undefined
      if (kind) return { column: kind }
      const hits = hitsOf(text)
      // a card number that fills a cell of order numbers is there by chance
      return { hits: codes.has(column) ? hits.filter((h) => h.kind !== 'card' || h.end - h.start < text.trim().length) : hits }
    },
  }
}

/** Hits of the finder in the cells' texts, each text looked at once. */
function hitsInTexts() {
  const known = new Map<string, ReturnType<typeof findInText>>()
  return (text: string) => {
    if (text.length < 5) return []
    let hits = known.get(text)
    if (!hits) {
      hits = findInText(text)
      // a long list of different numbers would fill the memory for nothing
      if (known.size < 20_000) known.set(text, hits)
    }
    return hits
  }
}

const BESIDE_CELLS = /^xl\/(?:comments|threadedComments|drawings\/)[^_]*\.xml$/

/** The findings of a workbook, by sheet and column. */
export function scanWorkbook(zip: ZipParts, findings: FindingList): void {
  const shared = sharedTexts(zip)
  const hitsOf = hitsInTexts()
  sheetsOf(zip).forEach((of, number) => {
    const sheet = judgeSheet(zip, of, shared, hitsOf)
    for (const c of sheet.judged.columns) findings.addColumn(number, sheet.name, c)
    // the other columns: values in notes and the like
    const inNotes = new Map<number, { filled: number; kinds: Map<PersonalDataKind, number> }>()
    sheet.table.each((row, column, text) => {
      const seen = sheet.look(row, column, text)
      if ('column' in seen) return
      let notes = inNotes.get(column)
      if (!notes) inNotes.set(column, (notes = { filled: 0, kinds: new Map() }))
      notes.filled++
      for (const hit of seen.hits) notes.kinds.set(hit.kind, (notes.kinds.get(hit.kind) ?? 0) + 1)
    })
    for (const [column, notes] of [...inNotes].sort((a, b) => a[0] - b[0])) {
      for (const [kind, count] of notes.kinds) findings.addColumn(number, sheet.name, { column, kind, heading: null, matching: count, filled: Math.max(notes.filled, count) })
    }
  })
  // comments and text boxes stand beside the cells
  for (const path of zip.names.sort()) {
    if (!BESIDE_CELLS.test(path)) continue
    const xml = zip.text(path)
    readMarkup(
      xml,
      {
        tag: () => undefined,
        text(start, end) {
          if (end - start >= 5) for (const hit of hitsOf(decodeEntities(xml.slice(start, end)))) findings.addValue(hit.kind, () => null)
        },
      },
      { ignoreCase: false, raw: new Set() },
    )
  }
}

const ROW_TAGS = /^(?:<\/?row(?: [\w:]+="[\w.: -]*")*\/?>)+$/
const PIVOT_PART = /^xl\/pivotCache\//

/** Writes the workbook's XML parts with the chosen values hidden; answers the parts it wrote or left out. */
export function hideInWorkbook(zip: ZipParts, out: ZipWriter, choice: HideChoice, hidden: Hidden): Set<string> {
  const done = new Set<string>()
  const shared = sharedTexts(zip)
  const hitsOf = hitsInTexts()
  const used = new Uint8Array(shared.length)
  const sheets = sheetsOf(zip).map((sheet) => judgeSheet(zip, sheet, shared, hitsOf))
  /** What a cell shows afterwards, or null when it stays; `count` is told each value that goes. */
  const next = (row: number, column: number, text: string, sheet: JudgedSheet, number: number, count?: (kind: PersonalDataKind, value: string) => void): string | null => {
    const seen = sheet.look(row, column, text)
    if (row >= sheet.firstRow && choice.leaveOut.has(`${number}:${column}`)) {
      count?.('column' in seen ? seen.column : (seen.hits[0]?.kind ?? 'person_name'), text)
      return ''
    }
    if ('column' in seen) {
      if (!choice.kinds.has(seen.column)) return null
      count?.(seen.column, text)
      return PERSONAL_DATA_MARKERS[seen.column]
    }
    let at = 0
    let out = ''
    for (const h of seen.hits) {
      if (!choice.kinds.has(h.kind)) continue
      out += text.slice(at, h.start) + PERSONAL_DATA_MARKERS[h.kind]
      count?.(h.kind, text.slice(h.start, h.end))
      at = h.end
    }
    return at === 0 ? null : out + text.slice(at)
  }
  // every hidden value is known before the first formula's result is looked at
  sheets.forEach((sheet, number) => sheet.table.each((row, column, text) => next(row, column, text, sheet, number, (kind, value) => hidden.add(kind, value))))
  sheets.forEach((sheet, number) => {
    out.addText(sheet.path, (push) =>
      eachCell(
        zip,
        sheet.path,
        shared,
        (c, xml) => {
          const text = c.text === '' ? null : next(c.row, c.column, c.text, sheet, number)
          if (text === null) {
            if (c.shared >= 0 && c.shared < used.length) used[c.shared] = 1
            push(c.formula && hidden.mentionedIn(c.text) ? xml.replace(/<v(?: [^>]*)?>[\s\S]*?<\/v>/, '') : xml)
            return
          }
          const open = xml.slice(0, xml.indexOf('>')).replace(/ t="\w+"/, '')
          push(text === '' ? `${open}/>` : `${open} t="inlineStr"><is><t xml:space="preserve">${encodeEntities(text)}</t></is></c>`)
        },
        // links stand after the rows, whose own tags hold numbers alone
        (xml) => push(ROW_TAGS.test(xml) ? xml : hideLoose(xml, choice, hidden, { texts: false })),
      ),
    )
    done.add(sheet.path)
  })
  if (zip.has(SHARED)) {
    out.addText(SHARED, (push) => {
      let i = 0
      const read = elements('si', (xml) => push(used[i++] ? xml : '<si><t/></si>'), push)
      zip.eachText(SHARED, (piece) => read.push(piece))
      read.end()
    })
    done.add(SHARED)
  }
  const chain = zip.has(CALC_CHAIN)
  if (chain) done.add(CALC_CHAIN)
  for (const path of zip.names) {
    if (done.has(path) || !/\.(?:xml|rels|vml)$/i.test(path)) continue
    let xml = zip.text(path)
    if (chain && path === TYPES) xml = xml.replace(/<Override\s(?=[^<>]*calcChain\.xml)[^<>]*\/>/g, '')
    if (chain && path === WORKBOOK_RELS) xml = xml.replace(/<Relationship\s(?=[^<>]*calcChain\.xml)[^<>]*\/>/g, '')
    const text = path === TYPES ? xml : hideLoose(xml, choice, hidden, { unique: PIVOT_PART.test(path) })
    out.addText(path, (push) => push(text))
    done.add(path)
  }
  return done
}
