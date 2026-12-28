/** Whether a text is SQL that a database reads (docs/agents/package-format.md, "What the text holds"). Pure, and small enough for a page of a browser. */
import { SqlProblem } from './tokens.ts'
import { readSql } from './parse.ts'
import type { SqlDatabase } from './words.ts'

export { SQL_DATABASE_NAMES, SQL_DATABASES, type SqlDatabase } from './words.ts'

/** A longer one is no query that somebody reads. */
const MOST_CHARACTERS = 200_000

/** What is wrong with it, with the line and the place in it, for a person or a model that writes it again. Null: it is right. */
export function sqlProblem(sql: string, database: SqlDatabase): string | null {
  if (sql.length > MOST_CHARACTERS) return `This SQL has more than ${MOST_CHARACTERS.toLocaleString('en-US')} characters.`
  if (/^\s*```/.test(sql)) return 'Write the SQL alone, without the marks ``` around it.'
  try {
    readSql(sql, database)
    return null
  } catch (error) {
    if (!(error instanceof SqlProblem)) throw error
    const before = sql.slice(0, error.at)
    const line = before.split('\n').length
    return `Line ${line}, place ${[...before.slice(before.lastIndexOf('\n') + 1)].length + 1}: ${error.message}`
  }
}
