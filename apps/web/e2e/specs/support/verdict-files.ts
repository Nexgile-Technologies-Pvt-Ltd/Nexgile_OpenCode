/**
 * EAS-6: what an expert without an account does with the table that they get, for the browser tests: opens the Excel file that was saved,
 * writes into its free cells, and gives the same file back. Everything else in it stays as the platform wrote it.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const TABLE = 'xl/worksheets/sheet2.xml'
const HOW = 'xl/worksheets/sheet1.xml'

const plain = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
const marked = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const written = (at: string, style: string, text: string) => `<c r="${at}"${style} t="inlineStr"><is><t xml:space="preserve">${marked(text)}</t></is></c>`

/** The cells of one sheet, by row and by the letter of their column. */
function cellsOf(xml: string): Map<number, Map<string, string>> {
  const rows = new Map<number, Map<string, string>>()
  for (const [, letter, row, inside] of xml.matchAll(/<c r="([A-Z]+)(\d+)"[^>]*?(?:\/>|>(.*?)<\/c>)/gs)) {
    const cells = rows.get(Number(row)) ?? new Map<string, string>()
    rows.set(Number(row), cells.set(letter!, plain((inside ?? '').replace(/<[^>]+>/g, ''))))
  }
  return rows
}

export type Written = Partial<Record<'verdict' | 'right' | 'sure' | 'remark' | 'name', string>>
const COLUMNS: Record<keyof Written, string> = { verdict: 'Verdict', right: 'What is right instead', sure: 'How sure', remark: 'Remark', name: 'Filled in by' }

export interface TableRow {
  /** Its row in the sheet, as a person sees it. */
  row: number
  number: number
  ref: string
  words: string
}

/** A table that was sent out, in English. */
export function openTable(bytes: Uint8Array) {
  const parts = unzipSync(bytes)
  const [first, ...rest] = cellsOf(strFromU8(parts[TABLE]!))
  const letters = new Map([...first![1]].map(([letter, title]) => [title, letter]))
  const at = (cells: Map<string, string>, title: string) => cells.get(letters.get(title) ?? '') ?? ''
  const rows: TableRow[] = rest.map(([row, cells]) => ({ row, number: Number(at(cells, 'No.')), ref: at(cells, 'Rule'), words: at(cells, 'In our words') }))
  /** The same file with what `say` answers for each row in its free cells, and the name of the person on the first sheet. */
  const fill = (say: (row: TableRow, i: number) => Written | null, yourName = ''): Uint8Array => {
    let table = strFromU8(parts[TABLE]!)
    rows.forEach((row, i) => {
      for (const [column, text] of Object.entries(say(row, i) ?? {})) {
        const cell = `${letters.get(COLUMNS[column as keyof Written])}${row.row}`
        const next = table.replace(new RegExp(`<c r="${cell}"( s="\\d+")/>`), (_, style: string) => written(cell, style, text))
        if (next === table) throw new Error(`No free cell ${cell}`)
        table = next
      }
    })
    let how = strFromU8(parts[HOW]!)
    if (yourName !== '') {
      const row = [...cellsOf(how)].find(([, cells]) => [...cells.values()].includes('Your name'))![0]
      how = how.replace(new RegExp(`<c r="B${row}"( s="\\d+")/>`), (_, style: string) => written(`B${row}`, style, yourName))
    }
    return zipSync({ ...parts, [TABLE]: strToU8(table), [HOW]: strToU8(how) })
  }
  return { columns: [...letters.keys()], how: [...cellsOf(strFromU8(parts[HOW]!)).values()].map((cells) => [...cells.values()].join(' ')), rows, fill }
}

const quoted = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)
/** The same table as a person types it again, saved as `.csv`. */
export const asCsv = (rows: ReadonlyArray<readonly string[]>): Uint8Array => strToU8(['In our words,Verdict,What is right instead,Remark,Filled in by', ...rows.map((r) => r.map(quoted).join(','))].join('\r\n'))
