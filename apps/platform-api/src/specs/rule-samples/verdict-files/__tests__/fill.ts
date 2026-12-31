/** EAS-6: what an expert does with the table that they get, for tests: open it, write into it, save it. */
import { readTableSheets, type RawSheet } from '@nexgile/file-readers/table-file'
import { VERDICT_FILE_WORDS, type VerdictColumn } from '@nexgile/spec-model/verdict-words'
import { writeExcel } from '../../../old-system-files/excel.ts'

export interface Opened {
  how: string[][]
  head: string[]
  rows: string[][]
}
const LIMITS = { partBytes: 60 * 1024 * 1024, csvRows: 5_100, cells: 200_000 }
const cellsOf = (sheet: RawSheet) => sheet.rows.map((r) => r.cells.map(String))

/** The two sheets of a file that went out. */
export function open(bytes: Uint8Array): Opened {
  const [how, table] = readTableSheets(bytes, LIMITS, { lines: true })
  const [head, ...rows] = cellsOf(table!)
  return { how: cellsOf(how!), head: head!, rows: rows.map((r) => head!.map((_, i) => r[i] ?? '')) }
}

export type Said = Partial<Record<'verdict' | 'right' | 'sure' | 'remark' | 'name', string>>
export const columnOf = (o: Opened, column: VerdictColumn): number => o.head.findIndex((h) => Object.values(VERDICT_FILE_WORDS).some((w) => w.columns[column] === h))
export const cellOf = (o: Opened, row: readonly string[], column: VerdictColumn): string => row[columnOf(o, column)] ?? ''

/** Writes into the free columns of each row what `say` answers for it. */
export function fillIn(o: Opened, say: (row: { number: number; words: string; ref: string; key: string }, i: number) => Said | null, yourName = ''): Opened {
  const rows = o.rows.map((row, i) => {
    const said = say({ number: Number(cellOf(o, row, 'number')), words: cellOf(o, row, 'words'), ref: cellOf(o, row, 'rule'), key: cellOf(o, row, 'key') }, i)
    const next = [...row]
    for (const [column, text] of Object.entries(said ?? {})) next[columnOf(o, column as VerdictColumn)] = text
    return next
  })
  const how = o.how.map((r) => (r[0] === VERDICT_FILE_WORDS.en.yourName ? [r[0], yourName] : r))
  return { ...o, how, rows }
}

export const saveExcel = (o: Opened): Uint8Array<ArrayBuffer> =>
  writeExcel({
    title: 'saved',
    at: new Date('2026-12-30T10:00:00Z'),
    goesOn: '',
    sheets: [
      { name: 'What to do', columns: [{ title: null, width: 10 }, { title: null, width: 80 }], rows: o.how },
      { name: 'Verdicts', columns: o.head.map((title) => ({ title, width: 20 })), rows: o.rows },
    ],
  })

const quoted = (text: string) => (/[";\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)
export const saveCsv = (o: Pick<Opened, 'head' | 'rows'>): Uint8Array<ArrayBuffer> => new TextEncoder().encode([o.head, ...o.rows].map((r) => r.map(quoted).join(';')).join('\r\n'))
