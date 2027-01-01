/**
 * The question that works out one number of the map in its source (DRF-4): one statement that only reads, for `ask` (data-connections/ask.ts), which takes a statement and nothing beside it. The
 * texts of a condition stand in it as the system writes a text. They are never put into it in any other way.
 */
import { QUESTION_SQL, type QuestionSql } from '@nexgile/agent-ontology/questions'
import type { RowQuestions } from '@nexgile/agent-ontology/checks'
import type { DataSystem } from '@nexgile/platform-client'
import { WRITING } from '../../data-connections/statement/systems.ts'

/** What stands at the place of a text until the whole statement is written. No name and no text of an entry has this sign. */
const MARK = '\u0001'
const AT = new RegExp(`${MARK}(\\d+)${MARK}`, 'g')

/** Of a text with other signs than those of ASCII, SQL Server keeps every sign only when it says that it is one. */
const textIn = (system: DataSystem, value: string): string => `${system === 'sqlserver' && /[^\x20-\x7e]/.test(value) ? 'N' : ''}${WRITING[system].text(value)}`

/** One row of texts, by the names of its columns, or why there is none. */
export type AskOnce = (statement: string) => Promise<{ row: Record<string, unknown> | undefined }>

/** As the checks of `@nexgile/agent-ontology/checks` ask a number. Whatever `once` throws goes on to the caller. */
export function numberThrough(system: DataSystem, once: AskOnce): Pick<RowQuestions, 'number'> {
  const sql: QuestionSql = { ...QUESTION_SQL[system], place: (at) => `${MARK}${at}${MARK}` }
  return {
    async number({ write }) {
      const { text, values, columns, read } = write(sql)
      if (values.some((value) => value.includes(MARK))) return { ok: false, why: 'failed' }
      const { row } = await once(text.replace(AT, (_, at: string) => textIn(system, values[Number(at) - 1]!)))
      // some systems write the names of a result in capitals
      const byName = new Map(Object.entries(row ?? {}).map(([name, value]) => [name.toLowerCase(), value]))
      return { ok: true, value: read(columns.map((name) => { const value = byName.get(name); return value === null || value === undefined ? null : String(value) })) }
    },
  }
}
