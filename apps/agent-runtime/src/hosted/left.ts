/**
 * Whether the work of a hosted Runtime went over to its next machine, or to its next version (RDY-7). What is open when a program ends is written on the volume, and the next one looks for each of it once its tables are its own.
 * Nothing here moves work: the database has it. This says that it was so.
 */
import { SQL } from 'bun'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

interface Left {
  version: string
  runs: string[]
  /** How many of the runs are answers in a conversation, which counts already. */
  answers?: number
  conversations: string[]
}
export interface TakenOver {
  /** The version that ended. */
  from: string
  runs: number
  conversations: number
  /** Of both, those that are not there any more. */
  lost: number
}

/** Beyond so many, those are looked for that began last. */
const MOST = 50_000
const fileOf = (folder: string): string => join(folder, 'left.json')
const asked = async <T>(url: string, ask: (sql: SQL) => Promise<T>): Promise<T> => {
  const sql = new SQL(url, { max: 1, connectionTimeout: 10 })
  try {
    return await ask(sql)
  } finally {
    await sql.close().catch(() => {})
  }
}

/** The program has ended, and its database is still there. */
export async function noteLeft(folder: string, adminUrl: string, version: string): Promise<void> {
  const left = await asked(adminUrl, async (sql): Promise<Left> => {
    const runs = await sql<Array<{ id: string; isAnswer: boolean }>>`
      select id, exists (select 1 from conversation_turns t where t.area_id = r.area_id and t.run_id = r.id) as "isAnswer" from runs r where ended_at is null order by created_at desc limit ${MOST}`
    const conversations = await sql<Array<{ id: string }>>`select id from conversations where state = 'open' order by created_at desc limit ${MOST}`
    return { version, runs: runs.map(({ id }) => id), answers: runs.filter(({ isAnswer }) => isAnswer).length, conversations: conversations.map(({ id }) => id) }
  })
  await writeFile(`${fileOf(folder)}.half`, JSON.stringify(left), { mode: 0o600 })
  await rename(`${fileOf(folder)}.half`, fileOf(folder))
}

/** Null: nobody wrote down what there was, because the program of before was cut off. It is read once. */
export async function lookForLeft(folder: string, adminUrl: string): Promise<TakenOver | null> {
  const left = JSON.parse(await readFile(fileOf(folder), 'utf8').catch(() => 'null')) as Left | null
  if (!left) return null
  const there = async (sql: SQL, table: 'runs' | 'conversations', ids: readonly string[]): Promise<number> =>
    (await sql<[{ n: number }]>`select count(*)::int as n from ${sql(table)} where id = any(${sql.array([...ids], 'text')})`)[0].n
  const lost = await asked(adminUrl, async (sql) => left.runs.length - (await there(sql, 'runs', left.runs)) + left.conversations.length - (await there(sql, 'conversations', left.conversations)))
  await rm(fileOf(folder), { force: true })
  return { from: left.version, runs: left.runs.length - (left.answers ?? 0), conversations: left.conversations.length, lost }
}
