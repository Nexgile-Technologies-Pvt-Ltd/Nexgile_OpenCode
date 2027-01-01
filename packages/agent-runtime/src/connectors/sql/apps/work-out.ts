/**
 * The engine of the systems that are no database (`engine.ts`): the closed process of `data-across`, which holds the rows of one question and ends with its answer. It is loaded when somebody
 * asks such a system, so a service that asks none never has it.
 */
import type { ClosedFailure, ColumnType } from '@nexgile/data-across/join'
import { SqlFailure } from '../failure.ts'
import type { ColumnKind } from '../values.ts'
import type { WorkOut } from './engine.ts'

/** As DuckDB names its types in an answer. */
const KINDS: ReadonlyArray<readonly [form: RegExp, kind: ColumnKind]> = [
  [/^U?(?:BIG|HUGE|SMALL|TINY)?INT(?:EGER)?$|^BIGNUM$/, 'integer'], [/^DECIMAL/, 'decimal'], [/^(?:DOUBLE|FLOAT)$/, 'float'], [/^BOOLEAN$/, 'boolean'], [/^DATE$/, 'date'],
  [/^TIMESTAMP WITH TIME ZONE$/, 'moment'], [/^TIMESTAMP/, 'local_moment'], [/^TIME$/, 'clock'],
]
const kindOf = (type: string): ColumnKind => KINDS.find(([form]) => form.test(type))?.[1] ?? 'text'

export const workOut: WorkOut = async ({ sql, tables, limit, zone }, signal) => {
  const { askClosed } = await import('@nexgile/data-across/join')
  const answer = await askClosed({
    // one piece each: the rows are here already
    tables: tables.map(({ name, columns, rows }) => ({ name, columns: columns.map((column) => ({ name: column.name, type: column.type.toLowerCase() as ColumnType })), rows: [rows] })),
    statements: [{ sql, limit }], zone,
  }, { signal })
  if (!answer.ok) throw failureOf(answer)
  const [{ columns, rows, more }] = answer.answers as [(typeof answer.answers)[number]]
  return { columns: columns.map(({ name, type }) => ({ name, kind: kindOf(type) })), rows, more }
}

const refused = (code: string, message: string): SqlFailure => new SqlFailure('refused', code, message)
function failureOf(failure: ClosedFailure): SqlFailure {
  switch (failure.why) {
    case 'bad_statement': return refused('bad_query', failure.said)
    case 'broken_table': return refused('bad_answer', `A value of "${failure.column}" is not what the description of the system says that it is.`)
    case 'numbers': return refused('bad_query', 'A number of this question has more digits than the 38 that are kept exactly, or a text in it is no number.')
    case 'too_many_rows': case 'too_much': case 'too_much_answer': return refused('too_large', 'The rows of this question are too large to be worked out. Ask for fewer records or fewer fields, or for a sum in place of each record.')
    case 'too_long': return new SqlFailure('not_known', 'timeout', 'Working out the answer took longer than one question may. Ask for fewer records, or for a simpler question.')
    case 'no_room': case 'stopped': case 'broken': return new SqlFailure('not_known', 'no_engine', 'The answer could not be worked out on this machine now. Ask again in a moment.', true)
  }
}
