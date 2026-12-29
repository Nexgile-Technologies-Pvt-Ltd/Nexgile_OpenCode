/**
 * Values that stand in a table of a web page, a list of terms or a message of a hospital (HL7 version 2): what each cell is, stands at the
 * head of its column, in the cell before it, or nowhere but in the standard.
 */

export interface NamedCell {
  start: number
  end: number
  /** What says what it is: the head of its column, and the cell before it. */
  heads: readonly string[]
}

const LONGEST_HEAD = 80
const COLUMNS_MAX = 200

export const IN_HOSPITAL = /(?:^|[\r\n])(?:PID|NK1|GT1|IN1)\|/

/** All of them, one after the other. */
export function namedCellsIn(text: string): NamedCell[] {
  const cells: NamedCell[] = []
  if (/<(?:td|dd)[\s>]/i.test(text)) cellsOfPage(text, cells)
  if (IN_HOSPITAL.test(text)) cellsOfHospital(text, cells)
  return cells
}

/** The cell in which this place lies. */
export function cellAt(cells: readonly NamedCell[], place: number): NamedCell | null {
  let [low, high] = [0, cells.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (cells[middle]!.start <= place) low = middle + 1
    else high = middle
  }
  const cell = cells[low - 1]
  return cell && place < cell.end ? cell : null
}

// ── web pages ───────────────────────────────────────────────────────────────

const TAG = /<(\/?)(table|tr|th|td|dl|dt|dd)(?:\s[^<>]{0,1000})?>/gi

function cellsOfPage(text: string, out: NamedCell[]): void {
  /** The heads of the tables that are open: a table can lie in a cell of another one. */
  const tables: Array<{ heads: string[] | null; row: Array<{ start: number; end: number }> }> = []
  let open: { start: number; tag: string } | null = null
  let term = ''
  const endCell = (at: number) => {
    if (!open) return
    const cell = trimmed(text, open.start, at)
    if (open.tag === 'dt') term = headOf(text, cell)
    else if (open.tag === 'dd') {
      if (term !== '' && cell.end > cell.start) out.push({ ...cell, heads: [term] })
    } else tables.at(-1)?.row.push(cell)
    open = null
  }
  const endRow = () => {
    const table = tables.at(-1)
    if (!table || table.row.length === 0) return
    const { row } = table
    table.row = []
    if (row.length > COLUMNS_MAX) return
    const names = row.map((cell) => headOf(text, cell))
    // two cells, or two and two: the first names the second
    const inPairs = row.length === 2 || row.length === 4
    for (const [i, cell] of row.entries()) {
      const heads = [table.heads?.length === row.length ? table.heads[i]! : '', inPairs && i % 2 === 1 ? names[i - 1]! : ''].filter((head) => head !== '')
      if (heads.length > 0 && cell.end > cell.start) out.push({ ...cell, heads })
    }
    table.heads ??= names
  }
  for (const match of text.matchAll(TAG)) {
    const [isEnd, tag] = [match[1] === '/', match[2]!.toLowerCase()]
    const at = match.index
    if (tag === 'table' && !isEnd) {
      // what stands around a table in a cell names nothing
      open = null
      tables.push({ heads: null, row: [] })
      continue
    }
    endCell(at)
    if (tag === 'tr' || tag === 'table') endRow()
    if (tag === 'table') tables.pop()
    else if (!isEnd && tag !== 'tr' && tag !== 'dl') open = { start: at + match[0].length, tag }
  }
  endCell(text.length)
  endRow()
  out.sort((a, b) => a.start - b.start)
}

/** Without the spaces and the other tags around it: `<td><b> Klein </b></td>`. */
function trimmed(text: string, start: number, end: number): { start: number; end: number } {
  // a long cell is a text of its own, with its own words before each value
  if (end - start > 2_000) return { start, end: start }
  start += /^(?:\s|&nbsp;|<[^<>]*>)*/i.exec(text.slice(start, end))![0].length
  // from behind one after the other: an expression for all of them looks at a run of spaces again from each space
  for (;;) {
    const rest = text.slice(start, end).trimEnd()
    const tag = rest.endsWith('>') ? rest.lastIndexOf('<') : -1
    const last = rest.slice(-6).toLowerCase() === '&nbsp;' ? 6 : tag >= 0 && rest.lastIndexOf('>', rest.length - 2) < tag ? rest.length - tag : 0
    end = start + rest.length - last
    if (last === 0) return { start, end }
  }
}

function headOf(text: string, { start, end }: { start: number; end: number }): string {
  if (end - start > LONGEST_HEAD * 4) return ''
  const head = text.slice(start, end).replace(/<[^<>]*>|&nbsp;/gi, ' ').replace(/\s+/g, ' ').replace(/(?<![\s:*])[\s:*]+$/, '').trim()
  return head.length > LONGEST_HEAD ? '' : head
}

// ── messages of a hospital ──────────────────────────────────────────────────

/** The fields of the patient (PID), the next of kin (NK1), who pays (GT1) and who is insured (IN1) that are about a person. */
const FIELDS: Readonly<Record<string, Readonly<Record<number, string>>>> = {
  PID: { 5: 'last name', 6: 'last name', 7: 'date of birth', 9: 'last name', 11: 'street', 13: 'phone', 14: 'phone', 19: 'social security number' },
  NK1: { 2: 'last name', 4: 'street', 5: 'phone', 6: 'phone', 16: 'date of birth' },
  GT1: { 3: 'last name', 5: 'street', 6: 'phone', 7: 'phone', 8: 'date of birth', 12: 'social security number' },
  IN1: { 16: 'last name', 18: 'date of birth', 19: 'street', 36: 'insurance number' },
}
/** `Klein^Petra^Maria`: so many parts of a name are names, and of an address only the first is its street. */
const PARTS: Readonly<Record<string, number>> = { 'last name': 4, street: 1 }

function cellsOfHospital(text: string, out: NamedCell[]): void {
  for (const line of text.matchAll(/(?<=^|[\r\n])(PID|NK1|GT1|IN1)\|[^\r\n]{0,20000}/g)) {
    let at = line.index
    for (const [i, field] of line[0].split('|').entries()) {
      const head = FIELDS[line[1]!]![i]
      if (head && field !== '') {
        let start = at
        for (const one of field.split('~')) {
          let from = start
          for (const part of one.split('^').slice(0, PARTS[head] ?? 13)) {
            if (part !== '') out.push({ start: from, end: from + part.length, heads: [head] })
            from += part.length + 1
          }
          start += one.length + 1
        }
      }
      at += field.length + 1
    }
  }
  out.sort((a, b) => a.start - b.start)
}
