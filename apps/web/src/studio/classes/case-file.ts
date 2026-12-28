/**
 * The cases in a table that somebody has: a CSV file, or the first sheet of an Excel workbook. It is read in the browser. One column can say which
 * class is right, and the others are what the step looks at: one column is a text, several are data with the headings as the names of its fields.
 */
import type { ScoredClass } from '@nexgile/agent-spec/schema'
import { STUDIO_CLASS_LIMITS as L, type StudioClassCasesNew } from '@nexgile/platform-client'
import { eachRowOfText, eachRowOfWorkbook, TooManyTexts, type SheetCell } from '@nexgile/file-readers/table-rows'
import { lowerCase } from '../../format'
import { MOST_TABLE_BYTES } from './steps'

/** Of a longer table nobody needs the rest: a step has at most 500 cases. */
const MOST_ROWS = 10_000
const MOST_COLUMNS = 200

export interface CaseTable {
  columns: string[]
  /** As many cells in each as there are columns. */
  rows: string[][]
}
export type WhyNoTable = 'too_large' | 'password' | 'damaged' | 'empty'

const textOf = (cell: SheetCell): string => {
  switch (cell.kind) {
    case 'text': return cell.text
    case 'number': return [cell.day, cell.time].filter(Boolean).join(' ') || cell.shown
    case 'boolean': return String(cell.is)
    default: return ''
  }
}

export function tableIn(name: string, bytes: Uint8Array): CaseTable | WhyNoTable {
  if (bytes.length > MOST_TABLE_BYTES) return 'too_large'
  // with a password, a workbook stands in a file of another kind
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return 'password'
  const rows: Array<Map<number, SheetCell>> = []
  const take = ({ cells }: { cells: Map<number, SheetCell> }) => {
    if (rows.length <= MOST_ROWS && [...cells.values()].some((cell) => textOf(cell).trim() !== '')) rows.push(cells)
  }
  try {
    if (/\.xls[xm]$/i.test(name)) eachRowOfWorkbook(bytes, 1, take)
    else eachRowOfText(bytes, take)
  } catch (error) {
    return error instanceof TooManyTexts ? 'too_large' : 'damaged'
  }
  const [head, ...body] = rows
  if (!head || body.length === 0) return 'empty'
  const width = Math.min(MOST_COLUMNS, Math.max(...rows.map((cells) => Math.max(...cells.keys()) + 1)))
  const names = new Map<string, number>()
  const columns = Array.from({ length: width }, (_, at) => {
    const name = (head.has(at) ? textOf(head.get(at)!) : '').trim() || String(at + 1)
    const nth = (names.get(name) ?? 0) + 1
    names.set(name, nth)
    return nth === 1 ? name : `${name} ${nth}`
  })
  return { columns, rows: body.map((cells) => columns.map((_, at) => (cells.has(at) ? textOf(cells.get(at)!) : ''))) }
}

const folded = (text: string): string => lowerCase(text.trim())
/** The class that a cell names: by its title or by its name in the files. */
export function classIn(classes: readonly Pick<ScoredClass, 'id' | 'title'>[], cell: string): string | null {
  const said = folded(cell)
  return said === '' ? null : (classes.find(({ id, title }) => folded(title) === said || id === said)?.id ?? null)
}

/** The column that most likely says which class is right: more than half of its cells that hold something name one. */
export function classColumnOf({ columns, rows }: CaseTable, classes: readonly Pick<ScoredClass, 'id' | 'title'>[]): number | null {
  const shares = columns.map((_, at) => {
    const said = rows.map((row) => row[at]!).filter((cell) => cell.trim() !== '')
    return said.length === 0 ? 0 : said.filter((cell) => classIn(classes, cell) !== null).length / said.length
  })
  const best = Math.max(...shares)
  return best > 0.5 ? shares.indexOf(best) : null
}

export interface CasesFound {
  cases: StudioClassCasesNew['cases']
  /** Rows whose class the step does not have. They are taken without a mark. */
  unknown: number
  /** Names of such classes, each once. */
  unknownNames: string[]
  /** Rows without anything to look at, or with more than a case can have. */
  leftOut: number
  /** Rows for which there is no room any more. */
  tooMany: number
}

/** `looks`: the columns that the step looks at. `room`: how many cases it can still get. */
export function casesOf({ columns, rows }: CaseTable, classes: readonly Pick<ScoredClass, 'id' | 'title'>[], { classColumn, looks, room }: { classColumn: number | null; looks: readonly number[]; room: number }): CasesFound {
  const found: CasesFound = { cases: [], unknown: 0, unknownNames: [], leftOut: 0, tooMany: 0 }
  const strange = new Set<string>()
  for (const row of rows) {
    if (looks.every((at) => row[at]!.trim() === '')) {
      found.leftOut++
      continue
    }
    const of = looks.length === 1 ? row[looks[0]!]! : Object.fromEntries(looks.map((at) => [columns[at]!, row[at]!]))
    if ((typeof of === 'string' ? of : JSON.stringify(of)).length > L.caseChars) {
      found.leftOut++
      continue
    }
    if (found.cases.length >= room) {
      found.tooMany++
      continue
    }
    const said = classColumn === null ? '' : row[classColumn]!.trim()
    const right = classIn(classes, said)
    if (said !== '' && right === null) {
      found.unknown++
      strange.add(said)
    }
    found.cases.push({ of, class: right })
  }
  found.unknownNames = [...strange]
  return found
}
