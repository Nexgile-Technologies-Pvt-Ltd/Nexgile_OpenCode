/**
 * What an Excel workbook says beside the cells of its sheets (DRD-3, DRD-6): the sheets' names, whether they are hidden,
 * the notes and comments on them, the names a person gave to cells, and the number formats.
 */
import { cellFormats, columnIndex, type CellFormat, type StoredCell } from '@nexgile/sheet-cells'
import { type FileBytes } from './bytes.ts'
import { byId, openPackage, partText, relationshipId, relationships, type Parts, type Relationship } from './office-package.ts'
import { themeColours } from './unseen.ts'
import { attribute, child, children, descendants, parseXml, type XmlElement } from './xml.ts'
import { SheetLooks } from './xlsx-unseen.ts'

/** Cells beside and below each other, by row number and column, both ends included. */
export interface Area {
  fromRow: number
  toRow: number
  fromColumn: number
  toColumn: number
}
/** A note or a comment on a cell, without the names of the people who wrote it. */
export interface Remark {
  row: number
  column: number
  text: string
  replies: string[]
  resolved: boolean
}

/** A name that somebody gave to cells, a value or a formula. */
export interface NamedRange {
  name: string
  /** What it stands for, as a formula without the `=`. */
  formula: string
  /** The one sheet whose formulas know it; null for the whole workbook. */
  sheet: string | null
  isTable: boolean
  comment: string
}

/** Excel writes characters that XML cannot hold as `_x000D_`. */
const plain = (text: string) => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))

/** The lines of a cell as one, as a cell of a Word table has them. */
export const oneLine = (text: string) =>
  plain(text)
    .split(/[\r\n\u000b\u2028]+/)
    .map((line) => line.replace(/[\s\u0000-\u001f]+/g, ' ').trim())
    .filter((line) => line !== '')
    .join(' / ')

/** The text of a cell with its lines, for a reader that needs them (the steps of a test case); no blank line at either end. */
export const allLines = (text: string) =>
  plain(text)
    .replace(/\r\n?|[\u000b\u2028\u2029]/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[\u0000-\u0008\u000c\u000e-\u001f\u007f]/g, '').replace(/\u00a0/g, ' ').trimEnd())
    .join('\n')
    .trimEnd()
    .replace(/^\n+/, '')

/** What formulas and values of the whole workbook need. */
export interface WorkbookFacts {
  names: NamedRange[]
  /** The names of the other files that formulas point to, by their number: `[1]Rates!B2`. */
  otherFiles: string[]
  /** Sheets that hold a chart and no cells. */
  chartSheets: Array<{ name: string; path: string; hidden: boolean }>
  /** The cells of every name, also of those that Excel makes for itself, as for the newer charts (`_xlchart.v1.0`). */
  cellsOf: ReadonlyMap<string, string>
  /** Whether days are counted from 1904, as old versions for the Mac did. */
  since1904: boolean
  /** A program wrote it that calculates nothing, and stands a 0 in each cell with a formula until Excel opens the file. */
  isUncalculated: boolean
}

/** Libraries for many languages say this of a workbook, and Excel writes a number of its own when it saves it. */
const WRITTEN_BY_LIBRARY = '124519'

/** The cell without a result that nobody has calculated. */
export const withOwnResult = (cell: StoredCell, { isUncalculated }: WorkbookFacts): StoredCell =>
  isUncalculated && cell.formula && cell.type === 'n' && cell.value === '0' ? { ...cell, value: undefined } : cell

/** What a workbook's parts beside the sheets say. */
export interface WorkbookParts extends WorkbookFacts {
  /** The part that names the sheets. */
  path: string
  /** `tables`: the cells of its tables, whose style colours them. */
  sheets: Array<{ name: string; path: string; hidden: boolean; remarks: Remark[]; tables: Area[] }>
  formats: CellFormat[]
  /** Which words of a cell nobody sees. */
  looks: SheetLooks
  stringsPath: string | null
}

/** Parts that no one reads here and that can be large; sheets and strings are read in pieces. */
const NOT_UNPACKED = /(^|\/)(worksheets|pivotCache|pivotTables|externalLinks|queryTables|charts|drawings|customXml|model)\/[^/]+\.xml$|sharedStrings[^/]*\.xml$|calcChain\.xml$/i

/** Whether `openWorkbook` unpacks this part. */
export const opensWith = (path: string): boolean => !NOT_UNPACKED.test(path)

export function openWorkbook(bytes: FileBytes): WorkbookParts {
  const parts = openPackage(bytes, opensWith)
  const main = relationships(parts, '').find((r) => r.kind === 'officeDocument' && !r.external)?.target ?? 'xl/workbook.xml'
  const text = partText(parts, main)
  if (text === null) throw new Error('the file holds no workbook')
  const related = relationships(parts, main).filter((r) => !r.external)
  const named = byId(related)
  const workbook = parseXml(text).documentElement
  const tables: NamedRange[] = []
  const sheets = children(child(workbook, 'sheets')).flatMap((el) => {
    const target = named.get(relationshipId(el))
    if (target?.kind !== 'worksheet') return []
    const name = attribute(el, 'name')
    const own = tablesOf(parts, target.target, name)
    tables.push(...own.map(({ table }) => table))
    return [{ name, path: target.target, hidden: isHidden(el), remarks: remarksOf(parts, target.target), tables: own.map(({ area }) => area) }]
  })
  const [styles, theme] = ['styles', 'theme'].map((kind) => {
    const part = related.find((r) => r.kind === kind)
    return part ? partText(parts, part.target) : null
  })
  const calculation = child(workbook, 'calcPr')
  return {
    path: main,
    sheets,
    chartSheets: children(child(workbook, 'sheets')).flatMap((el) => {
      const target = named.get(relationshipId(el))
      return target?.kind === 'chartsheet' ? [{ name: attribute(el, 'name'), path: target.target, hidden: isHidden(el) }] : []
    }),
    cellsOf: new Map(children(child(workbook, 'definedNames')).map((el) => [attribute(el, 'name'), (el.textContent ?? '').trim()])),
    names: [...namesOf(workbook), ...tables],
    otherFiles: otherFilesOf(parts, workbook, named),
    since1904: isOn(attribute(child(workbook, 'workbookPr'), 'date1904')),
    isUncalculated: attribute(calculation, 'calcId') === WRITTEN_BY_LIBRARY && isOn(attribute(calculation, 'fullCalcOnLoad')),
    formats: cellFormats(styles ?? ''),
    looks: new SheetLooks(styles ?? null, themeColours(theme ? parseXml(theme).documentElement : null)),
    stringsPath: related.find((r) => r.kind === 'sharedStrings')?.target ?? null,
  }
}

const isHidden = (sheet: XmlElement): boolean => /hidden$/i.test(attribute(sheet, 'state'))
export const isOn = (value: string) => value === '1' || value === 'true'

/** The names a person gave; Excel keeps some of its own among them, and hides those that programs made. */
function namesOf(workbook: XmlElement): NamedRange[] {
  const sheets = children(child(workbook, 'sheets')).map((el) => attribute(el, 'name'))
  return children(child(workbook, 'definedNames')).flatMap((el): NamedRange[] => {
    const [name, formula] = [attribute(el, 'name'), (el.textContent ?? '').trim()]
    if (name.startsWith('_xlnm.') || isOn(attribute(el, 'hidden')) || formula === '' || formula.includes('#REF!')) return []
    const local = attribute(el, 'localSheetId')
    return [{ name, formula, sheet: local === '' ? null : (sheets[Number(local)] ?? null), isTable: false, comment: oneLine(attribute(el, 'comment')) }]
  })
}

/** A sheet's name as a formula writes it. */
const quoted = (sheet: string) => (/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(sheet) && columnIndex(sheet.replace(/\d+$/, '')) < 0 ? sheet : `'${sheet.replaceAll("'", "''")}'`)

/** The tables of a sheet: formulas name them, and their columns, `Orders[Fee]`. */
function tablesOf(parts: Parts, path: string, sheet: string): Array<{ table: NamedRange; area: Area }> {
  return relationships(parts, path)
    .filter((r) => r.kind === 'table' && !r.external)
    .flatMap((r) => {
      const text = partText(parts, r.target)
      const table = text === null ? null : parseXml(text).documentElement
      const name = attribute(table, 'displayName') || attribute(table, 'name')
      const area = areaOf(attribute(table, 'ref'))
      return name && area ? [{ table: { name, formula: `${quoted(sheet)}!${attribute(table, 'ref')}`, sheet: null, isTable: true, comment: '' }, area }] : []
    })
}

/** The files of other workbooks, without the folders that they were in on somebody's computer. */
const otherFilesOf = (parts: Parts, workbook: XmlElement, named: ReadonlyMap<string, Relationship>): string[] =>
  children(child(workbook, 'externalReferences')).map((el) => {
    const link = named.get(relationshipId(el))
    const address = link && relationships(parts, link.target).find((r) => r.external)?.target
    const file = address?.split(/[\\/]|%5C/i).at(-1) ?? ''
    try {
      return decodeURIComponent(file)
    } catch {
      return file
    }
  })

/** The threaded comments of a sheet, and its notes; Excel keeps a copy of each thread among the notes, which is left out. */
function remarksOf(parts: Parts, sheet: string): Remark[] {
  const related = relationships(parts, sheet).filter((r) => !r.external)
  const roots = (kind: string) => related.filter((r) => r.kind === kind).flatMap((r) => partText(parts, r.target) ?? []).map((text) => parseXml(text).documentElement)
  const remarks: Remark[] = []
  const threads = new Map<string, Remark>()
  for (const el of roots('threadedComment').flatMap(children)) {
    const text = oneLine(withoutMentions(el)) || '(no text)'
    const parent = threads.get(attribute(el, 'parentId'))
    const at = placeOf(attribute(el, 'ref'))
    if (parent) parent.replies.push(text)
    else if (at) {
      const remark = { ...at, text, replies: [], resolved: isOn(attribute(el, 'done')) }
      remarks.push(remark)
      threads.set(attribute(el, 'id'), remark)
    }
  }
  const isThread = new Set(remarks.map(({ row, column }) => `${row} ${column}`))
  for (const root of roots('comments')) {
    const authors = children(child(root, 'authors')).map((el) => el.textContent ?? '')
    for (const el of children(child(root, 'commentList'))) {
      const at = placeOf(attribute(el, 'ref'))
      if (!at || isThread.has(`${at.row} ${at.column}`)) continue
      // Excel begins a note with its author's name
      const author = authors[Number(attribute(el, 'authorId'))]?.trim() ?? ''
      const whole = descendants(child(el, 'text') ?? el, (e) => e.localName !== 'rPh').filter((e) => e.localName === 't').map((e) => e.textContent ?? '').join('')
      const text = author !== '' && whole.trimStart().startsWith(`${author}:`) ? whole.trimStart().slice(author.length + 1) : whole
      remarks.push({ ...at, text: oneLine(text) || '(no text)', replies: [], resolved: false })
    }
  }
  return remarks
}

/** A comment's text, in which a person who is named (`@Ada Example`) is "@someone". */
function withoutMentions(comment: XmlElement): string {
  let text = child(comment, 'text')?.textContent ?? ''
  const mentions = children(child(comment, 'mentions')).map((el) => [Number(attribute(el, 'startIndex')), Number(attribute(el, 'length'))] as const)
  for (const [start, length] of mentions.sort((a, b) => b[0] - a[0])) text = `${text.slice(0, start)}@someone${text.slice(start + length)}`
  return text
}

function placeOf(ref: string): { row: number; column: number } | null {
  const m = /^([A-Z]{1,3})(\d+)$/i.exec(ref)
  return m && { row: Number(m[2]), column: columnIndex(m[1]!) }
}

/** The cells that a rule is for: `B2:D4 F7`. */
export const areasOf = (cells: string): Area[] => cells.split(/\s+/).flatMap((part) => areaOf(part.includes(':') ? part : `${part}:${part}`) ?? [])

/** `B2:D4` as rows and columns; null for anything else. */
export function areaOf(ref: string): Area | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)$/i.exec(ref)
  if (!m) return null
  return { fromColumn: columnIndex(m[1]!), fromRow: Number(m[2]), toColumn: columnIndex(m[3]!), toRow: Number(m[4]) }
}
