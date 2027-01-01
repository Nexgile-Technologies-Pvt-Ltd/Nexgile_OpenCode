/**
 * The PostgreSQL behind a fake warehouse: a database of its own on a server for tests, which is dropped at the end. Each role of the warehouse
 * is a role there, so that who may read a table is decided by a database and not by a list in the fake.
 */
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { createUnicodeDatabase } from '../unicode-database.ts'
import { FUNCTIONS, NATIVE, ownOf } from './functions.ts'
import type { Vendor } from './tokens.ts'
import { quotedName, textLiteral, type Translated } from './translate.ts'

export interface Field {
  name: string
  /** The type in the words of the vendor, when the column is one of a table. */
  said: string | null
  /** The name with the capitals that it was made with, when the column is one of a table. */
  written: string | null
  /** The type of PostgreSQL. */
  type: number
  modifier: number
  /** From which table, when it is a column of one. */
  table: number
}

export interface Answer {
  fields: Field[]
  rows: Array<Array<string | null>>
  /** There are more rows than were asked for. */
  more: boolean
}

export interface RunAs {
  /** The role whose rights hold. Null: the administrator. */
  role: string | null
  /** What the functions about the session say, by the names without `wh.`. */
  context?: Readonly<Record<string, string>>
  /** The most rows that are taken out of the database. */
  rows?: number
  /** How the zone of the session is called. */
  zone?: string
  /** Where a name without a schema is looked for. */
  path?: string
}

/** One statement that the database works on. */
export interface Work {
  answer: Promise<Answer>
  /** Ends it in the database too. */
  cancel(): void
}

interface State { pid: number | null; isCanceled: boolean }

const AS_TEXT = { getTypeParser: () => (text: string) => text } as unknown as pg.CustomTypesConfig
const MOST_ROWS = 200_000

export interface Store {
  readonly vendor: Vendor
  /** For connections of one's own to it. */
  readonly address: string
  /** For what no warehouse has: to look at the truth behind it. */
  query(text: string, values?: unknown[]): Promise<Array<Record<string, unknown>>>
  /** How many questions the database behind it still works on. */
  working(): Promise<number>
  begin(statement: Pick<Translated, 'text' | 'verb'> & Partial<Pick<Translated, 'columns' | 'target' | 'renamed' | 'made'>>, as: RunAs): Work
  /** The name of the role in the server, whose roles are those of every database. */
  roleOf(name: string): string
  makeRole(name: string): Promise<void>
  /** The digits behind the point of a sum, by the column that it is of: the warehouse knows them also when there is no row. Null: it is no such thing. */
  digitsOf(statement: Pick<Translated, 'text' | 'tables'>, name: string): Promise<number | null>
  /** Whether a table or a view is there, and how large it is. */
  tableOf(schema: string, name: string): Promise<{ bytes: number } | null>
  close(): Promise<void>
}

/** A line to the server that comes back by itself when the server was away for a while. */
async function steadyLine(url: string, name: string): Promise<{ query: (text: string, values?: unknown[]) => Promise<unknown>; end(): Promise<void> }> {
  let isClosed = false
  const open = async (): Promise<pg.Client> => {
    const client = new pg.Client({ connectionString: url, application_name: name })
    client.on('error', () => void again(client))
    await client.connect()
    return client
  }
  const isLost = new Set<pg.Client>()
  const again = async (lost: pg.Client): Promise<void> => {
    // it says twice that it is gone
    if (lost !== line || isLost.has(lost)) return
    isLost.add(lost)
    while (!isClosed) {
      await Bun.sleep(300)
      const next = await open().catch(() => null)
      if (next === null) continue
      line = next
      return
    }
  }
  let line = await open()
  return {
    query: (text, values) => line.query(text, values),
    async end() {
      isClosed = true
      await line.end()
    },
  }
}

export async function openStore({ url, vendor, more = '' }: { url: string; vendor: Vendor; more?: string }): Promise<Store> {
  const id = randomBytes(4).toString('hex')
  const name = `fake_warehouse_${id}`
  // this line stays open as long as the store does, and says whose database it is
  const server = await steadyLine(url, name)
  await createUnicodeDatabase((statement) => server.query(statement), name)
  const address = new URL(url)
  address.pathname = `/${name}`
  const pool = new pg.Pool({
    connectionString: address.href, max: 40, types: AS_TEXT, application_name: 'fake-warehouse',
    // it would compile a slow question for a quarter of a second, also one that is only looked at
    options: '-c jit=off',
  })
  pool.on('error', () => {})
  // also of one that somebody asks something in this moment: the question itself fails
  pool.on('connect', (client) => client.on('error', () => {}))
  const roles = new Set<string>()
  const roleOf = (role: string) => `fake_${id}_${role}`
  await pool.query(`
    create schema wh; create schema wh_${vendor};
    create table wh.said (rel oid, num integer, type text, written text, primary key (rel, num));
    -- how a view was made, in the words of whoever made it
    create table wh.made (rel oid primary key, text text not null);
    grant usage on schema wh, wh_${vendor} to public; grant select on wh.said, wh.made to public;
    -- a warehouse knows this at once and exactly
    create function wh.rows_of(rel oid) returns numeric(38, 0) stable security definer language plpgsql as $n$ declare n numeric(38, 0); begin execute 'select count(*) from ' || rel::regclass into n; return n; end $n$;
    ${FUNCTIONS[vendor].replaceAll('$s.', `wh_${vendor}.`)}
    ${more}`)

  async function work(statement: Parameters<Store['begin']>[0], { role, context = {}, rows = MOST_ROWS, zone = 'UTC', path }: RunAs, state: State): Promise<Answer> {
    const client = await pool.connect()
    let failure: Error | undefined
    try {
      await client.query('begin')
      const { rows: [[pid]] } = await client.query({ text: 'select pg_backend_pid()', rowMode: 'array' }) as unknown as { rows: [[string]] }
      state.pid = Number(pid)
      const settings = { TimeZone: zone, DateStyle: 'ISO, YMD', extra_float_digits: '1', bytea_output: 'hex', ...(path !== undefined && { search_path: path }), ...Object.fromEntries(Object.entries(context).map(([key, value]) => [`wh.${key}`, value])) }
      await client.query(`select ${Object.entries(settings).map(([key, value]) => `set_config(${textLiteral(key)}, ${textLiteral(value)}, true)`).join(', ')}`)
      if (role !== null) await client.query(`set local role ${quotedName(roleOf(role))}`)
      const isRead = statement.verb === 'select' || statement.verb === 'with' || statement.verb === '('
      if (isRead) await client.query(`declare answer no scroll cursor for ${statement.text}`)
      const result = await client.query({ text: isRead ? `fetch ${rows + 1} from answer` : statement.text, rowMode: 'array' })
      const [{ fields = [], rows: found = [] }] = (Array.isArray(result) ? result.slice(-1) : [result]) as [{ fields?: pg.FieldDef[]; rows?: Array<Array<string | null>> }]
      if (role !== null) await client.query('reset role')
      if (statement.target && statement.columns && statement.columns.length > 0) {
        for (const { name: column, said, written } of statement.columns) {
          await client.query('insert into wh.said select attrelid, attnum, $3, $4 from pg_attribute where attrelid = $1::regclass and attname = $2 on conflict (rel, num) do update set type = excluded.type', [`${quotedName(statement.target.schema)}.${quotedName(statement.target.name)}`, column, said, written])
        }
      }
      if (statement.target && statement.made) await client.query('insert into wh.made values ($1::regclass, $2) on conflict (rel) do update set text = excluded.text', [`${quotedName(statement.target.schema || 'public')}.${quotedName(statement.target.name)}`, statement.made])
      if (statement.target && statement.renamed) {
        const { name: column, written } = statement.renamed
        await client.query('update wh.said set written = $3 where rel = $1::regclass and num = (select attnum from pg_attribute where attrelid = $1::regclass and attname = $2)', [`${quotedName(statement.target.schema)}.${quotedName(statement.target.name)}`, column, written])
      }
      const ofTables = fields.filter(({ tableID }) => tableID !== 0)
      const said = new Map<string, { type: string; written: string }>()
      if (ofTables.length > 0) {
        const { rows: types } = await client.query({ text: `select rel, num, type, written from wh.said where rel in (${[...new Set(ofTables.map(({ tableID }) => tableID))].join(', ')})`, rowMode: 'array' }) as unknown as { rows: string[][] }
        for (const [rel, num, type, written] of types) said.set(`${rel} ${num}`, { type: type!, written: written! })
      }
      await client.query('commit')
      return {
        fields: fields.map((field) => {
          const known = said.get(`${field.tableID} ${field.columnID}`)
          return { name: field.name, type: field.dataTypeID, modifier: field.dataTypeModifier, table: field.tableID, said: known?.type ?? null, written: known?.written ?? null }
        }),
        rows: found.slice(0, rows),
        more: found.length > rows,
      }
    } catch (error) {
      failure = error as Error
      await client.query('rollback').catch(() => {})
      throw error
    } finally {
      // the end of this one must not reach the next one
      client.release(state.isCanceled || (failure !== undefined && !('code' in failure)))
    }
  }

  return {
    vendor,
    address: address.href,
    async query(text, values = []) {
      const result = await pool.query({ text, values, types: pg.types })
      // several statements in one text have several answers, and the last one counts
      return ((Array.isArray(result) ? result.at(-1) : result).rows ?? []) as Array<Record<string, unknown>>
    },
    async working() {
      const { rows } = await pool.query<{ n: string }>("select count(*) as n from pg_stat_activity where datname = current_database() and state = 'active' and query like 'fetch %'")
      return Number(rows[0]!.n)
    },
    begin(statement, as) {
      const state: State = { pid: null, isCanceled: false }
      let isOver = false
      const answer = work(statement, as, state).finally(() => { isOver = true })
      answer.catch(() => {})
      // one that comes between two statements ends neither of them, so it is said until it is heard
      const end = async () => {
        for (; !isOver; await Bun.sleep(30)) if (state.pid !== null) await server.query('select pg_cancel_backend($1)', [state.pid]).catch(() => {})
      }
      return { answer, cancel: () => { if (!state.isCanceled) { state.isCanceled = true; void end() } } }
    },
    roleOf,
    async makeRole(role) {
      roles.add(role)
      await pool.query(`create role ${quotedName(roleOf(role))} nologin`)
    },
    async digitsOf({ text, tables }, field) {
      const as = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const [, column] = new RegExp(`\\b(?:sum|min|max|abs|coalesce)\\(\\s*(?:"[^"]+"\\.)?"([^"]+)"[^()]*\\)\\s+as\\s+"${as}"`).exec(text) ?? []
      if (column === undefined || tables.length === 0) return null
      const { rows } = await pool.query({ text: 'select max((a.atttypmod - 4) & 65535) from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where a.attname = $1 and a.atttypid = 1700 and a.atttypmod >= 4 and (n.nspname, c.relname) in (select * from unnest($2::name[], $3::name[]))', values: [column, tables.map(({ schema }) => schema), tables.map(({ name: table }) => table)], rowMode: 'array' }) as unknown as { rows: [[string | null]] }
      return rows[0][0] === null ? null : Number(rows[0][0])
    },
    async tableOf(schema, table) {
      const { rows } = await pool.query({ text: 'select pg_table_size(c.oid) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relname = $2', values: [schema, table], rowMode: 'array' }) as unknown as { rows: string[][] }
      return rows[0] ? { bytes: Number(rows[0][0]) } : null
    },
    async close() {
      await pool.end()
      await server.query(`drop database if exists ${name} with (force)`)
      for (const role of roles) await server.query(`drop role if exists ${quotedName(roleOf(role))}`)
      await server.end()
    },
  }
}

/** Takes away what a program that was killed has left on this server: each database whose store has no line any more, with its accounts. */
export async function dropLeftStores(url: string): Promise<void> {
  const server = new pg.Client({ connectionString: url })
  await server.connect()
  try {
    const { rows: databases } = await server.query<{ name: string }>("select datname as name from pg_database d where datname ~ '^fake_warehouse_[0-9a-f]{8}$' and not exists (select 1 from pg_stat_activity a where a.application_name = d.datname)")
    for (const { name } of databases) {
      await server.query(`drop database if exists ${quotedName(name)} with (force)`)
      const { rows: roles } = await server.query<{ name: string }>('select rolname as name from pg_roles where starts_with(rolname, $1)', [`fake_${name.slice('fake_warehouse_'.length)}_`])
      for (const { name: role } of roles) await server.query(`drop role if exists ${quotedName(role)}`)
    }
  } finally {
    await server.end()
  }
}

export { NATIVE, ownOf }
