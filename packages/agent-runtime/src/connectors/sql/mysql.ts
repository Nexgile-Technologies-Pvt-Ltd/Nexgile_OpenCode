/**
 * Reads from MySQL (8.0 and later) and MariaDB (10.6 and later). Three things hold a read: an account that can change something is refused, the
 * transaction may only read, and a query with a word that changes something is refused. The second one alone is not enough here, because a
 * statement such as `create table` ends the transaction before it runs.
 *
 * Every text that a person wrote goes to the server as a prepared statement, of which there is one for each text. Only the lines of this file
 * go in the other way, several at once.
 */
import type { Socket } from 'node:net'
import { changingGrants, MYSQL_TIMEOUT, mysqlBegin, mysqlFailure, mysqlVersion, SqlFailed, wrongMysql } from '@nexgile/agent-ontology/from-sql'
import type { Connection, ConnectionOptions, FieldPacket } from 'mysql2'
import { MAX_CHANGE_MS, MAX_READ_MS, type AccountReport, type Column, type Question, type RawAnswer, type ReadRequest, type Session } from './driver.ts'
import { ifGoneBefore, ownCertificateFailure, SqlFailure } from './failure.ts'
import { shortest } from './fit.ts'
import { connectionLost, guarded, MOST_IN_ONE, openedInTime, Rows, speaksOtherwise, tooLarge, tooSlow, untilRoom } from './guard.ts'
import { checkNames, columnsOf, queryText, tableText, type Dialect, type Made, type Place, type TableColumn } from './plain.ts'
import type { DatabaseSecret } from './secret.ts'
import type { SettingsOf } from './settings.ts'
import { mysqlBytes, type Allowed } from './stated.ts'
import type { SimpleKind } from './values.ts'
import { tooManyBytes } from './warehouse/asked.ts'
import { checkWords, type Words } from './words.ts'

const refused = (code: string, message: string) => new SqlFailure('refused', code, message)
const quoted = (name: string): string => `\`${name.replaceAll('`', '``')}\``

/** The names of the types in the catalogue. What is not here is a text. */
const KINDS: Record<string, SimpleKind> = {
  tinyint: 'integer', smallint: 'integer', mediumint: 'integer', int: 'integer', bigint: 'integer', year: 'integer', decimal: 'decimal', float: 'float', double: 'float',
  date: 'date', time: 'time', datetime: 'local_moment', timestamp: 'moment', json: 'json', bit: 'integer',
  binary: 'binary', varbinary: 'binary', tinyblob: 'binary', blob: 'binary', mediumblob: 'binary', longblob: 'binary',
  geometry: 'binary', point: 'binary', linestring: 'binary', polygon: 'binary', multipoint: 'binary', multilinestring: 'binary', multipolygon: 'binary', geomcollection: 'binary', geometrycollection: 'binary', vector: 'binary',
}
/** `tinyint(1)` is what `boolean` becomes. */
const FLAGS = new Set(['tinyint(1)', 'bit(1)'])
/** Whether two texts are the same letters, large or small. Both ways, because "ı" is "I" in capitals and "İ" is "i" in small letters, and neither is an "i". */
const sameLetters = (own: string, other: () => string): string =>
  `${['upper', 'lower'].map((made) => `${made}(convert(${own} using utf8mb4)) collate utf8mb4_bin = ${made}(convert(${other()} using utf8mb4)) collate utf8mb4_bin`).join(' and ')}`

const isUnicode = ({ charset }: TableColumn): boolean => charset === undefined || charset === 'utf8mb4'
/**
 * The value in the signs of the column, so that its index is used. What it loses on the way there is found by the look at the letters. Without `cast`, MySQL takes the value itself as one in these signs
 * and refuses what they do not have. Without the order of letters of the column, both refuse every value as soon as it is not the usual one of its signs, such as `utf8mb3_unicode_ci`.
 */
const inSignsOf = ({ charset, collation, ...column }: TableColumn, place: string): string =>
  isUnicode({ ...column, charset }) || !/^\w+$/.test(charset!) ? place : `convert(cast(${place} as char) using ${charset})${/^\w+$/.test(collation ?? '') ? ` collate ${collation}` : ''}`
const asText = ({ kind }: TableColumn, name: string): string => (kind === 'json' ? `cast(${name} as char)` : name)

const number = (text: string, place: Place): string => {
  const [whole, fraction = ''] = text.split('.') as [string, string?]
  if (fraction === '' && whole.length <= 18) return `cast(${place(text)} as signed)`
  // more digits behind the point than MySQL has
  const digits = fraction.replace(/0+$/, '')
  if (digits.length > 30) throw refused('bad_input', 'A number has more than 30 digits behind the point.')
  return `cast(${place(digits === '' ? whole : `${whole}.${digits}`)} as decimal(65, ${digits.length}))`
}

export const mysqlDialect: Dialect = {
  quoted,
  place: () => '?',
  // a file is not carried here only to be left out
  given: ({ kind }, name) => (kind === 'binary' ? `case when ${name} is null then null else 1 end` : name),
  typed({ kind, type }, text, place) {
    switch (kind) {
      case 'integer': case 'decimal': case 'flag': case 'digit': return number(text, place)
      // a column of this type holds the nearest number to 0.1 that has 24 bits, and it is only found with such a one
      case 'float': return `cast(${place(text)} as ${type === 'float' ? 'float' : 'double'})`
      case 'date': return `cast(${place(text)} as date)`
      // the value alone becomes midnight in MySQL, when it has no part of a second
      case 'time': return `cast(cast(${place(text)} as char) as time(6))`
      // the session has the zone UTC
      default: return `cast(${place(text.replace(/Z$/, ''))} as datetime(6))`
    }
  },
  number,
  flag: (value, place) => `cast(${place(value ? '1' : '0')} as signed)`,
  compared(column, name, sign, text, place) {
    const own = asText(column, name)
    const plain = `${own} ${sign} ${inSignsOf(column, place(text))}`
    return sign === '=' ? `(${plain} and ${sameLetters(own, () => place(text))})` : plain
  },
  beginsWith(column, name, text, place) {
    const pattern = `${text.replace(/[|%_]/g, '|$&')}%`
    if (column.kind !== 'text') return `cast(${name} as char) like ${place(pattern)} escape '|'`
    return `(${name} like ${inSignsOf(column, place(pattern))} escape '|' and ${sameLetters(`left(${name}, ${[...text].length})`, () => place(text))})`
  },
  isEmpty: ({ kind }, name) => (kind === 'text' ? `(${name} is null or ${name} = '')` : `(${name} is null)`),
  // an empty one is the smallest here
  sorted: ({ canBeEmpty }, name, isDown) => `${canBeEmpty && !isDown ? `${name} is null, ` : ''}${name} ${isDown ? 'desc' : 'asc'}`,
  limited: (text, rows) => `${text} limit ${rows}`,
  digits: 65,
}

export const mysqlWords: Words = {
  skipped: /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\/\*[\s\S]*?\*\/|--[^\n]*/g,
  // "insert(" is a function for texts
  changes: /(?<![\w$@.])(insert(?!\s*\()|update|delete|into|call|create|alter|drop|truncate|grant|revoke|lock(?=\s+in\s)|for\s+share|load|handler)(?![\w$])/i,
  refused: [
    // here the text would go on, and for us it is over
    { sign: /(?<!\\)(?:\\\\)*\\['"]/, inTexts: true, why: "Write a quote in a text as two quotes ('it''s') in place of a backslash and a quote." },
    { sign: /\/\*(?:!|M!)/i, why: 'MySQL runs what stands in a comment that begins with "/*!". Take the comment out.' },
    { sign: /\/\*\+(?:(?!\*\/)[\s\S])*\b(?:set_var|max_execution_time|resource_group)\b/i, why: 'A hint in this query changes a setting of the session or its limit of time. Take the hint out.' },
    { sign: /#/, why: 'Write a comment with "-- " in place of "#".' },
    { sign: /--(?=[^\s])/, why: 'For MySQL "--" begins a comment only with a space behind it. Write the space, or put a number below zero into brackets.' },
  ],
  quoted,
}

const CONNECT_MS = 5_000
/** For the helper that ends a read at the server. */
const CANCEL_MS = 2_000
/** Beside the limit of the server, which does not hold while a read waits for others. */
const LATE_MS = 500
const STATEMENTS = 100

type Settings = SettingsOf<'mysql' | 'mariadb'>
type Cell = string | number | Buffer | null
type Row = Cell[]

/** `more`: what another reader of this protocol wants in another way. */
export async function connect(settings: Omit<Settings, 'system' | 'sign_in'>, { password, certificate }: DatabaseSecret, signal: AbortSignal, more: Partial<ConnectionOptions> = {}): Promise<Connection> {
  signal.throwIfAborted()
  // only who reads such a database loads its driver
  const { default: mysql } = await import('mysql2')
  const connection = mysql.createConnection({
    host: settings.host,
    port: settings.port ?? 3306,
    database: settings.database,
    user: settings.user,
    password,
    ssl: settings.tls === 'off' ? undefined : { rejectUnauthorized: true, verifyIdentity: true, minVersion: 'TLSv1.2', ...(settings.ca !== undefined && { ca: settings.ca }), ...(certificate && { cert: certificate.pem, key: certificate.pem, passphrase: certificate.password }) },
    // only a server on the same machine may be asked for its key without encryption
    allowPublicKeyRetrieval: settings.tls === 'off',
    connectTimeout: CONNECT_MS,
    charset: 'utf8mb4',
    connectAttributes: { program_name: 'nexgile-agent' },
    maxPreparedStatements: STATEMENTS,
    // for the lines of this file alone. The server takes no second statement in one that is prepared
    multipleStatements: true,
    rowsAsArray: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    dateStrings: true,
    jsonStrings: true,
    maxAllowedPacket: MOST_IN_ONE,
    ...more,
  } as Parameters<typeof mysql.createConnection>[0])
  // an error of a connection that nobody uses at the moment must not end the program
  connection.on('error', () => {})
  onlyMysql(connection)
  await openedInTime(signal, () => new Promise<void>((resolve, reject) => connection.connect((error) => (error ? reject(error) : resolve()))), () => close(connection), connectFailure, () => (connection as unknown as { stream?: Socket }).stream)
  return connection
}

/** The first word of MySQL: the version of its way to speak, which has been 10 since 1998, or an error. */
const FIRST_WORDS = [10, 0xff]

/**
 * The server speaks first. What begins in another way is another program: the driver would take its words for packets, wait for the end of them, and write a
 * line into the log for each one.
 */
function onlyMysql(connection: Connection): void {
  const line = connection as unknown as { stream: Socket; handlePacket(packet?: { length(): number; peekByte(): number }): void }
  const handle = line.handlePacket
  let isKnown = false
  line.handlePacket = (packet) => {
    isKnown ||= packet !== undefined && packet.length() > 4 && FIRST_WORDS.includes(packet.peekByte())
    if (packet === undefined || isKnown) handle.call(connection, packet)
    else line.stream.destroy(speaksOtherwise())
  }
}

export function close(connection: Connection): void {
  connection.destroy()
  ;(connection as unknown as { stream?: { destroy(): void } }).stream?.destroy()
}

export async function openMysql(settings: Settings, secret: DatabaseSecret, signal: AbortSignal): Promise<Session> {
  const connection = await connect(settings, secret, signal)
  return new MysqlSession(settings, connection, (at) => connect(settings, secret, at))
}

class MysqlSession implements Session {
  usable = true
  isOver: Promise<boolean> | null = null
  private readonly isMariaDb: boolean

  constructor(
    private readonly settings: Settings,
    private readonly connection: Connection,
    private readonly another: (signal: AbortSignal) => Promise<Connection>,
  ) {
    this.isMariaDb = settings.system === 'mariadb'
    connection.on('error', () => { this.usable = false })
    connection.on('end', () => { this.usable = false })
  }

  destroy(): void {
    this.usable = false
    close(this.connection)
  }

  read(request: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    return this.guarded(signal, request.timeoutMs + LATE_MS, async () => {
      const { question, person, limit } = request
      if (person?.hasRowRules) throw refused('no_row_rules', `${this.title} has no rules about rows. Name the column with the person in the call ("person: { column: … }"), or use ":for_person" in the query.`)
      if (question.kind === 'query') checkWords(question.parts, mysqlWords)
      // a read of a table has a limit of its own, and asks the catalogue before it
      const isCopy = await this.begin(request.timeoutMs, question.kind === 'query' ? limit + 1 : undefined)
      const { made, columns: described } = question.kind === 'table' ? await this.tableRead(question, limit) : { made: queryText(mysqlDialect, question), columns: null }
      const stated = request.allowed ? await this.statedBytes(made, request.allowed) : null
      const began = performance.now()
      const rows = new Rows(limit, request.into)
      let columns = described
      await this.stream(made, (fields) => {
        if (columns === null) {
          checkNames(fields.map(({ name }) => name))
          columns = fields.map(columnFrom)
        }
        // the catalogue of MariaDB calls JSON a text, and the answer says what it is
        else columns = columns.map((column, index) => (columnFrom(fields[index]!).kind === 'json' ? { name: column.name, kind: 'json' } : column))
        const read = fields.map((field, index) => cellOf(field, columns![index]!.kind as SimpleKind))
        return (row) => {
          const isMore = rows.add(row.map((cell, index) => read[index]!(cell)))
          untilRoom(rows, this.connection)
          return isMore
        }
      })
      const ms = Math.round(performance.now() - began)
      if (question.kind === 'query' && made.values.length > 0) await this.checkCasts()
      return { columns: columns ?? [], ...rows.answer, ...(request.allowed && { used: { statedBytes: stated, readBytes: null, ms } }), behindSeconds: isCopy ? 'unknown' : null }
    })
  }

  /** What this query would read, by the way that the server would take through its tables. Refuses it when that is too much. */
  private async statedBytes({ text, values }: Made, { mostBytes, tables }: Allowed): Promise<number> {
    // without the format a newer MySQL (9.7) answers with one text, a tree
    const { fields, rows } = await this.prepared({ text: `explain format=traditional ${text}`, values })
    const at = (name: string) => fields.findIndex((field) => field.name === name)
    // else every question would seem to read nothing
    if ([at('id'), at('table'), at('type'), at('rows')].includes(-1)) throw new Error(`${this.title} says in a way that is not known here how it would read`)
    const [id, table, type, count, filtered] = ['id', 'table', 'type', 'rows', 'filtered'].map(at) as [number, number, number, number, number]
    const number = (cell: Cell | undefined): number | null => (cell === null || cell === undefined ? null : Number(cell))
    const steps = rows.map((row) => ({ id: number(row[id]), table: row[table] === null ? null : String(row[table]), type: row[type] === null ? null : String(row[type]), rows: number(row[count]), filtered: number(row[filtered]) }))
    const names = [...tables]
    const sizes = await this.prepared({
      text: `select table_schema, table_name, data_length, table_rows from information_schema.tables where ${names.map(() => '(table_schema = ? and table_name = ?)').join(' or ')}`,
      values: names.flatMap(([, { schema, name }]) => [{ text: schema }, { text: name }]),
    })
    const byName = new Map(sizes.rows.map(([schema, name, bytes, all]) => [JSON.stringify([String(schema), String(name)]), { bytes: Number(bytes ?? 0), rows: Number(all ?? 0) }]))
    const stated = mysqlBytes(steps, new Map(names.flatMap(([short, { schema, name }]) => { const size = byName.get(JSON.stringify([schema, name])); return size ? [[short, size] as const] : [] })))
    if (stated > mostBytes) throw tooManyBytes(this.title, stated, mostBytes)
    return stated
  }

  inspect(signal: AbortSignal): Promise<AccountReport> {
    return this.guarded(signal, CONNECT_MS, async () => {
      const [[said]] = (await this.prepared({ text: 'select version()', values: [] })).rows as [[string]]
      const { changes: [change], canExecute } = changingGrants((await this.lines('show grants')).map(([line]) => String(line)))
      return { version: `${this.title} ${mysqlVersion(said).version}`, refusal: wrongMysql(said, this.settings.system), canChange: change ? `${change.right} on ${change.on ?? 'the whole server'}` : null, warnings: canExecute ? ['The account can run stored routines (EXECUTE). No read needs it.'] : [] }
    })
  }

  catalog(text: string, values: ReadonlyArray<string | number>, signal: AbortSignal, timeoutMs = MAX_READ_MS): Promise<Array<Record<string, unknown>>> {
    let hasBegun = false
    return this.guarded(signal, timeoutMs + LATE_MS, async () => {
      // else the text of a table has its names in these quotes too
      await this.begin(timeoutMs, undefined, false)
      hasBegun = true
      const { fields, rows } = await this.prepared({ text, values: values.map((value) => ({ text: String(value) })) })
      return rows.map((row) => Object.fromEntries(row.map((cell, index) => [fields[index]!.name, cell])))
    }, (error) => ifGoneBefore(mysqlCatalogFailure(error), hasBegun))
  }

  describe(question: Question, signal: AbortSignal): Promise<Column[]> {
    return this.guarded(signal, MAX_READ_MS + LATE_MS, async () => {
      if (question.kind === 'query') checkWords(question.parts, mysqlWords)
      await this.begin(MAX_READ_MS)
      const { text } = question.kind === 'table' ? await this.tableRead(question, 1).then(({ made }) => made) : queryText(mysqlDialect, question)
      const fields = await this.fieldsOf(text)
      if (question.kind === 'table') return question.columns.map(([field], index) => ({ name: field, kind: columnFrom(fields[index]!).kind }))
      return fields.map(columnFrom)
    })
  }

  tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    return this.guarded(signal, CONNECT_MS, async () => {
      const name = `${quoted(this.settings.database)}.${quoted(table)}`
      try {
        await this.lines(`create table ${name} (n int)`)
      } catch (error) {
        if (NO_RIGHT.has(numberOf(error)) || numberOf(error) === READ_ONLY_SERVER) return false
        throw error
      }
      await this.lines(`drop table ${name}`)
      return true
    })
  }

  change(statement: string, signal: AbortSignal): Promise<void> {
    return this.guarded(signal, MAX_CHANGE_MS, async () => { await this.lines(statement) })
  }

  private get title(): string {
    return this.isMariaDb ? 'MariaDB' : 'MySQL'
  }

  /** One journey for everything that a read needs before it: how the session reads and writes, its limits, and the transaction. True on a copy. */
  private async begin(timeoutMs: number, rows?: number, quotes = true): Promise<boolean> {
    const [[isCopy]] = (await this.lines(`${mysqlBegin(this.isMariaDb ? 'mariadb' : 'mysql', timeoutMs, { quotes, rows })}; select @@global.read_only`)) as [[Cell]]
    return Number(isCopy) === 1
  }

  /** The columns of the table as the catalogue describes them, and then the read with values of their types. */
  private async tableRead(question: Extract<Question, { kind: 'table' }>, limit: number): Promise<{ made: Made; columns: Column[] }> {
    const [name, schema] = [question.table.at(-1)!, question.table.at(-2) ?? null]
    if (question.table.length > 2) throw refused('no_table', `"${question.table.join('.')}" has three parts. A table of ${this.title} is named with its database: "sales.orders".`)
    const { rows } = await this.prepared({
      text: 'select column_name, data_type, column_type, is_nullable, character_set_name, collation_name, datetime_precision from information_schema.columns where table_schema = coalesce(?, database()) and table_name = ?',
      values: [{ text: schema }, { text: name }],
    })
    const byName = new Map(rows.map((row) => [String(row[0]).toLowerCase(), columnOfTable(row)]))
    const names = columnsOf(question)
    // the server says itself what is wrong: whether the table is gone, or a column, or only the right to read them
    const missing = names.find((one) => !byName.has(one.toLowerCase()))
    if (missing !== undefined) await this.fieldsOf(`select ${names.map(quoted).join(', ')} from ${question.table.map(quoted).join('.')}`)
    if (missing !== undefined) throw refused('no_column', `The database does not say what the column "${missing}" is.`)
    const described = new Map(names.map((one) => [one, byName.get(one.toLowerCase())!]))
    return {
      made: tableText(mysqlDialect, question, limit, described, this.settings.time_zone ?? 'UTC'),
      columns: question.columns.map(([field, column]) => {
        const { kind, compared } = described.get(column)!
        return { name: field, kind, ...(compared && { compared }) }
      }),
    }
  }

  /**
   * MySQL compares a number with a text that is none as if the text were 0, and gives the row with this number. It says so in a warning only.
   */
  private async checkCasts(): Promise<void> {
    const warnings = await this.lines('show warnings limit 50')
    if (warnings.some(([, code, message]) => Number(code) === 1292 && /^Truncated incorrect|^Incorrect/i.test(String(message)))) throw refused('bad_input', 'A value does not fit the column that it is compared with.')
  }

  /** Runs `work` in a transaction that is always taken back, and ends it in the database too when `signal` or the clock says so. */
  private guarded<T>(signal: AbortSignal, timeoutMs: number, work: () => Promise<T>, failure: (error: unknown) => unknown = failureOf): Promise<T> {
    const stop = () => {
      this.usable = false
      this.isOver ??= this.cancel()
    }
    // a new session on the same connection: a query can set a variable of the session, or take a lock of a name
    const undo = () => new Promise<void>((resolve, reject) => (this.connection as unknown as { reset(done: (error: Error | null) => void): void }).reset((error) => (error ? reject(error) : resolve())))
    return guarded({ signal, timeoutMs, isUsable: () => this.usable, stop, undo, drop: () => this.destroy(), failure }, work)
  }

  /** Lines of this file, one or several. Gives the rows of the last one. */
  private lines(text: string): Promise<Row[]> {
    return new Promise((resolve, reject) => {
      this.connection.query(text, (error, results: unknown) => {
        if (error) return reject(error)
        const last = Array.isArray(results) && results.length > 0 && Array.isArray(results.at(-1)) && Array.isArray((results.at(-1) as unknown[])[0]) ? (results.at(-1) as Row[]) : results
        resolve(Array.isArray(last) ? (last as Row[]) : [])
      })
    })
  }

  private prepared({ text, values }: Made): Promise<{ fields: FieldPacket[]; rows: Row[] }> {
    return new Promise((resolve, reject) => {
      this.connection.execute(text, values.map((value) => value.text), (error, rows: unknown, fields) => (error ? reject(error) : resolve({ rows: rows as Row[], fields })))
    })
  }

  /** What the server says about the columns of a text, without running it. */
  private fieldsOf(text: string): Promise<FieldPacket[]> {
    return new Promise((resolve, reject) => {
      this.connection.prepare(text, (error, statement) => {
        if (error) return reject(error)
        const { columns } = statement as unknown as { columns: FieldPacket[] }
        ;(this.connection as unknown as { unprepare(text: string): void }).unprepare(text)
        if (columns.length === 0) return reject(refused('bad_query', 'The query gives no rows.'))
        resolve(columns)
      })
    })
  }

  /** Gives each row as it comes. When `onRow` says that it is enough, the rest is not waited for. */
  private stream({ text, values }: Made, onFields: (fields: FieldPacket[]) => (row: Row) => boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      let onRow: ((row: Row) => boolean) | null = null
      let isOver = false
      const end = (error?: unknown) => {
        if (isOver) return
        isOver = true
        if (error === undefined) resolve()
        else reject(error as Error)
      }
      /** There can be millions of rows behind those that were asked for. */
      const leave = (error?: unknown) => {
        this.usable = false
        this.isOver ??= this.cancel()
        end(error)
      }
      const asked = this.connection.execute(text, values.map((value) => value.text)) as unknown as { on(event: string, listener: (given: never) => void): void }
      asked.on('fields', (fields: FieldPacket[] | undefined) => {
        if (isOver) return
        try {
          if (fields === undefined || onRow !== null) throw refused('bad_query', onRow === null ? 'The query gives no rows.' : 'The query gives more than one list of rows. One read is one query.')
          onRow = onFields(fields)
        } catch (error) {
          leave(error)
        }
      })
      asked.on('result', (row: Row) => {
        if (isOver || onRow === null) return
        try {
          if (!onRow(row)) isEnough = true
          else if (isEnough) leave()
        } catch (error) {
          leave(error)
        }
      })
      let isEnough = false
      asked.on('error', (error: unknown) => end(error))
      asked.on('end', () => end())
    })
  }

  /** Asks the server over another connection to end what this session does. When that fails, the time limit of the statement ends it. */
  private async cancel(): Promise<boolean> {
    const id = (this.connection as unknown as { threadId: number | null }).threadId
    if (id === null) return true
    try {
      const helper = await this.another(AbortSignal.timeout(CANCEL_MS))
      const timer = setTimeout(() => close(helper), CANCEL_MS)
      const isTold = await new Promise<boolean>((resolve) => helper.query(`kill ${Number(id)}`, (error) => resolve(!error)))
      clearTimeout(timer)
      close(helper)
      return isTold
    } catch {
      // the time limit of the statement is still there
      return false
    } finally {
      close(this.connection)
    }
  }
}

function columnOfTable([name, type, whole, nullable, charset, collation, fraction]: Row): TableColumn {
  const base = String(type).toLowerCase()
  const kind = FLAGS.has(String(whole).toLowerCase()) ? 'flag' : (KINDS[base] ?? 'text')
  return {
    name: String(name),
    kind,
    type: base,
    canBeEmpty: String(nullable).toUpperCase() !== 'NO',
    ...(charset !== null && { charset: String(charset) }),
    ...(collation !== null && { collation: String(collation) }),
    ...(kind === 'text' && collation !== null && { compared: comparedBy(String(collation)) }),
    ...((kind === 'moment' || kind === 'local_moment') && { fraction: Number(fraction ?? 0) }),
  }
}

/**
 * How a collation such as `utf8mb4_0900_ai_ci` compares two texts. Only what is surely the same: capital letters count for none with "_ci", an
 * accent for none with "_ai" where the order is that of no language, and the spaces at the end for none in all but the newest ones.
 */
export function comparedBy(collation: string): (text: string) => string {
  const has = (mark: string): boolean => `${collation}_`.toLowerCase().includes(`_${mark}_`)
  const isOfNoLanguage = /^(?:utf8mb4_)?(?:0900|uca1400)_(?:nopad_)?ai_/i.test(collation)
  const isTurkish = /_(?:tr|az|turkish)_/i.test(collation)
  const isPadded = !/^utf8mb4_(?:\w+_)?0900_|_nopad_|^binary$|^uca1400_\w*nopad/i.test(collation)
  return (text) => {
    const plain = isOfNoLanguage ? text.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC') : text
    // a letter that becomes two, such as "ß", is not the same as these two everywhere
    const same = has('ci') ? [...plain].map((letter) => (letter === 'ı' || (isTurkish && letter === 'i') || letter.toUpperCase().length !== letter.length ? letter : letter.toUpperCase())).join('') : plain
    return isPadded ? same.replace(/ +$/, '') : same
  }
}

/** The numbers of the types in an answer. */
const TYPES = { decimal: 0, tiny: 1, short: 2, long: 3, float: 4, double: 5, timestamp: 7, longlong: 8, int24: 9, date: 10, time: 11, datetime: 12, year: 13, bit: 16, vector: 242, json: 245, newdecimal: 246, geometry: 255 } as const
const OF_ANSWER: Record<number, SimpleKind> = {
  [TYPES.decimal]: 'decimal', [TYPES.newdecimal]: 'decimal', [TYPES.tiny]: 'integer', [TYPES.short]: 'integer', [TYPES.long]: 'integer', [TYPES.int24]: 'integer', [TYPES.longlong]: 'integer', [TYPES.year]: 'integer', [TYPES.bit]: 'integer',
  [TYPES.float]: 'float', [TYPES.double]: 'float', [TYPES.timestamp]: 'moment', [TYPES.date]: 'date', [TYPES.time]: 'time', [TYPES.datetime]: 'local_moment', [TYPES.json]: 'json', [TYPES.geometry]: 'binary', [TYPES.vector]: 'binary',
}
/** The charset of what has none. */
const BINARY = 63

interface Field {
  name: string
  columnType?: number
  columnLength?: number
  characterSet?: number
  /** MariaDB keeps JSON as a text, and says so beside it. */
  extendedFormat?: string
}

function columnFrom(field: FieldPacket): Column {
  const { name, columnType = -1, columnLength, characterSet, extendedFormat } = field as unknown as Field
  if (extendedFormat === 'json') return { name, kind: 'json' }
  if ((columnType === TYPES.tiny || columnType === TYPES.bit) && columnLength === 1) return { name, kind: 'flag' }
  // what comes out of a comparison, such as "amount > 100"
  if ((columnType === TYPES.longlong || columnType === TYPES.long) && columnLength === 1) return { name, kind: 'digit' }
  return { name, kind: OF_ANSWER[columnType] ?? (characterSet === BINARY ? 'binary' : 'text') }
}

/** Makes the text of a value that the driver gives, for a column of the answer. */
function cellOf(field: FieldPacket, kind: SimpleKind): (cell: Cell) => string | null {
  const { columnType } = field as unknown as Field
  const made = (cell: Exclude<Cell, null>): string => {
    if (kind === 'binary') return '1'
    if (Buffer.isBuffer(cell)) return columnType === TYPES.bit ? BigInt(`0x0${cell.toString('hex')}`).toString() : cell.toString('utf8')
    if (typeof cell === 'number') return String(columnType === TYPES.float ? shortest(cell) : cell)
    switch (kind) {
      // a month or a day can be zero there
      case 'date': return /-00/.test(cell) ? '0000-00-00' : cell
      case 'local_moment': return /-00/.test(cell.slice(0, 10)) ? '0000-00-00 00:00:00' : cell
      // the session has the zone UTC
      case 'moment': return `${cell}Z`
      case 'time': return cell.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
      default: return cell
    }
  }
  return (cell) => (cell === null || cell === undefined ? null : made(cell))
}

/** No right to do this: on a table, a column, a database, or anything at all. */
const NO_RIGHT = new Set([1044, 1142, 1143, 1227, 1370])
/** The server itself takes no change at the moment, because it is a copy. */
const READ_ONLY_SERVER = 1290
const TOO_SLOW = new Set([3024, 1969, 1317, 1028])
const ABOUT_THE_TEXT = new Set([1052, 1055, 1056, 1060, 1064, 1066, 1103, 1111, 1115, 1140, 1149, 1221, 1222, 1235, 1240, 1241, 1242, 1247, 1248, 1250, 1253, 1267, 1270, 1271, 1273, 1305, 1318, 1356, 1460, 1525, 1582, 1583, 1584, 1630, 3065, 3098, 3580, 3593, 3594, 4078])

/** Behind a pooler such as ProxySQL, the first statement hears what is wrong with the way from there to the server. 9001 and 9002: there is none. */
const OF_THE_POOLER = new Set([1040, 1044, 1045, 1129, 1130, 1203, 1226, 1698, 9001, 9002])

const numberOf = (error: unknown): number => (error as { errno?: number } | null)?.errno ?? 0
const codeOf = (error: unknown): string => (error as { code?: string } | null)?.code ?? ''
/** The connection is gone, or the server ended it. */
const isLost = (error: unknown): boolean => [1053, 1077, 1079, 1080, 1152, 1153, 1158, 1159, 1160, 1161, 1184, 1927, 4031].includes(numberOf(error)) || /^(PROTOCOL_|ECONN|EPIPE|ETIMEDOUT|ERR_STREAM|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN)/.test(codeOf(error)) || /closed state|Connection lost/i.test((error as { message?: string } | null)?.message ?? '')

/** Nothing was asked yet: whatever went wrong, no read has reached the database. */
export function connectFailure(error: unknown): Error {
  if (error instanceof SqlFailure) return error
  const [number, code, message] = [numberOf(error), codeOf(error), (error as { message?: string } | null)?.message ?? '']
  const own = ownCertificateFailure(`${code} ${codeOf((error as { cause?: unknown } | null)?.cause)} ${message}`)
  if (own) return own
  if (number === 1045 || number === 1698 || number === 3118) return refused('no_login', 'The database did not accept the account of the connection.')
  if (number === 1820 || number === 1862) return refused('no_login', 'The password of the account is over. An administrator has to give it a new one.')
  if (number === 1044) return refused('no_login', 'The account of the connection may not use this database.')
  if (number === 1049) return refused('no_login', 'The database of the connection does not exist.')
  if (number === 1130 || number === 1129) return refused('no_login', 'The database takes no connection from this machine. An administrator has to let the account in from here.')
  if (number === 1251 || /AUTH_SWITCH_PLUGIN|authentication plugin/i.test(`${code} ${message}`)) return refused('no_login', 'The account signs in in a way that this connection does not know. Give it a password for "caching_sha2_password" (MySQL) or "mysql_native_password" (MariaDB).')
  if (number === 3159) return new SqlFailure('not_sent', 'not_encrypted', 'The database takes only an encrypted connection.')
  if ([1040, 1203, 1226, 1053].includes(number)) return new SqlFailure('not_sent', 'busy', 'The database takes no new connection at the moment.', true)
  if (code === 'ENOTFOUND') return new SqlFailure('not_sent', 'not_reachable', 'The name of the machine of the database is not known.')
  if (code === 'HANDSHAKE_NO_SSL_SUPPORT') return new SqlFailure('not_sent', 'not_encrypted', 'The database does not offer an encrypted connection.')
  if (code === 'HANDSHAKE_SSL_ERROR' || /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/i.test(code)) {
    // the code of the reason, such as SELF_SIGNED_CERT_IN_CHAIN, and never the words, which can hold a name
    const why = codeOf((error as { cause?: unknown } | null)?.cause) || /[A-Z]{2,}(?:_[A-Z]+){1,}/.exec(message)?.[0] || (/altname|does not match/i.test(message) ? 'it is for another machine' : 'no authority that is known')
    return new SqlFailure('not_sent', 'not_trusted', `The certificate of the database is not trusted (${why}). Put the certificate of your certificate authority into the settings of the connection.`)
  }
  return new SqlFailure('not_sent', 'not_reachable', `The database could not be reached (${/^E[A-Z]+$/.test(code) ? code : `no answer in ${CONNECT_MS / 1000} seconds, or the connection ended`}).`, true)
}

/** What the readers of the catalogue know an error by. */
const mysqlCatalogFailure = (error: unknown): Error => (error instanceof SqlFailure ? new SqlFailed(MYSQL_TIMEOUT, error.message) : mysqlFailure(error as Error))

function failureOf(error: unknown): Error {
  if (error instanceof SqlFailure) return error
  const number = numberOf(error)
  const message = (error as { message?: string } | null)?.message ?? ''
  if (TOO_SLOW.has(number)) return tooSlow()
  if (OF_THE_POOLER.has(number)) return connectFailure(error)
  if (NO_RIGHT.has(number)) return refused('no_access', 'The account of the connection may not read this table or one of its columns.')
  switch (number) {
    case 1146: case 1049: return refused('no_table', `The database has no such table: ${message}.`)
    case 1054: return refused('no_column', `The database has no such column: ${message}.`)
    case 1792: case 1290: case 1568: return refused('read_only', 'The query tried to change something. A read can change nothing.')
    case 1292: case 1366: case 1411: case 3988: return refused('bad_input', 'A value does not fit the column that it is compared with.')
    case 1205: case 1213: case 3572: return new SqlFailure('not_known', 'conflict', 'The database ended the read because of another one.', true)
  }
  // it comes from the driver, and not from the server, which gives each of its errors a state
  if (number === 1153 && (error as { sqlState?: string }).sqlState === undefined) return tooLarge(MOST_IN_ONE)
  if (isLost(error)) return connectionLost()
  if (ABOUT_THE_TEXT.has(number)) return refused('bad_query', `The database cannot run this read: ${message}.`)
  // other errors can hold values in their words
  return refused('failed', `The database could not finish this read (error ${number || codeOf(error) || 'unknown'}).`)
}
