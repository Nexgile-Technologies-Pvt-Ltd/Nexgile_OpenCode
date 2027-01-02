/** The answer of a warehouse, held against what the warehouse says of it. A row with a cell less would put each value under the name of another column, and a number in another form would be another number. */
import type { Column } from '../driver.ts'
import { SqlFailure } from '../failure.ts'

/** Nobody knows what became of the statement, when it was one that writes. */
export const strangeAnswer = (title: string): SqlFailure => new SqlFailure('not_known', 'bad_answer', `${title} gave an answer in another form than it describes, so nothing of it is used.`)
/** More rows than it says there are: some of them would count twice. */
export const tooManyRows = (title: string, said: number): SqlFailure => new SqlFailure('not_known', 'bad_answer', `${title} says that its answer has ${said === 1 ? 'one row' : `${said} rows`}, and gave more. Some of them would count twice, so nothing of it is used.`)

const WHOLE = /^-?\d+(?:\.0*)?(?:e[+-]?\d+)?$/i
/** NaN and infinity are numbers there, and are left out with a word. */
const NUMBER = /^[+-]?(?:\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|nan|inf(?:inity)?)$/i
const FORMS: Partial<Record<Extract<Column['kind'], string>, RegExp>> = { integer: WHOLE, decimal: NUMBER, float: NUMBER, boolean: /^(?:true|false|t|f|0|1)$/i }

const isText = (cell: unknown): cell is string | null => cell === null || typeof cell === 'string'
/** Takes the rows of an answer with these columns: each has as many cells, and each cell is a text in the form of its column, or nothing. `cells`: makes that text out of what the warehouse writes. */
export function shapeOf(title: string, columns: readonly Column[], cells?: ReadonlyArray<(cell: never) => string | null>): (row: unknown) => Array<string | null> {
  const forms = columns.map(({ kind }) => (typeof kind === 'string' ? FORMS[kind] : undefined))
  return (row) => {
    if (!Array.isArray(row) || row.length !== forms.length) throw strangeAnswer(title)
    const made = cells ? row.map((cell, at) => read(title, () => cells[at]!(cell as never))) : (row as unknown[])
    if (!made.every((cell, at) => isText(cell) && (cell === null || forms[at]?.test(cell) !== false))) throw strangeAnswer(title)
    return made as Array<string | null>
  }
}
function read<T>(title: string, cell: () => T): T {
  try { return cell() } catch { throw strangeAnswer(title) }
}
