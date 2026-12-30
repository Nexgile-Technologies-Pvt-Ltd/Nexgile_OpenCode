/** Asks a real database about the texts on which the check `format: sql` is built (`@nexgile/agent-spec/sql`): it has to say what we say. */
import { expect, test } from 'bun:test'
import type { SqlDatabase } from '@nexgile/agent-spec/sql'
import { RARER_SQL, RIGHT_SQL, SQL_OF_DIALECTS, WRONG_SQL } from '@nexgile/agent-spec/testing'

/** Only reads the text, and runs nothing. Null when it is right SQL, also when a table in it does not exist. */
export type AskDatabase = (sql: string) => Promise<string | null>

/** Oracle reads a statement that makes or changes a table only when it runs, and tells of a missing table before a mistake in a query. */
const TABLES = ['kept (a int, b int, c varchar2(9), constraint k check (a > 0))', 'other (a int)', 't (a int, b int, c int)', 'u (a int, b int, c int)', 'x (y int primary key)']
const MADE = ['view v', 'materialized view v', 'table fresh purge', 'table d purge', 'table kept purge']

/**
 * `newer`: what only a later version than the one of the test takes; a function where the test finds out its version. `later`: what came after the version that the check knows, so the check calls it
 * wrong and names a form that every version takes. `run`: for Oracle, what runs a statement.
 */
export function rightSqlTests(database: SqlDatabase, ask: () => AskDatabase, { newer, later, run }: { newer?: RegExp | (() => RegExp | undefined); later?: RegExp; run?: (sql: string) => Promise<string | null> } = {}): void {
  const isNewer = (sql: string): boolean => (typeof newer === 'function' ? newer() : newer)?.test(sql) ?? false

  test('finds the same texts of SQL right and wrong as our check', async () => {
    const wrong: string[] = []
    const say = async (sql: string) => (sql.trim() === '' ? 'nothing' : await ask()(sql))
    for (const sql of [...RIGHT_SQL[database], ...RARER_SQL[database]]) {
      if (isNewer(sql)) continue
      const problem = await say(sql)
      if (problem !== null) wrong.push(`refuses ${sql}: ${problem}`)
    }
    for (const sql of WRONG_SQL[database]) if ((await say(sql)) === null) wrong.push(`takes ${sql}`)
    expect(wrong).toEqual([])
  }, 60_000)

  test('reads of the words of all databases the same ones as our check', async () => {
    const wrong: string[] = []
    for (const [databases, statements] of Object.entries(SQL_OF_DIALECTS)) {
      for (const sql of statements) {
        if (isNewer(sql)) continue
        for (const table of run ? TABLES : []) await run!(`create table ${table}`)
        const isMaking = /^(?:create|alter|drop|truncate)\b/.test(sql)
        const problem = await (isMaking && run ? run : ask())(sql)
        for (const made of isMaking && run ? MADE : []) await run!(`drop ${made}`)
        if (problem === null && later?.test(sql)) continue
        if ((problem === null) !== databases.split(' ').includes(database)) wrong.push(problem === null ? `takes ${sql}` : `refuses ${sql}: ${problem}`)
      }
    }
    for (const table of run ? TABLES : []) await run!(`drop table ${table.split(' ')[0]} purge`)
    expect(wrong).toEqual([])
  }, 120_000)
}

/** Codes of MySQL and MariaDB for a text that they cannot read. 1582 is a wrong number of values, 4161 a kind of data that MariaDB does not have. */
const MYSQL_CANNOT_READ = new Set([1064, 1065, 1149, 1221, 1222, 1235, 1248, 1582, 4161])
export const mysqlProblem = (error: unknown): string | null => {
  const { errno, message } = error as { errno?: number; message: string }
  if (errno === undefined) throw error
  return MYSQL_CANNOT_READ.has(errno) ? message : null
}

/** Codes of Oracle for a text that was read, and names something that is not there or not possible. */
const ORACLE_READ = new Set([
  1, 904, 910, 918, 932, 937, 942, 955, 957, 959, 960, 979, 980, 1008, 1031, 1036, 1403, 1418, 1430, 1439, 1442, 1451, 1722, 1748, 1779, 1788, 1789, 1790, 1918, 2019, 2261, 2264, 2267, 2270, 2273, 2289, 2430,
  2441, 2443, 3411, 4043, 4044, 4080, 6553, 6575, 6576, 12991, 14451, 14452, 14501, 28817, 30076, 30081, 30084, 30926, 32594, 38104, 39165, 40601, 41900, 54037, 54039,
])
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
