/**
 * Puts the systems of Lumina Lamps into databases of this machine. Each call makes a database anew. One that this file did not make itself is never replaced, and
 * one whose making was stopped in the middle says so and is made again.
 */
import pg from 'pg'
import { notThisMachine } from '../fake-business/stockly.ts'
import { createUnicodeDatabase } from '../unicode-database.ts'
import { fromSources, SOURCES, TRUTH, truthTables, truthViews } from './clean.ts'
import { crmRowRights, crmTables } from './crm.ts'
import { erpRowRights, erpTables, erpViews } from './erp.ts'
import { salesforceTables } from './salesforce.ts'
import { supportTables } from './support.ts'
import { SCHEMAS, type SystemName, SYSTEMS } from './systems.ts'
import { finishing, linking, making, placeOf, type Table, textOf } from './tables.ts'
import type { Company } from './truth.ts'
import { warehouseTables } from './warehouse.ts'

/**
 * Made up, and here on purpose: the databases listen on this machine only and hold nothing real. `reader` sees all rows, `person` the rows of whoever it asks
 * for, and `writer` may change them, which a connection has to refuse.
 */
export const LOGINS = {
  reader: { name: 'lumina_reader', password: 'Made-up-reader-1' },
  person: { name: 'lumina_person', password: 'Made-up-person-1' },
  writer: { name: 'lumina_writer', password: 'Made-up-writer-1' },
} as const
/** Stands as the comment of a database, with what is in it behind it. */
export const MARK = 'Lumina Lamps, a made-up company (infra/dev/company)'
/** Another shape of the tables or the rows needs another number here: then a database of before is made again. */
export const SHAPE = 4
export const markOf = ({ size, seed }: Pick<Company, 'size' | 'seed'>): string => `${MARK}: ${size}, number ${seed}, shape ${SHAPE}`
const UNFINISHED = `${MARK}: not finished`

export class NotOurs extends Error {}
export { SCHEMAS, type SystemName, SYSTEMS } from './systems.ts'

export const tablesOf = (system: SystemName, company: Company): Table[] => ({ crm: crmTables, erp: erpTables, support: supportTables, warehouse: warehouseTables, salesforce: salesforceTables })[system](company)

const isName = (name: string): boolean => /^[a-z_][a-z0-9_]{0,62}$/.test(name)
export function addressOf(adminUrl: string, database: string, login?: keyof typeof LOGINS): string {
  const url = new URL(adminUrl)
  url.pathname = `/${database}`
  if (login) { url.username = LOGINS[login].name; url.password = LOGINS[login].password }
  return url.href
}
export async function withClient<T>(url: string, run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url, application_name: 'lumina-lamps' })
  client.on('error', () => {})
  await client.connect()
  try { return await run(client) } finally { await client.end() }
}
export const ask = (url: string, statement: string, values?: unknown[]): Promise<Array<Record<string, unknown>>> => withClient(url, async (client) => (await client.query(statement, values)).rows as Array<Record<string, unknown>>)

/** What the comment of a database says, or null when it is not there. */
export async function markIn(adminUrl: string, database: string): Promise<string | null> {
  const [found] = await ask(adminUrl, "select coalesce(shobj_description(oid, 'pg_database'), '') as mark from pg_database where datname = $1", [database])
  return found ? String(found.mark) : null
}

/** The part of the protocol of PostgreSQL that `pg` has and its types do not name: a statement that is given its rows as text. */
interface Line { query(text: string): void; sendCopyFromChunk(chunk: Buffer): void; endCopyFrom(): void; sendCopyFail(reason: string): void; stream: { writableNeedDrain: boolean; once(event: 'drain' | 'close', run: () => void): void } }
class CopyIn {
  readonly done: Promise<void>
  #resolve!: () => void
  #reject!: (error: Error) => void
  constructor(private readonly statement: string, private readonly parts: Iterator<string>) { this.done = new Promise((resolve, reject) => { this.#resolve = resolve; this.#reject = reject }) }
  submit(line: Line): null { line.query(this.statement); return null }
  handleCopyInResponse(line: Line): void {
    const next = (): void => {
      try {
        for (;;) {
          const part = this.parts.next()
          if (part.done) return line.endCopyFrom()
          line.sendCopyFromChunk(Buffer.from(part.value))
          // a million rows are not put into the memory of this process
          if (line.stream.writableNeedDrain) return line.stream.once('drain', next)
        }
      } catch (error) { line.sendCopyFail(error instanceof Error ? error.message : 'stopped') }
    }
    next()
  }
  handleError(error: Error): void { this.#reject(error) }
  handleReadyForQuery(): void { this.#resolve() }
  handleCommandComplete(): void {}
  handleRowDescription(): void {}
  handleDataRow(): void {}
  handleEmptyQuery(): void {}
  handleCopyData(): void {}
}

/** The rows of a table, into one that is there and empty. */
export const copyInto = async (client: pg.Client, place: string, table: Table, how = ''): Promise<void> => {
  const copy = new CopyIn(`copy ${place} from stdin${how}`, textOf(table, 'postgresql'))
  client.query(copy as unknown as pg.Submittable)
  await copy.done
}
/** Makes one table and its rows in one transaction, which PostgreSQL then need not write down twice. */
const fill = (url: string, table: Table): Promise<void> => withClient(url, async (client) => {
  await client.query("begin; set local maintenance_work_mem = '256MB'; set local synchronous_commit = off")
  await client.query(making(table, 'postgresql'))
  await copyInto(client, placeOf(table, 'postgresql'), table, ' with (freeze)')
  for (const statement of finishing(table, 'postgresql')) await client.query(statement)
  await client.query('commit')
  await client.query(`analyze ${placeOf(table, 'postgresql')}`)
})

/** So many at the same time. */
async function several<T>(things: readonly T[], most: number, run: (one: T) => Promise<void>): Promise<void> {
  const left = [...things]
  await Promise.all(Array.from({ length: most }, async () => { for (let one = left.shift(); one !== undefined; one = left.shift()) await run(one) }))
}

async function makeLogins(adminUrl: string): Promise<void> {
  for (const { name, password } of Object.values(LOGINS)) {
    // two tests at the same moment: one of them makes it. The names and passwords stand above, and a name cannot be a parameter.
    await ask(adminUrl, `do $$ begin create role ${name} login password '${password}'; exception when duplicate_object or unique_violation then null; end $$`)
  }
}

export interface Installed { database: string; /** As the administrator. */ url: string; readerUrl: string; personUrl: string; writerUrl: string; ms: number }
/**
 * Makes a database with one or more of the systems in it, each in a schema of its own. `withTruth`: also the tidy company, and the same worked out of the systems,
 * for whoever checks an answer.
 */
export async function installInPostgres({ adminUrl, database, company, systems = SYSTEMS, withTruth = false }: { adminUrl: string; database: string; company: Company; systems?: readonly SystemName[]; withTruth?: boolean }): Promise<Installed> {
  const began = performance.now()
  if (notThisMachine(adminUrl) !== null) throw new NotOurs('The made-up company is put into a PostgreSQL of this machine only (postgres://<login>@127.0.0.1:<port>/<database>): an install replaces a whole database')
  if (!isName(database)) throw new NotOurs(`“${database}” is not a name for a database: a to z, 0 to 9 and _`)
  const before = await markIn(adminUrl, database)
  if (before !== null && !before.startsWith(MARK)) throw new NotOurs(`The database ${database} is there and is not the made-up company. Give another name, or delete it yourself`)
  await makeLogins(adminUrl)
  // a name cannot be a parameter of these statements; `isName` has looked at it
  // nosemgrep: sql-built-from-strings
  if (before !== null) await ask(adminUrl, `drop database ${database} with (force)`)
  await createUnicodeDatabase((statement) => ask(adminUrl, statement), database)
  // nosemgrep: sql-built-from-strings
  await ask(adminUrl, `comment on database ${database} is '${UNFINISHED}'`)
  const url = addressOf(adminUrl, database)
  const schemas = [...systems.map((system) => SCHEMAS[system]), ...(withTruth ? [TRUTH] : [])]
  const tables = systems.map((system) => tablesOf(system, company))
  const names = Object.values(LOGINS).map(({ name }) => name).join(', ')
  await withClient(url, async (client) => { for (const schema of schemas) await client.query(`create schema "${schema}"`) })
  // the large ones first
  await several([...tables.flat(), ...(withTruth ? truthTables(company) : [])].sort((a, b) => b.columns.length - a.columns.length), 4, (table) => fill(url, table))
  await withClient(url, async (client) => {
    for (const table of tables.flat()) for (const statement of linking(table, 'postgresql')) await client.query(statement)
    if (systems.includes('erp')) for (const statement of erpViews('postgresql')) await client.query(statement)
    if (withTruth) for (const statement of [...truthViews(), ...(systems.length === SYSTEMS.length ? fromSources(company) : [])]) await client.query(statement)
    await client.query('revoke create on schema public from public')
    for (const system of systems) {
      const schema = `"${SCHEMAS[system]}"`
      await client.query(`grant usage on schema ${schema} to ${names}; grant select on all tables in schema ${schema} to ${names}; grant insert, update, delete on all tables in schema ${schema} to ${LOGINS.writer.name}`)
    }
    const [everything, byPerson] = [[LOGINS.reader.name, LOGINS.writer.name], LOGINS.person.name]
    for (const statement of [...(systems.includes('crm') ? crmRowRights(everything, byPerson) : []), ...(systems.includes('erp') ? erpRowRights('postgresql', everything, byPerson) : [])]) await client.query(statement)
    // the rules about rows of the ERP look up each line in the list of orders that somebody may see. With 1,200,000 of them that list has to fit into the memory of a question: else PostgreSQL
    // goes through all of it again for each line, which takes hours
    // nosemgrep: sql-built-from-strings
    await client.query(`alter database ${database} set work_mem = '64MB'`)
    // nosemgrep: sql-built-from-strings
    await client.query(`comment on database ${database} is '${markOf(company)}'`)
  })
  return { database, url, readerUrl: addressOf(adminUrl, database, 'reader'), personUrl: addressOf(adminUrl, database, 'person'), writerUrl: addressOf(adminUrl, database, 'writer'), ms: Math.round(performance.now() - began) }
}
export async function removeFromPostgres(adminUrl: string, database: string): Promise<void> {
  const mark = await markIn(adminUrl, database)
  if (mark === null) return
  if (!isName(database) || !mark.startsWith(MARK)) throw new NotOurs(`The database ${database} is not the made-up company, so it stays`)
  // nosemgrep: sql-built-from-strings
  await ask(adminUrl, `drop database ${database} with (force)`)
}
export { SOURCES, TRUTH }
