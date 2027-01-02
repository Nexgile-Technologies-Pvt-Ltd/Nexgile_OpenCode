/**
 * Reads from PostgreSQL. The database protects itself first: the transaction is read-only and is always taken back, the statement has a
 * time limit, and the text of a read is opened as a cursor, which PostgreSQL allows for a query alone.
 */
import type { Socket } from 'node:net'
import { ConnectionLost, postgresLimits, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { alphabetOf, type InAlphabet } from '@nexgile/agent-ontology/questions'
import { sqlState } from '@nexgile/db/src/errors.ts'
import pg from 'pg'
import { isAlwaysThere, MAX_READ_MS, type AccountReport, type Around, type Column, type Condition, type Question, type RawAnswer, type ReadRequest, type Scalar, type Session, type TablePath } from './driver.ts'
import { ownCertificateFailure, SqlFailure } from './failure.ts'
import { connectionLost, guarded, openedInTime, Rows, tooSlow } from './guard.ts'
import { lengthsOf } from './lengths.ts'
import type { DatabaseSecret } from './secret.ts'
import { nameOf, postgresBytes, tablesIn, type Allowed, type PostgresPlan } from './stated.ts'
import { personSettingOf, type SettingsOf } from './settings.ts'
import { timeForColumn, type ColumnKind, type SimpleKind } from './values.ts'
import { tooManyBytes } from './warehouse/asked.ts'

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** What the database shall write, whatever its own settings are. */
/**
 * For tables that stand in lists. A condition of the statement stands in the list and around it, so the database counts it two times and expects one row where there are a thousand. Then it
 * would read the whole other list for each of them. Asked of `pg_settings`, because not everything that speaks this protocol has the setting.
 */
const WITHOUT_LOOPS = "(select set_config(name, 'off', true) from pg_settings where name = 'enable_nestloop')"
const FORMS: Record<string, string> = { TimeZone: 'UTC', DateStyle: 'ISO, YMD', IntervalStyle: 'iso_8601', bytea_output: 'hex', extra_float_digits: '1', lc_monetary: 'C' }
/** A session that waits between two statements longer than this has lost its program. */
const IDLE_MS = 15_000
const BATCH_ROWS = 200
/** How many seconds a copy is behind: it has not written everything yet, or gets nothing any more. A copy that wrote no change since its start does not know it. */
const BEHIND = `case when not pg_is_in_recovery() then null
  when pg_last_wal_receive_lsn() is not distinct from pg_last_wal_replay_lsn() and exists (select from pg_stat_wal_receiver) then '0'
  else coalesce(extract(epoch from clock_timestamp() - pg_last_xact_replay_timestamp())::int::text, 'unknown') end`
/** How large these tables are now, one page, and what the planner takes for one that it looks for. */
const SIZES = `select n.nspname::text, c.relname::text, pg_relation_size(c.oid)::text, current_setting('block_size'), current_setting('random_page_cost')
  from unnest($1::text[], $2::text[]) as named(schema, name) join pg_namespace n on n.nspname = named.schema join pg_class c on c.relnamespace = n.oid and c.relname = named.name`
/** The pages that this session has looked at in each table and index of its transaction. The catalogue itself does not count. */
const READ_SO_FAR = `select c.oid::text, (pg_stat_get_xact_blocks_fetched(c.oid) * current_setting('block_size')::int)::text, pg_relation_size(c.oid)::text
  from pg_locks l join pg_class c on c.oid = l.relation where l.pid = pg_backend_pid() and l.locktype = 'relation' and l.relation >= 16384`
/** For the helper that ends a read at the server. */
const CANCEL_MS = 2_000

/**
 * Whether a rule about rows holds for one of the tables of the read. A view reads its tables with the rights of its owner, for whom the rules
 * often do not hold, unless it has `security_invoker`; then only a view that uses the person itself is as good as a rule.
 */
const ROW_RULES = `
  with recursive used as (
    select c.oid, c.relkind, coalesce(c.reloptions::text ~* 'security_invoker=(true|on|yes|1)', false) as is_invoker
    from pg_locks l join pg_class c on c.oid = l.relation
    where l.pid = pg_backend_pid() and l.locktype = 'relation' and l.database = (select oid from pg_database where datname = current_database())
  ), inside(outer_oid, oid) as (
    select r.ev_class, d.refobjid from pg_rewrite r join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = r.oid and d.refclassid = 'pg_class'::regclass
    where d.refobjid <> r.ev_class
  ), hidden(oid) as (
    select i.oid from used u join inside i on i.outer_oid = u.oid where u.relkind = 'v' and not u.is_invoker
    union
    select i.oid from hidden h join inside i on i.outer_oid = h.oid
  )
  select exists (select from used u where (row_security_active(u.oid) and u.oid not in (select oid from hidden))
    or (u.relkind = 'v' and position($1 in pg_get_viewdef(u.oid)) > 0))`

/**
 * Those of the named tables and views that no rule holds for, for this account. One that is not there counts too. A view is as good as a rule when it uses the person itself, or when it
 * reads with the rights of the account and every table behind it has a rule.
 */
const WITHOUT_RULE = `
  with named as (
    select n.at, c.oid, c.relkind, coalesce(c.reloptions::text ~* 'security_invoker=(true|on|yes|1)', false) as is_invoker
    from unnest($2::text[], $3::text[]) with ordinality as n(in_schema, name, at) left join pg_namespace s on s.nspname = n.in_schema left join pg_class c on c.relnamespace = s.oid and c.relname = n.name
  ), behind as (
    select n.at, d.refobjid as oid from named n join pg_rewrite r on r.ev_class = n.oid join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = r.oid and d.refclassid = 'pg_class'::regclass
    where n.relkind = 'v' and d.refobjid <> n.oid
  )
  select n.at from named n where not coalesce(row_security_active(n.oid) or (n.relkind = 'v' and (position($1 in pg_get_viewdef(n.oid)) > 0
    or (n.is_invoker and (select bool_and(row_security_active(b.oid)) from behind b where b.at = n.at)))), false)`

const cursorOf = (text: string): string => `declare nexgile_read no scroll cursor for ${text}\n`
const SIGNS = { equals: '=', less: '<', at_most: '<=', more: '>', at_least: '>=' } as const

/**
 * The SQL of a question. Every value stands in `values`, as a text whose type the database takes from the column beside it. `isFirst`: without the rows that have nothing in the
 * first column of the order, so that an index gives the others at once.
 */
export function postgresText(question: Question, limit: number, isFirst = false): { text: string; values: Array<string | null> } {
  const values: Array<string | null> = []
  const place = (value: string | null): string => `$${values.push(value)}`
  if (question.kind === 'query') {
    const places = new Map<string, string>()
    const text = question.parts.map((part) => {
      if (typeof part === 'string') return part
      const { parameter } = part
      if (!places.has(parameter)) {
        const value = question.values.get(parameter) ?? null
        places.set(parameter, place(Array.isArray(value) ? listText(value) : value === null ? null : String(value)))
      }
      return places.get(parameter)!
    })
    return { text: text.join(''), values }
  }
  const { table, columns, where, order } = question
  const conditions = where.map((condition: Condition): string => {
    const column = quoted(condition.column)
    switch (condition.is) {
      case 'is_empty': return `(${column} is null or ${column}::text = '')`
      case 'is_not_empty': return `(${column} is not null and ${column}::text <> '')`
      case 'one_of': return `${column} = any(${place(listText(condition.values))})`
      case 'not_equals': return `${column} is distinct from ${place(String(condition.value))}`
      case 'begins_with': return `${column}::text like ${place(`${String(condition.value).replace(/[\\%_]/g, '\\$&')}%`)}`
      default: return `${column} ${SIGNS[condition.is]} ${place(String(condition.value))}`
    }
  })
  const first = isFirst ? order[0] : undefined
  if (first) conditions.push(`${quoted(first.column)} is not null`)
  // going down, an index of PostgreSQL begins with the rows that have nothing there
  const emptyAtEnd = (column: string, down: boolean): string => (down && (column === first?.column || isAlwaysThere(where, column)) ? '' : ' nulls last')
  const text = [
    `select ${columns.map(([field, column]) => `${quoted(column)} as ${quoted(field)}`).join(', ')}`,
    `from ${table.map(quoted).join('.')}`,
    ...(conditions.length > 0 ? [`where ${conditions.join(' and ')}`] : []),
    // Alone, a name means the field of the answer that has it, which can come from another column. An empty value stands at the end in both directions
    ...(order.length > 0 ? [`order by ${order.map(({ column, down }) => `${quoted(table.at(-1)!)}.${quoted(column)} ${down ? 'desc' : 'asc'}${emptyAtEnd(column, down)}`).join(', ')}`] : []),
    `limit ${limit + 1}`,
  ]
  return { text: text.join(' '), values }
}

/** A list as one value: `{"a","b"}`. */
const listText = (items: readonly Scalar[]): string => `{${items.map((item) => `"${String(item).replace(/["\\]/g, '\\$&')}"`).join(',')}}`

/** The types of PostgreSQL by their number, which is the same in every database. */
const KINDS: Record<number, SimpleKind> = {
  16: 'boolean', 17: 'binary', 20: 'integer', 21: 'integer', 23: 'integer', 26: 'integer', 114: 'json', 700: 'float', 701: 'float', 790: 'money', 1042: 'padded', 1082: 'date', 1083: 'time', 1114: 'local_moment', 1184: 'moment', 1700: 'decimal', 3802: 'json',
}
const LISTS: Record<number, SimpleKind> = {
  199: 'json', 1000: 'boolean', 1001: 'binary', 1005: 'integer', 1007: 'integer', 1009: 'text', 1014: 'padded', 1015: 'text', 1016: 'integer', 1021: 'float', 1022: 'float', 1115: 'local_moment', 1182: 'date', 1183: 'time', 1185: 'moment', 1231: 'decimal', 2951: 'text', 3807: 'json',
}
const kindOf = (type: number): ColumnKind | undefined => (LISTS[type] ? { list: LISTS[type] } : KINDS[type])
/** Types that have another number in each database, because somebody made them: which of them are lists, and of what. A domain is the type behind it. */
const OWN_LISTS = `
  with recursive item(list, type, behind) as (
    select t.oid, e.oid, e.typbasetype from pg_type t join pg_type e on e.oid = t.typelem where t.oid = any($1::oid[]) and t.typcategory = 'A'
    union all select i.list, b.oid, b.typbasetype from item i join pg_type b on b.oid = i.behind
  ) select list::text, type::text from item where behind = 0`

/** The type of each of these columns. For a type that somebody made of another one, it is the one behind it: a domain on `timestamp` has no zone either. */
const TYPES_OF_COLUMNS = `
  with recursive of(name, type) as (
    select attname, atttypid from pg_attribute where attrelid = to_regclass($1) and attname = any($2)
    union all select name, typbasetype from of join pg_type on oid = type where typtype = 'd'
  ) select name::text, type::text from of join pg_type on oid = type where typtype <> 'd'`

/** The longest time until a database has let the account in. */
const CONNECT_MS = 5_000
/** Every value as the text that the database writes. */
const AS_TEXT = { getTypeParser: () => (text: string) => text } as unknown as pg.CustomTypesConfig

type Settings = SettingsOf<'postgresql'>

/** `encoding`: the alphabet in which the database keeps its texts, as it says when it lets somebody in. */
interface Opened { client: pg.Client; destroy: () => void; encoding: string | undefined }

/** For Redshift too, which speaks the same protocol. */
export async function connect(settings: Pick<Settings, 'host' | 'port' | 'database' | 'user' | 'tls' | 'ca'>, { password, certificate }: DatabaseSecret, signal: AbortSignal, { connect: line }: Pick<Around, 'connect'> = {}, program = 'nexgile-agent'): Promise<Opened> {
  signal.throwIfAborted()
  const { host, port = 5432 } = settings
  const stream = line && opened(await line({ host, port }, AbortSignal.any([signal, AbortSignal.timeout(CONNECT_MS)])).catch((error: unknown) => { throw signal.aborted ? signal.reason : connectFailure(error) }))
  const client = new pg.Client({
    host,
    port,
    ...(stream && { stream: () => stream }),
    database: settings.database,
    user: settings.user,
    password,
    ssl: settings.tls === 'off' ? false : { rejectUnauthorized: true, ...(settings.ca !== undefined && { ca: settings.ca }), ...(certificate && { cert: certificate.pem, key: certificate.pem, passphrase: certificate.password }) },
    connectionTimeoutMillis: CONNECT_MS,
    keepAlive: true,
    application_name: program,
    types: AS_TEXT,
  })
  const destroy = () => (client as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy()
  // an error of a connection that nobody uses at the moment must not end the program
  client.on('error', () => {})
  let isIn = false
  let encoding: string | undefined
  ;(client as unknown as { connection: NodeJS.EventEmitter }).connection.on('parameterStatus', ({ parameterName, parameterValue }: { parameterName: string; parameterValue: string }) => { if (parameterName === 'server_encoding') encoding = parameterValue })
  readsWithCare(client, () => isIn)
  await openedInTime(signal, () => client.connect(), destroy, connectFailure)
  isIn = true
  return { client, destroy, encoding }
}

/** A line that is open already, for a client that opens its own. */
function opened(line: Socket): Socket {
  line.connect = () => {
    process.nextTick(() => line.emit('connect'))
    return line
  }
  return line
}

/**
 * What the client cannot read, it throws while the bytes come in, where nobody could catch it: any server could end the program so. And it waits for the end of each
 * message, however long its beginning says that it is: whoever sends without an end would fill the memory. `isIn`: whether the account was let in.
 */
function readsWithCare(client: pg.Client, isIn: () => boolean): void {
  const { connection } = client as unknown as { connection: { attachListeners(stream: unknown): void } }
  const attach = connection.attachListeners
  connection.attachListeners = (stream) => {
    const real = stream as Socket
    const look = lengthsOf(isIn)
    const on = (event: string, listener: (data: Buffer) => void) =>
      real.on(event, event !== 'data' ? listener : (data: Buffer) => {
        try {
          look(data)
          listener(data)
        } catch (error) {
          real.destroy(error as Error)
        }
      })
    attach.call(connection, { on })
  }
}

export async function openPostgres(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around?: Around): Promise<Session> {
  const { client, destroy, encoding } = await connect(settings, secret, signal, around)
  return new PostgresSession(settings, client, destroy, encoding, (at) => connect(settings, secret, at, around))
}

class PostgresSession implements Session {
  usable = true
  isOver: Promise<boolean> | null = null
  /** The number of this session at the server, to end its work from another one. */
  private pid: string | null = null
  private readonly ownKinds = new Map<number, ColumnKind>()
  /** Null: every sign can stand in this database. */
  private readonly inAlphabet: ReturnType<typeof alphabetOf>

  constructor(
    private readonly settings: Settings,
    private readonly client: pg.Client,
    private readonly end: () => void,
    private readonly encoding: string | undefined,
    private readonly another: (signal: AbortSignal) => Promise<Opened>,
  ) {
    this.inAlphabet = alphabetOf(encoding)
    client.on('error', () => { this.usable = false })
    client.on('end', () => { this.usable = false })
  }

  destroy(): void {
    this.usable = false
    this.end()
  }

  read(request: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    return this.guarded(signal, async () => {
      const { person, limit } = request
      const own: Record<string, string> = { ...FORMS, statement_timeout: String(Math.max(1, Math.ceil(request.timeoutMs))), idle_in_transaction_session_timeout: String(IDLE_MS), ...(person && { [personSettingOf(this.settings)]: person.id }) }
      await this.run('begin isolation level repeatable read read only')
      const names = Object.keys(own)
      const start = await this.run(
        `select ${names.map((_, index) => `set_config($${2 * index + 1}, $${2 * index + 2}, true)`).join(', ')}, ${request.question.kind === 'query' && request.question.isInLists ? `${WITHOUT_LOOPS}, ` : ''}pg_backend_pid(), ${BEHIND}`,
        names.flatMap((name) => [name, own[name]!]),
      )
      const [pid, behind = null] = start[0]!.slice(-2)
      this.pid = pid ?? null
      const question = await this.withTimes(request.question)
      const { text, values } = postgresText(question, limit)
      const stated = request.allowed ? await this.statedBytes(cursorOf(text), values, request.allowed) : null
      const { before, ms, ...answer } = (await this.firstByIndex(question, request)) ?? (await this.rowsOf(text, values, request))
      const used = before && { statedBytes: stated, readBytes: readSince(before, await this.readSoFar()), ms }
      return { ...answer, ...(used && { used }), behindSeconds: behind === null || behind === 'unknown' ? behind : Number(behind) }
    })
  }

  private async rowsOf(text: string, values: Array<string | null>, { person, limit, allowed, into }: ReadRequest) {
    const began = performance.now()
    await this.run(cursorOf(text), values)
    if (person?.hasRowRules) await this.checkRowRules(person.everyTable)
    const before = allowed && (await this.readSoFar())
    const rows = new Rows(limit, into)
    let columns: Column[] = []
    for (let isMore = true; isMore; ) {
      const batch = await this.batch(Math.min(BATCH_ROWS, limit + 1 - rows.count), rows)
      columns = await this.columnsOf(batch.fields)
      isMore = batch.rows.length > 0
      for (const row of batch.rows) isMore = rows.add(row)
      await rows.room
    }
    return { columns, ...rows.answer, before, ms: Math.round(performance.now() - began) }
  }

  /**
   * The newest rows of a table, from the index that it has for them. Rows with nothing in this column belong at the end, and an index has them in front, so PostgreSQL would go through the whole
   * table. They are left out here: with rows enough nobody misses them. Null: the table has no such index, or there are not enough rows, and it is asked with all of them.
   */
  private async firstByIndex(question: Question, request: ReadRequest): Promise<Awaited<ReturnType<PostgresSession['rowsOf']>> | null> {
    if (question.kind !== 'table' || question.order[0]?.down !== true || isAlwaysThere(question.where, question.order[0].column)) return null
    const { text, values } = postgresText(question, request.limit, true)
    const [plan] = await this.run(`explain (format json) ${cursorOf(text)}`, values)
    if (plan![0]!.includes('"Node Type": "Sort"')) return null
    await this.run('savepoint nexgile_first')
    try {
      // where nearly no row fits the conditions, an index is the long way, and there has to be time for the other one
      await this.run("select set_config('statement_timeout', $1, true)", [String(Math.max(1, Math.ceil(request.timeoutMs / 2)))])
      const answer = await this.rowsOf(text, values, request)
      if (answer.more) return answer
    } catch (error) {
      if (!this.usable || sqlState(error) !== '57014') throw error
    }
    // it takes the cursor and the limit of time back too
    await this.run('rollback to savepoint nexgile_first')
    return null
  }

  estimate(question: Extract<Question, { kind: 'query' }>, _tables: readonly TablePath[], signal: AbortSignal, person?: string): Promise<number> {
    return this.guarded(signal, async () => {
      await this.run('begin isolation level repeatable read read only')
      await this.run("select set_config('statement_timeout', $1, true)", [String(MAX_READ_MS)])
      // the rules are looked at when it is planned
      if (person !== undefined) await this.run('select set_config($1, $2, true)', [personSettingOf(this.settings), person])
      const { text, values } = postgresText(question, 0)
      return await this.plannedBytes(cursorOf(text), values)
    })
  }

  /** What this cursor would read. Refuses it when that is too much. */
  private async statedBytes(read: string, values: Array<string | null>, { mostBytes }: Allowed): Promise<number> {
    const stated = await this.plannedBytes(read, values)
    if (stated > mostBytes) throw tooManyBytes('PostgreSQL', stated, mostBytes)
    return stated
  }

  /** It is planned as it runs, and not a row is read for it. */
  private async plannedBytes(read: string, values: Array<string | null>): Promise<number> {
    const [answer] = await this.run(`explain (format json, verbose) ${read}`, values)
    const [{ Plan: plan }] = JSON.parse(answer![0]!) as [{ Plan: PostgresPlan }]
    const names = tablesIn(plan)
    const sizes = await this.run(SIZES, [listText(names.map(({ schema }) => schema)), listText(names.map(({ name }) => name))])
    const [, , , block, page] = sizes[0] ?? []
    const tables = new Map(sizes.map(([schema, name, bytes]) => [nameOf(schema!, name!), Number(bytes)]))
    return Math.round(postgresBytes(plan, { tables, blockBytes: Number(block ?? 8192), pageCost: Math.max(0.1, Number(page ?? 4)) }))
  }

  private async readSoFar(): Promise<Map<string, { looked: number; size: number }>> {
    return new Map((await this.run(READ_SO_FAR)).map(([table, looked, size]) => [table!, { looked: Number(looked ?? 0), size: Number(size ?? 0) }]))
  }

  inspect(signal: AbortSignal): Promise<AccountReport> {
    return this.guarded(signal, async () => {
      await this.run('begin read only')
      const [row] = await this.run(`
        select current_setting('server_version'), r.rolsuper, r.rolbypassrls,
          (select string_agg(t.name, ', ') from (select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where c.relkind in ('r', 'p', 'v', 'f') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%' and has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') limit 5) t),
          (select min(n.nspname) from pg_namespace n where n.nspname <> 'information_schema' and n.nspname not like 'pg\\_%' and has_schema_privilege(n.oid, 'CREATE'))
        from pg_roles r where r.rolname = current_user`)
      const [version, isSuperuser, isAboveRowRules, writable, canMake] = row!
      const warnings: string[] = []
      if (writable) warnings.push(`The account can change data, for example in ${writable}. Every read is a read-only transaction, but an account that can only read is safer.`)
      if (this.encoding === 'SQL_ASCII') warnings.push('The database does not say in which alphabet it keeps its texts (SQL_ASCII). A condition with a letter such as "ä" can find nothing, and a text with one can end a read.')
      if (isAboveRowRules === 't') warnings.push('The rules of the database about rows do not hold for this account (BYPASSRLS).')
      return {
        version: `PostgreSQL ${version}`,
        refusal: isSuperuser === 't' ? 'The account is a superuser, for which no rule of the database holds. Make an account that can only read.' : null,
        canChange: writable ? `rows of ${writable}` : canMake ? `it can make tables in the schema ${canMake}` : null,
        warnings,
      }
    })
  }

  tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    return this.guarded(signal, async () => {
      await this.run('begin')
      await this.run("select set_config('statement_timeout', $1, true), set_config('lock_timeout', $1, true)", [String(CONNECT_MS)])
      try {
        await this.run(`create table ${quoted(table)} (n int)`)
        return true
      } catch (error) {
        // no right to make one, no schema in which the account could, or a server that is a copy
        if (['42501', '3F000', '25006'].includes((error as { code?: string }).code ?? '')) return false
        throw error
      }
    })
  }

  change(statement: string, signal: AbortSignal): Promise<void> {
    return this.guarded(signal, async () => { await this.run(statement) })
  }

  catalog(text: string, values: ReadonlyArray<string | number>, signal: AbortSignal, timeoutMs = MAX_READ_MS): Promise<Array<Record<string, unknown>>> {
    return this.guarded(signal, async () => {
      await this.run('begin isolation level repeatable read read only')
      await this.client.query(postgresLimits(timeoutMs))
      const written = this.written(text, values)
      const { rows } = await this.client.query<Record<string, unknown>>({ text: written.text, values: written.values, types: pg.types, queryMode: 'extended' } as pg.QueryConfig)
      return rows
    }, catalogFailure)
  }

  describe(question: Question, signal: AbortSignal): Promise<Column[]> {
    return this.guarded(signal, async () => {
      await this.run('begin isolation level repeatable read read only')
      await this.run("select set_config('statement_timeout', $1, true)", [String(MAX_READ_MS)])
      const { text, values } = postgresText(question, 0)
      await this.run(`declare nexgile_look no scroll cursor for ${text}\n`, values)
      // no row is asked for, so none is read
      const { fields } = await this.query('fetch 0 from nexgile_look')
      return await this.columnsOf(fields)
    })
  }

  /** Whatever is no list and has no number of its own is a text, as the database writes it. Each type is asked for once. */
  private async columnsOf(fields: ReadonlyArray<{ name: string; dataTypeID: number }>): Promise<Column[]> {
    const unknown = [...new Set(fields.map(({ dataTypeID }) => dataTypeID))].filter((type) => kindOf(type) === undefined && !this.ownKinds.has(type))
    if (unknown.length > 0) {
      const lists = new Map((await this.run(OWN_LISTS, [`{${unknown.join(',')}}`])).map(([list, type]) => [Number(list), Number(type)]))
      for (const type of unknown) this.ownKinds.set(type, lists.has(type) ? { list: KINDS[lists.get(type)!] ?? 'text' } : 'text')
    }
    return fields.map(({ name, dataTypeID }) => ({ name, kind: kindOf(dataTypeID) ?? this.ownKinds.get(dataTypeID)! }))
  }

  /**
   * Days and times in the form of their column. PostgreSQL itself drops the zone of a value without a word when the column has none, and the
   * comparison would be some hours wrong.
   */
  private async withTimes(question: Question): Promise<Question> {
    if (question.kind !== 'table') return question
    const isTime = (value: Scalar) => typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value)
    const names = question.where.filter((condition) => ('value' in condition && condition.is !== 'begins_with' && isTime(condition.value)) || ('values' in condition && condition.values.some(isTime))).map(({ column }) => column)
    if (names.length === 0) return question
    const types = new Map(await this.run(TYPES_OF_COLUMNS, [question.table.map(quoted).join('.'), listText(names)]) as Array<[string, string]>)
    const inForm = (column: string, value: Scalar): Scalar => {
      const kind = kindOf(Number(types.get(column)))
      if (kind !== 'date' && kind !== 'moment' && kind !== 'local_moment') return value
      const text = timeForColumn(String(value), kind, this.settings.time_zone ?? 'UTC')
      if (text === null) throw new SqlFailure('refused', 'bad_input', `The value for "${column}" does not fit: the column holds ${kind === 'date' ? 'days, such as 2027-03-31' : 'times, such as 2027-03-31T14:00:00Z'}.`)
      return text
    }
    const where = question.where.map((condition): Condition => {
      if ('values' in condition) return { ...condition, values: condition.values.map((value) => inForm(condition.column, value)) }
      return 'value' in condition && condition.is !== 'begins_with' ? { ...condition, value: inForm(condition.column, condition.value) } : condition
    })
    return { ...question, where }
  }

  /**
   * Rules about rows that the package counts on have to be there, and have to hold for this account. Asked after the cursor is made and before
   * the first row: then the tables and views of the read are locked, so the database itself says which ones they are, also for a query.
   */
  private async checkRowRules(everyTable?: readonly TablePath[]): Promise<void> {
    if (everyTable) {
      const setting = personSettingOf(this.settings)
      const open = await this.run(WITHOUT_RULE, [setting, listText(everyTable.map((path) => path.at(-2)!)), listText(everyTable.map((path) => path.at(-1)!))])
      if (open.length === 0) return
      const names = open.map(([at]) => everyTable[Number(at) - 1]!.slice(-2).join('.')).join(', ')
      throw new SqlFailure('refused', 'no_row_rules', `The database has no rule about the rows of ${names} that holds for this account. A table needs row level security with a policy, and a view "security_invoker" or the setting "${setting}" in its own query.`)
    }
    const [row] = await this.run(ROW_RULES, [personSettingOf(this.settings)])
    if (row?.[0] === 't') return
    throw new SqlFailure('refused', 'no_row_rules', `The package says that the database has rules about the rows of this read, and for this account none is active. A view needs "security_invoker", or the setting "${personSettingOf(this.settings)}" in its own query.`)
  }

  /** Runs `work` in a transaction that is always taken back, and ends it in the database too when `signal` says so. */
  private guarded<T>(signal: AbortSignal, work: () => Promise<T>, failure: (error: unknown) => unknown = failureOf): Promise<T> {
    const drop = () => { this.usable = false }
    const stop = () => {
      drop()
      this.isOver ??= this.cancel()
    }
    // everything that a query could set for the session is undone, also what it did not set for the transaction alone
    return guarded({ signal, isUsable: () => this.usable, stop, undo: () => this.run('rollback'), drop, failure }, work)
  }

  private async run(text: string, values: Array<string | null> = []): Promise<Array<Array<string | null>>> {
    return (await this.query(text, values)).rows
  }

  /** The next rows of the cursor. Each can hold a whole file, so they are counted as they come: with the first that is too much, the line ends. */
  private batch(count: number, rows: Rows): Promise<{ fields: pg.FieldDef[]; rows: Array<Array<string | null>> }> {
    return new Promise((resolve, reject) => {
      const all: Array<Array<string | null>> = []
      let bytes = 0
      const query = new pg.Query({ text: `fetch ${count} from nexgile_read`, rowMode: 'array', types: AS_TEXT, queryMode: 'extended' } as pg.QueryArrayConfig)
      // what is thrown here ends the line (`readsWithCare`), and comes back as the error of the question
      query.on('row', (row: unknown) => {
        bytes = rows.bytesWith(row as Array<string | null>, bytes)
        all.push(row as Array<string | null>)
      })
      query.on('end', (result: unknown) => resolve({ fields: (result as { fields: pg.FieldDef[] }).fields, rows: all }))
      query.on('error', reject)
      this.client.query(query)
    })
  }

  /** `extended`: PostgreSQL takes one statement and no second one behind a ";", also when there are no values. */
  private query(text: string, values: Array<string | null> = []): Promise<pg.QueryArrayResult<Array<string | null>>> {
    const written = this.written(text, values)
    return this.client.query({ text: written.text, values: written.values, rowMode: 'array', queryMode: 'extended' } as pg.QueryArrayConfig)
  }
  /** In the signs that this database has. */
  private written<Value>(text: string, values: readonly Value[]): InAlphabet<Value> {
    return this.inAlphabet?.(text, values) ?? { text, values: [...values] }
  }

  /** Asks the server over another connection to end what this session does. When that fails, the time limit of the statement ends it. */
  private async cancel(): Promise<boolean> {
    // no question has gone there yet
    if (this.pid === null) return true
    try {
      const helper = await this.another(AbortSignal.timeout(CANCEL_MS))
      const timer = setTimeout(helper.destroy, CANCEL_MS)
      const isTold = await helper.client.query('select pg_cancel_backend($1)', [this.pid]).then(() => true, () => false)
      clearTimeout(timer)
      helper.destroy()
      return isTold
    } catch {
      // the time limit of the statement is still there
      return false
    }
  }
}

/** A page that was looked at twice was read once. Null: the server does not count (`track_counts`). */
function readSince(before: ReadonlyMap<string, { looked: number }>, after: ReadonlyMap<string, { looked: number; size: number }>): number | null {
  const tables = [...after]
  if (tables.some(([, { size }]) => size > 0) && tables.every(([, { looked }]) => looked === 0)) return null
  return tables.reduce((sum, [table, { looked, size }]) => sum + Math.min(size, Math.max(0, looked - (before.get(table)?.looked ?? 0))), 0)
}

/** Nothing was asked yet: whatever went wrong, no read has reached the database. */
export const UNKNOWN_WAY = 'The database asks for the password in a way that this program does not have.'
function connectFailure(error: unknown): Error {
  if (error instanceof SqlFailure) return error
  const { code, message } = said(error)
  const own = ownCertificateFailure(`${code} ${message}`)
  if (own) return own
  if (code === '28P01' || code === '28000') return new SqlFailure('refused', 'no_login', 'The database did not accept the account of the connection.')
  if (code === '3D000') return new SqlFailure('refused', 'no_login', 'The database of the connection does not exist.')
  if (code === '42501') return new SqlFailure('refused', 'no_login', 'The account of the connection may not use this database.')
  if (message.includes('authenticationOk message type')) return new SqlFailure('refused', 'no_login', UNKNOWN_WAY)
  // 55000: an administrator lets nobody into it for a while
  if (code === '53300' || code === '57P03' || code === '55000') return new SqlFailure('not_sent', 'busy', 'The database takes no new connection at the moment.', true)
  if (code === 'ENOTFOUND') return new SqlFailure('not_sent', 'not_reachable', 'The name of the machine of the database is not known.')
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/i.test(code)) return new SqlFailure('not_sent', 'not_trusted', `The certificate of the database is not trusted (${code}). Put the certificate of your certificate authority into the settings of the connection.`)
  if (message.includes('does not support SSL')) return new SqlFailure('not_sent', 'not_encrypted', 'The database does not offer an encrypted connection.')
  if (/^server login (?:failed|has been failing)/.test(message)) return new SqlFailure('not_sent', 'not_reachable', 'The pooler in front of the database cannot sign in at the database. Its administrator sees why in the log of the pooler.', true)
  return new SqlFailure('not_sent', 'not_reachable', `The database could not be reached (${/^[A-Z0-9_]{1,40}$/.test(code) ? code : `no answer in ${CONNECT_MS / 1000} seconds, or the connection ended`}).`, true)
}

/** The code of an error, of PostgreSQL also where a pooler has words of its own, and its text. */
function said(error: unknown): { code: string; message: string } {
  const { code = '', message = '' } = (error ?? {}) as { code?: string; message?: string }
  return { code: sqlState(error) ?? code, message }
}

/** What the readers of the catalogue know an error by. */
function catalogFailure(error: unknown): unknown {
  const { code, message } = said(error)
  if (/^[0-9A-Z]{5}$/.test(code) && !/^(57P|08|53)/.test(code)) return new SqlFailed(code, message)
  return new ConnectionLost('The database does not answer any more.', { cause: error })
}

/** Codes of PostgreSQL whose own words name parts of the query and never a value. */
const ABOUT_THE_TEXT = /^(42|0A|3F|34)/

function failureOf(error: unknown): Error {
  if (error instanceof SqlFailure) return error
  const { code, message } = said(error)
  const refused = (own: string, text: string) => new SqlFailure('refused', own, text)
  switch (code) {
    case '57014': return tooSlow()
    case '42501': return refused('no_access', 'The account of the connection may not read this table or one of its columns.')
    case '42P01': case '3F000': return refused('no_table', `The database has no such table: ${message}.`)
    case '42703': return refused('no_column', `The database has no such column: ${message}.`)
    case '42P18': return refused('bad_query', `The database cannot tell the type of a parameter: ${message}. Write its type behind it, such as ":status::text".`)
    case '25006': return refused('read_only', 'The query tried to change something. A read can change nothing.')
    case '22P02': case '22007': case '22008': case '22003': case '22P03': return refused('bad_input', 'A value does not fit the column that it is compared with.')
    case '22P05': return refused('bad_query', 'The query has a letter or a sign that this database does not know, because it does not keep its texts in UTF-8. None of its rows has it, so leave it out.')
    case '40001': case '40P01': return new SqlFailure('not_known', 'conflict', 'The database ended the read because of another one.', true)
    // a pooler had none for this read
    case '53300': return new SqlFailure('not_sent', 'busy', 'The database has no free connection at the moment.', true)
  }
  if (message.includes('statement pooling mode')) return refused('failed', 'The pooler in front of the database gives each statement another connection, and a read needs one for all of its own. Let its administrator set "pool_mode" to "transaction" for this account.')
  // pg has no code for a connection that ended
  if (/^(57P|08|ECONN|EPIPE|ETIMEDOUT)/.test(code) || (code === '' && /^(Connection terminated|Client )/.test(message))) return connectionLost()
  if (ABOUT_THE_TEXT.test(code)) return refused('bad_query', `The database cannot run this read: ${message}.`)
  // other codes can hold values in their words
  return refused('failed', `The database could not finish this read (code ${/^[0-9A-Z_]{1,40}$/.test(code) ? code : 'unknown'}).`)
}
