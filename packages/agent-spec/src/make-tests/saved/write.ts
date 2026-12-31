/** Writes the cases of a test set into a file (EVA-6): a table for people and their spreadsheets, or one JSON object in each line for programs. */
import type { AgentPackage } from '../../schema/package.ts'
import { writeCsvLine } from '../../expr/csv-text.ts'
import type { Json } from '../../schema/values.ts'
import { placesDecided, markOf, placesOf, type SavedCase } from './case.ts'
import { cellOf } from './cells.ts'
import { cellsOfData, DATA_COLUMN } from './packed.ts'

/** Columns that people read. What more a set has stands in the data of each case. */
const MOST_COLUMNS = 120

export const inJsonLines = (cases: Iterable<SavedCase>): string => [...cases].map((one) => `${JSON.stringify(one)}\n`).join('')

/** The visible cells of a case, by their columns. */
export function cellsOf(one: SavedCase): Map<string, string> {
  const cells = new Map<string, string>([['id', one.id]])
  const put = (part: string, places: ReadonlyArray<readonly [string, Json]>) => {
    for (const [place, value] of places) cells.set(`${part}.${place}`, cellOf(value))
  }
  put('input', placesOf(one.input))
  put('was', placesDecided(one, one.said[0]!.decision))
  cells.set('is_it_right', markOf(one))
  if (one.right) put('right', placesDecided(one, one.right))
  for (const [name, value] of [['note', one.note], ['decided_by', one.decided_by], ['decided_at', one.decided_at], ['day', one.day], ['locked', one.locked ? 'yes' : 'no']] as const) cells.set(name, cellOf(value))
  return cells
}

/** Those that stay in this order, around the ones that follow from the cases. */
const PARTS = ['id', 'input.', 'was.', 'is_it_right', 'right.', 'note', 'decided_by', 'decided_at', 'day', 'locked'] as const
const rankOf = (column: string): number => PARTS.findIndex((part) => (part.endsWith('.') ? column.startsWith(part) : column === part))

/** What a person can fill in although no case has it yet: whatever came out can be right in another way. */
const alwaysThere = ({ tests }: SavedCase, used: Iterable<string>, decided: readonly string[]): string[] =>
  [...[...used].flatMap((column) => (column.startsWith('was.') ? [column.slice('was.'.length)] : [])), ...(tests.kind === 'runs' ? ['result', ...decided, 'text'] : decided)].map((place) => `right.${place}`)

export type WrittenSet = { ok: true; text: string } | { ok: false; /** The cases that are too large for a table. */ tooLarge: number }

/** `decided`: the places of what can be decided, so that each has a column. The rows stand in the order of `cases`. */
export async function asTable(cases: readonly SavedCase[], separator: ',' | ';', decided: readonly string[] = []): Promise<WrittenSet> {
  const rows: Array<{ cells: Map<string, string>; data: string[] }> = []
  const used = new Map<string, number>()
  let [tooLarge, most] = [0, 1]
  for (const one of cases) {
    const data = await cellsOfData(one)
    if (!data) {
      tooLarge++
      continue
    }
    const cells = cellsOf(one)
    for (const column of cells.keys()) used.set(column, (used.get(column) ?? 0) + 1)
    most = Math.max(most, data.length)
    rows.push({ cells, data })
  }
  if (tooLarge > 0) return { ok: false, tooLarge }
  if (cases[0]) for (const column of alwaysThere(cases[0], used.keys(), decided)) if (!used.has(column)) used.set(column, 0)
  // what was done stands in the same order as what is right, and the words of a person behind both
  const places = [...new Set([...used.keys()].filter((column) => /^(?:was|right)\./.test(column)).map((column) => column.slice(column.indexOf('.') + 1)))].toSorted((a, b) => Number(a === 'text') - Number(b === 'text'))
  const placeAt = (column: string) => (/^(?:was|right)\./.test(column) ? places.indexOf(column.slice(column.indexOf('.') + 1)) : 0)
  const kept = new Set([...used].toSorted(([, a], [, b]) => b - a).filter(([column]) => /^(?:input|was|right)\./.test(column)).slice(0, MOST_COLUMNS).map(([column]) => column))
  const columns = [...used.keys()].filter((column) => !/^(?:input|was|right)\./.test(column) || kept.has(column)).map((column, at) => ({ column, at })).toSorted((a, b) => rankOf(a.column) - rankOf(b.column) || placeAt(a.column) - placeAt(b.column) || a.at - b.at).map(({ column }) => column)
  const head = [...(rows.length > 0 ? columns : ['id']), ...Array.from({ length: most }, (_, at) => `${DATA_COLUMN}${at + 1}`)]
  const lines = [writeCsvLine(head, separator)]
  for (const { cells, data } of rows) lines.push(writeCsvLine([...columns.map((column) => cells.get(column) ?? ''), ...Array.from({ length: most }, (_, at) => data[at] ?? '')], separator))
  // without this mark a spreadsheet reads another character set
  return { ok: true, text: `\ufeff${lines.join('')}` }
}

/** Whether a file was saved from a test set, whatever program has saved it again. `bytes`: at least its first lines. */
export function isSavedSet(bytes: Uint8Array): boolean {
  const start = bytes.subarray(0, 256 * 1024).filter((byte) => byte !== 0)
  return /"nexgile_case"\s*:|nexgile_data_1\b/.test(new TextDecoder('latin1').decode(start))
}
export type PackageOfSet = Pick<AgentPackage, 'workflows' | 'actions' | 'rules' | 'agents'>
