/**
 * What a file of JSON becomes, before anybody gives it to a conversation (KNW-6, docs/agents/questions.md#lists-in-a-file-of-json). It is read in the browser with
 * the code by which the Runtime reads it too, so what a person sees here is what an agent can be asked about. Loaded with the first file that somebody chooses.
 */
import { readJsonTable, tablesOfJson, withoutLists, type JsonProblem, type TableProblem } from '@nexgile/agent-spec/own-tables'

export { withoutLists }

/** So many rows are shown of each table. */
const FIRST_ROWS = 5

export interface ListOfFile {
  /** Where it lies in the file: `lines`. Null: the file is the list itself. */
  path: string | null
  /** `returns, lines` */
  name: string
  /** The list around it, by its place among these. Null: none. */
  within: number | null
  rows: number
  columns: string[]
  first: Array<Array<string | null>>
  /** Why nobody can ask it. Null: somebody can. */
  problem: TableProblem | null
}
export type ReadJson = { lists: ListOfFile[] } | { problem: JsonProblem }

/** `zone`: by which clock a day is meant that has a time and no zone. */
export function listsOf(text: string, fileName: string, zone: string): ReadJson {
  const read = tablesOfJson(text, fileName)
  if (!read.ok) return { problem: read.problem }
  const stem = fileName.replace(/\.[^.]+$/, '')
  // what stands beside the lists is one row about the file itself, and nobody asks it
  const shown = read.tables.flatMap((table, at) => (table.isSingle && read.tables.length > 1 ? [] : [{ table, at }]))
  return {
    lists: shown.map(({ table }) => {
      const found = readJsonTable(table, { zone, whenOdd: 'text' })
      const within = table.within === null ? -1 : shown.findIndex(({ at }) => at === table.within!.table)
      return {
        path: table.path, name: [stem, ...(table.path?.split('.') ?? [])].join(', '), within: within < 0 ? null : within,
        rows: found.ok ? found.table.rows.length : table.rows.length,
        columns: found.ok ? found.table.columns.map(({ heading, name }) => heading ?? name) : [],
        first: found.ok ? found.table.rows.slice(0, FIRST_ROWS) : [], problem: found.ok ? null : found.problem,
      }
    }),
  }
}

/** Those that stay when somebody ticks or unticks one: a list is never there without the ones around it, and takes those inside of it along. */
export function turned(lists: readonly Pick<ListOfFile, 'within'>[], chosen: ReadonlySet<number>, at: number): Set<number> {
  const isInside = (one: number, of: number): boolean => one === of || (lists[one]!.within !== null && isInside(lists[one]!.within!, of))
  const isOn = !chosen.has(at)
  return new Set(lists.flatMap((_, one) => ((isOn ? chosen.has(one) || isInside(at, one) : chosen.has(one) && !isInside(one, at)) ? [one] : [])))
}
