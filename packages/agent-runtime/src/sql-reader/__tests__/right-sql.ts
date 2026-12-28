/** Asks a real database about the texts on which the check `format: sql` is built (`@nexgile/agent-spec/sql`): it has to say what we say. */
import { expect, test } from 'bun:test'
import type { SqlDatabase } from '@nexgile/agent-spec/sql'
import { RARER_SQL, RIGHT_SQL, WRONG_SQL } from '@nexgile/agent-spec/testing'

/** Only reads the text, and runs nothing. Null when it is right SQL, also when a table in it does not exist. */
export type AskDatabase = (sql: string) => Promise<string | null>

/** `newer`: what only a later version than the one of the test takes. */
export function rightSqlTests(database: SqlDatabase, ask: () => AskDatabase, newer?: RegExp): void {
  test('finds the same texts of SQL right and wrong as our check', async () => {
    const wrong: string[] = []
    const say = async (sql: string) => (sql.trim() === '' ? 'nothing' : await ask()(sql))
    for (const sql of [...RIGHT_SQL[database], ...RARER_SQL[database]]) {
      if (newer?.test(sql)) continue
      const problem = await say(sql)
      if (problem !== null) wrong.push(`refuses ${sql}: ${problem}`)
    }
    for (const sql of WRONG_SQL[database]) if ((await say(sql)) === null) wrong.push(`takes ${sql}`)
    expect(wrong).toEqual([])
  }, 60_000)
}

/** Codes of MySQL and MariaDB for a text that they cannot read. */
const MYSQL_CANNOT_READ = new Set([1064, 1065, 1149, 1221, 1222, 1235, 1248])
export const mysqlProblem = (error: unknown): string | null => {
  const { errno, message } = error as { errno?: number; message: string }
  if (errno === undefined) throw error
  return MYSQL_CANNOT_READ.has(errno) ? message : null
}

/** Codes of Oracle for a text that was read, and names something that is not there or not possible. */
const ORACLE_READ = new Set([904, 918, 932, 937, 942, 955, 957, 960, 979, 980, 1008, 1031, 1036, 1403, 1418, 1722, 1748, 1779, 1788, 1789, 1790, 2019, 2289, 4043, 4044, 4080, 6553, 6575, 6576, 14451, 28817, 30926, 38104, 39165, 40601, 41900])
export const oracleProblem = (error: unknown): string | null => {
  const { errorNum, message } = error as { errorNum?: number; message: string }
  if (!errorNum) throw error
  return ORACLE_READ.has(errorNum) ? null : message.split('\n')[0]!
}

/** `set parseonly on` also tells of variables that nobody declared and of columns that are not there. */
export const sqlServerProblem = (error: unknown): string | null => {
  const { errors, message } = error as { errors?: { message: string }[]; message: string }
  const told = (errors ?? [{ message }]).map((one) => one.message).filter((one) => !/^Must declare the (?:scalar|table) variable|does not exist\. Make sure/.test(one))
  return told.length === 0 ? null : told.join('; ')
}
