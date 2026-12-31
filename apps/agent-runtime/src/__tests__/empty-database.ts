/** A database of the tests' own server that only one test, or one bench, has (RDY-4). */
import { SQL } from 'bun'

/** A database with nothing in it, and a login that may only read. The script of a page names the same schema each time, so each test has one of its own. */
export interface EmptyDatabase {
  settings: { user: string }
  password: string
  /** Has the administrator of the server run something. */
  run(statement: string): Promise<unknown>
  close(): Promise<void>
}
export async function openEmptyDatabase(): Promise<EmptyDatabase> {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  const server = new SQL(url.href, { max: 1 })
  const own = crypto.randomUUID().slice(0, 8)
  const [user, database, password] = [`nexgile_check_reader_${own}`, `nexgile_proof_${own}`, `Px9!${crypto.randomUUID()}`]
  await server.unsafe(`create database ${database}`)
  url.pathname = `/${database}`
  const admin = new SQL(url.href, { max: 1 })
  await admin.unsafe(`create role ${user} login password '${password}'`)
  return {
    settings: { system: 'postgresql', host: url.hostname, port: Number(url.port || 5432), database, tls: 'off', user, time_zone: 'Europe/Berlin' } as { user: string }, password,
    run: (statement) => admin.unsafe(statement),
    async close() {
      await admin.end()
      await server.unsafe(`drop database ${database} with (force)`)
      await server.unsafe(`drop role ${user}`)
      await server.end()
    },
  }
}
