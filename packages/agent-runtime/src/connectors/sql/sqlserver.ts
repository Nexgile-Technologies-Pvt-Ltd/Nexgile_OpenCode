/**
 * Reads from SQL Server (2016 and later). It has no read-only transaction, so three other things hold a read: an account that can change
 * something is refused, a query with a word that changes something is refused, and each transaction is taken back.
 *
 * The rows come as JSON that the server writes, because the driver would turn amounts into numbers that lose digits.
 */
import type { Socket } from 'node:net'
import { SQLSERVER_TIMEOUT, SqlFailed, sqlServerFailure } from '@nexgile/agent-ontology/from-sql'
import type { Connection, Request } from 'tedious'
import { isAlwaysThere, MAX_ANSWER_BYTES, MAX_CHANGE_MS, MAX_READ_MS, type AccountReport, type Around, type Column, type Condition, type Question, type RawAnswer, type ReadRequest, type Scalar, type Session, type TablePath } from './driver.ts'
import { SqlFailure } from './failure.ts'
import { fitting, fittingId } from './fit.ts'
import { connectionLost, guarded, openedInTime, Rows, tooLarge, untilRoom } from './guard.ts'
import type { DatabaseSecret } from './secret.ts'
import { personSettingOf, type SettingsOf } from './settings.ts'
import { sqlServerBytes, sqlServerScans } from './stated.ts'
import { notLetIn, type Proof, proofOf, signInWithKerberos } from './sqlserver-access.ts'
import { numberText, type SimpleKind } from './values.ts'

const quoted = (name: string): string => `[${name.replaceAll(']', ']]')}]`
const refused = (code: string, message: string) => new SqlFailure('refused', code, message)

/** A column as the server describes it: its type such as `decimal(10,2)`, and whether it can be empty. */
export interface Described {
  name: string
  type: string
  canBeEmpty: boolean
  /** The rules by which a text is compared and kept, such as `Latin1_General_CI_AS`. */
  collation: string | null
}

const KINDS: Record<string, SimpleKind> = {
  bit: 'boolean', tinyint: 'integer', smallint: 'integer', int: 'integer', bigint: 'integer', decimal: 'decimal', numeric: 'decimal', money: 'decimal', smallmoney: 'decimal', float: 'float', real: 'float',
  date: 'date', time: 'time', datetime: 'local_moment', smalldatetime: 'local_moment', datetime2: 'local_moment', datetimeoffset: 'moment', binary: 'binary', varbinary: 'binary', image: 'binary', timestamp: 'binary', rowversion: 'binary', json: 'json',
}
/** `decimal(10,2)` is `decimal`. */
const baseOf = (type: string): string => /^[a-z0-9_]*/i.exec(type)![0].toLowerCase()
const kindOf = (type: string): SimpleKind => KINDS[baseOf(type)] ?? 'text'
/** Old and large types that cannot be compared, sorted or written as JSON as they are. */
const AS_TEXT = new Set(['text', 'ntext', 'xml', 'json', 'hierarchyid', 'geography', 'geometry', 'sql_variant'])
/** The spaces at the end are no part of the value. */
const PADDED = new Set(['char', 'nchar'])

/** The values beside a text, as `@p1`, `@p2`. */
class Values {
  readonly all: Array<string | null> = []
  place(value: string | null): string {
    return `@p${this.all.push(value)}`
  }
  /** How they are declared. One of two lengths, so that the server can use a plan again. */
  static typeOf(value: string | null): string {
    return `nvarchar(${(value?.length ?? 0) > 4000 ? 'max' : '4000'})`
  }
  get declared(): string {
    return this.all.map((value, index) => `@p${index + 1} ${Values.typeOf(value)}`).join(', ')
  }
}

export interface SqlServerText {
  text: string
  values: Array<string | null>
  declared: string
}

/** Every column that a question names: what it gives, and what it compares and sorts with. */
export const columnsOf = ({ columns, where, order }: Extract<Question, { kind: 'table' }>): string[] => [...new Set([...columns.map(([, column]) => column), ...where.map(({ column }) => column), ...order.map(({ column }) => column)])]

export const describeText = (question: Extract<Question, { kind: 'table' }>): string => `select ${columnsOf(question).map((name, index) => `${quoted(name)} as c${index}`).join(', ')} from ${question.table.map(quoted).join('.')}`

/** The SQL of a question about a table. `columns`: what the server says about the columns, by their names. The answer has the columns `c0`, `c1`, …. */
export function tableText({ table, columns, where, order }: Extract<Question, { kind: 'table' }>, limit: number, described: ReadonlyMap<string, Described>, zone: string): SqlServerText {
  const values = new Values()
  const typeOf = (column: string): string => baseOf(described.get(column)!.type)
  /** The column in a form that can be compared. */
  const own = (column: string, name = quoted(column)): string => (AS_TEXT.has(typeOf(column)) ? `cast(${name} as nvarchar(max))` : name)
  const isText = (column: string): boolean => kindOf(typeOf(column)) === 'text' && typeOf(column) !== 'uniqueidentifier'

  /** The value in the type of the column, so that the server neither guesses the form of a day nor cuts digits. */
  const typed = (column: string, value: Scalar): string => {
    const type = typeOf(column)
    const kind = kindOf(type)
    // a text that is longer than an id would be cut and then found
    const text = type === 'uniqueidentifier' ? fittingId(column, value) : fitting(column, kind, value, zone)
    const place = () => values.place(text)
    switch (kind) {
      case 'integer':
      case 'decimal':
      case 'float': return `cast(${place()} as decimal(38, ${text.split('.')[1]?.length ?? 0}))`
      case 'boolean': return `cast(${place()} as bit)`
      case 'date': return `cast(${place()} as date)`
      case 'moment': return `cast(${place()} as datetimeoffset)`
      case 'local_moment': return `cast(${place()} as datetime2)`
      case 'time': return `cast(${place()} as time)`
      default: return place()
    }
  }
  /**
   * The old type `datetime` counts in steps of a 300th of a second and shows them as .000, .003 and .007. Beside a finer time ".003" is
   * .0033333, so a time that was read would not be found again, and "more" would give its row once more. Half a thousandth before and after
   * what is shown, there is no step.
   */
  const around = (column: string, value: Scalar): { from: () => string; to: () => string; isExact: boolean } => {
    const text = fitting(column, 'local_moment', value, zone)
    const at = Date.parse(`${text.slice(0, 19)}${(/\.\d{1,3}/.exec(text)?.[0] ?? '')}Z`)
    const isExact = !/\.\d{3}\d*[1-9]/.test(text)
    const half = (thousandth: number): string => {
      const shown = new Date(thousandth).toISOString().slice(0, 23)
      return `cast(${values.place(shown.startsWith('0000') || shown.startsWith('-') ? '0001-01-01T00:00:00' : `${shown}5`)} as datetime2)`
    }
    return { from: () => half(isExact ? at - 1 : at), to: () => half(at), isExact }
  }
  /**
   * What the database takes as equal, and in letters of another width or with another accent is not the same: with the usual settings "Ａ" is
   * "A" for SQL Server. Whether capital letters matter is left to the database.
   */
  const equals = (column: string, value: Scalar): string => {
    if (typeOf(column) === 'datetime') {
      const { from, to, isExact } = around(column, value)
      return isExact ? `(${quoted(column)} >= ${from()} and ${quoted(column)} < ${to()})` : '1 = 0'
    }
    const place = typed(column, value)
    return isText(column) ? `(${compared(column, '=', place)} and ${same(wide(column), place)})` : `${quoted(column)} = ${place}`
  }
  /**
   * A text column beside a value. An index of an old `varchar` column does not help to find a value in Unicode: SQL Server reads the whole
   * table then. So the value is compared in the signs of the column too, and what it loses on the way there is found by the other comparisons.
   */
  const compared = (column: string, sign: '=' | 'like', place: string): string => {
    const { collation } = described.get(column)!
    const end = sign === 'like' ? " escape N'\\'" : ''
    const whole = `${own(column)} ${sign} ${place}${end}`
    return isNarrow(column) && collation !== null && /^\w+$/.test(collation) ? `${quoted(column)} ${sign} cast(${place} collate ${collation} as varchar(8000))${end} and ${whole}` : whole
  }
  const isNarrow = (column: string): boolean => ['varchar', 'char'].includes(typeOf(column))
  /** The column in Unicode, because another collation would change the signs of a `varchar`. */
  const wide = (column: string): string => (isNarrow(column) ? `cast(${quoted(column)} as nvarchar(${/\((\d{1,3}|[1-3]\d{3})\)/.test(described.get(column)!.type) ? '4000' : 'max'}))` : own(column))
  const same = (a: string, b: string): string => `${alike(a)} = ${alike(b)}`
  const alike = (text: string): string => `upper(${text} collate Latin1_General_100_CI_AS) collate Latin1_General_100_BIN2`

  const conditionOf = (condition: Condition): string => {
    const { column } = condition
    switch (condition.is) {
      case 'is_empty': return isText(column) ? `(${quoted(column)} is null or ${own(column)} = N'')` : `${quoted(column)} is null`
      case 'is_not_empty': return isText(column) ? `(${quoted(column)} is not null and ${own(column)} <> N'')` : `${quoted(column)} is not null`
      case 'one_of': return condition.values.length === 0 ? '1 = 0' : `(${condition.values.map((value) => equals(column, value)).join(' or ')})`
      case 'equals': return equals(column, condition.value)
      case 'not_equals': return `(${quoted(column)} is null or not ${equals(column, condition.value)})`
      case 'begins_with': {
        const text = String(condition.value)
        const pattern = values.place(`${text.replace(/[\\%_[]/g, '\\$&')}%`)
        // 121: "2027-07-01 14:00:00", and not "Jul  1 2027", as the old types are written without it
        if (!isText(column)) return `${kindOf(typeOf(column)) === 'local_moment' ? `convert(nvarchar(100), ${quoted(column)}, 121)` : `cast(${quoted(column)} as nvarchar(100))`} like ${pattern} escape N'\\'`
        return `(${compared(column, 'like', pattern)} and ${same(`left(${wide(column)}, ${text.length})`, values.place(text))})`
      }
      default: {
        if (typeOf(column) !== 'datetime') return `${own(column)} ${{ less: '<', at_most: '<=', more: '>', at_least: '>=' }[condition.is]} ${typed(column, condition.value)}`
        const { from, to } = around(column, condition.value)
        return `${quoted(column)} ${{ less: () => `< ${from()}`, at_most: () => `< ${to()}`, more: () => `>= ${to()}`, at_least: () => `>= ${from()}` }[condition.is]()}`
      }
    }
  }
  const selected = columns.map(([, column], index) => {
    const type = typeOf(column)
    // a file is not carried here only to be left out
    const value = kindOf(type) === 'binary' ? `case when ${quoted(column)} is null then null else 1 end`
      : type === 'sql_variant' ? `cast(${quoted(column)} as nvarchar(4000))`
        // JSON of SQL Server has 16 digits of it, and 17 say which number it is
        : type === 'float' ? `convert(nvarchar(60), ${quoted(column)}, 3)` : own(column)
    return `${value} as c${index}`
  })
  /** Alone, a name such as "c0" would mean the column of the answer. An empty value stands at the end in both directions: going down by itself, and an index has this order too. */
  const orderOf = (column: string, down: boolean): string => {
    const name = `${quoted(table.at(-1)!)}.${quoted(column)}`
    return `${described.get(column)!.canBeEmpty && !down && !isAlwaysThere(where, column) ? `case when ${name} is null then 1 else 0 end, ` : ''}${own(column, name)} ${down ? 'desc' : 'asc'}`
  }
  const text = [
    `select top (${limit + 1}) ${selected.join(', ')}`,
    `from ${table.map(quoted).join('.')}`,
    ...(where.length > 0 ? [`where ${where.map(conditionOf).join(' and ')}`] : []),
    ...(order.length > 0 ? [`order by ${order.map(({ column, down }) => orderOf(column, down)).join(', ')}`] : []),
  ]
  return { text: text.join(' '), values: values.all, declared: values.declared }
}

/** The SQL of a query that a person wrote. A number or a yes and no gets its type; a list is JSON, for `openjson(:ids)`. */
export function queryText({ parts, values: given }: Extract<Question, { kind: 'query' }>): SqlServerText {
  const values = new Values()
  const places = new Map<string, string>()
  const text = parts.map((part) => {
    if (typeof part === 'string') return part
    if (!places.has(part.parameter)) places.set(part.parameter, placeOf(given.get(part.parameter) ?? null))
    return places.get(part.parameter)!
  })
  function placeOf(value: Scalar | Scalar[] | null): string {
    if (Array.isArray(value)) return values.place(JSON.stringify(value))
    if (typeof value === 'boolean') return `cast(${values.place(value ? '1' : '0')} as bit)`
    const number = typeof value === 'number' ? numberText(value) : null
    if (number === null) return values.place(value === null ? null : String(value))
    return `cast(${values.place(number)} as ${number.includes('.') ? `decimal(38, ${number.split('.')[1]!.length})` : 'bigint'})`
  }
  return { text: text.join(''), values: values.all, declared: values.declared }
}

/** What stands in quotes, in brackets or in a comment: no word of the language is in it. */
const NO_WORDS = /'(?:[^']|'')*'|\/\*[\s\S]*?\*\/|--[^\n]*/g
const NAMES_IN_QUOTES = /"(?:[^"]|"")*"|\[(?:[^\]]|\]\])*\]/g
/** All of them are reserved in SQL Server: as the name of a column they stand in brackets. */
const CHANGES = /(?<![\w@#$])(insert|update|delete|merge|into|exec|execute|create|alter|drop|truncate|grant|revoke|deny|begin|commit|rollback|save|set|declare|use|while|if|waitfor|kill|dbcc|backup|restore|bulk|openquery|openrowset|opendatasource|reconfigure|shutdown)(?![\w@#$])/i

/** SQL Server takes a second statement without a ";" before it, so a word that begins one is refused here. */
export function changingWord(parts: ReadonlyArray<string | { parameter: string }>): string | null {
  const text = parts.map((part) => (typeof part === 'string' ? part : '0')).join('').replace(NO_WORDS, ' ').replace(NAMES_IN_QUOTES, ' x ')
  return CHANGES.exec(text)?.[1]?.toLowerCase() ?? null
}

/** The tables and views that a query names after "from" and "join". */
export function namesInQuery(parts: ReadonlyArray<string | { parameter: string }>): string[] {
  const text = parts.map((part) => (typeof part === 'string' ? part : '0')).join('').replace(NO_WORDS, ' ')
  const one = String.raw`(?:\[(?:[^\]]|\]\])*\]|"(?:[^"]|"")*"|[\p{L}_#@][\p{L}\p{N}_#@$]*)`
  const names = [...text.matchAll(new RegExp(String.raw`(?<![\w@#$])(?:from|join|apply)[\s(]+(${one}(?:\s*\.\s*${one}){0,2})((?:\s+(?:as\s+)?${one})?\s*,\s*(${one}(?:\s*\.\s*${one}){0,2}))*`, 'giu'))]
  // "from a x, b y": each part of the list
  return [...new Set(names.flatMap(([all]) => all.replace(/^\w+[\s(]+/, '').split(',').map((part) => new RegExp(`^\\s*(${one}(?:\\s*\\.\\s*${one}){0,2})`, 'u').exec(part)?.[1] ?? '')).filter((name) => name !== ''))]
}

/** The longest time until a database has let the account in. */
const CONNECT_MS = 5_000
/** So much of an answer waits before its rows go on, when they go on as they come. */
const PIECE_BYTES = 256 * 1024

type Settings = SettingsOf<'sqlserver'>

export async function openSqlServer(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session> {
  signal.throwIfAborted()
  const proof = await proofOf(settings, secret, signal, around)
  try {
    return await openWith(settings, proof, signal, around)
  } catch (error) {
    // a token that was there from before can have been taken back since
    if (!(error instanceof SqlFailure) || error.code !== 'no_login' || !proof.token?.isKept) throw error
    return await openWith(settings, await proofOf(settings, secret, signal, around, proof.token.value), signal, around)
  }
}

async function openWith(settings: Settings, proof: Proof, signal: AbortSignal, { now, connect }: Around): Promise<Session> {
  // only who reads a SQL Server loads its driver
  const driver = await import('tedious')
  const connection = new driver.Connection({
    server: settings.host,
    authentication: proof.authentication,
    options: {
      port: settings.port ?? 1433,
      database: settings.database,
      encrypt: settings.tls !== 'off',
      trustServerCertificate: false,
      ...(settings.ca !== undefined && { cryptoCredentialsDetails: { ca: settings.ca } }),
      connectTimeout: CONNECT_MS,
      // also when Azure sends it on to another machine
      ...(connect && { connector: ((place: { host: string; port: number }) => connect({ host: place.host, port: place.port }, AbortSignal.any([signal, AbortSignal.timeout(CONNECT_MS)]))) as unknown as () => Promise<Socket> }),
      // the session has its own clock
      requestTimeout: 0,
      appName: 'nexgile-agent',
      abortTransactionOnError: true,
      // Kerberos takes each proof once
      ...(proof.kerberos && { maxRetriesOnTransientErrors: 0 }),
    },
  })
  if (proof.kerberos) await signInWithKerberos(connection, proof.kerberos)
  const said: number[] = []
  connection.on('errorMessage', ({ number }) => said.push(number))
  // an error of a connection that nobody uses at the moment must not end the program
  connection.on('error', () => {})
  await openedInTime(signal, () => new Promise<void>((resolve, reject) => connection.connect((error) => (error ? reject(error) : resolve()))), () => connection.close(), (error) => connectFailure(error, said, () => notLetIn(settings, proof)), () => (connection as unknown as { socket?: Socket }).socket)
  return new SqlServerSession(settings, connection, driver, () => now().getTime() < (proof.endsAt ?? Infinity))
}

type Row = Record<string, unknown>

class SqlServerSession implements Session {
  private isOpen = true
  /** What was asked last. */
  private request: Request | null = null
  get usable(): boolean {
    return this.isOpen && this.holds()
  }

  constructor(
    private readonly settings: Settings,
    private readonly connection: Connection,
    private readonly driver: typeof import('tedious'),
    /** Whether the token with which it was opened still holds: Azure can end a connection together with it. */
    private readonly holds: () => boolean,
  ) {
    connection.on('error', () => { this.isOpen = false })
    connection.on('end', () => { this.isOpen = false })
  }

  destroy(): void {
    this.isOpen = false
    // the driver goes on with what has come already, and an answer that ends after its connection was closed is an error that nobody can catch
    this.request?.pause()
    this.connection.close()
  }

  read(request: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    return this.guarded(signal, request.timeoutMs, async () => {
      const { question, person, limit } = request
      if (question.kind === 'query') {
        const word = changingWord(question.parts)
        if (word !== null) throw refused('read_only', `The query has the word "${word}". A read can change nothing. A column with this name stands in brackets: [${word}].`)
      }
      // a rule or a query compares in its own way, and for SQL Server "ｍia" is "mia" there and "młia" can become it
      if (person && (person.hasRowRules || question.kind === 'query') && !/^[\x20-\x7e]+$/.test(person.id)) throw refused('no_person', 'The name of this person has signs that SQL Server can take for others, so it could give the rows of somebody else. Only a read with the column of the person can be made for them.')
      await this.reset()
      const [copy] = await this.run('begin transaction; select cast(case when d.replica_id is not null and databasepropertyex(d.name, \'Updateability\') = \'READ_ONLY\' or d.is_in_standby = 1 then 1 else 0 end as int) as is_copy from sys.databases d where d.database_id = db_id()', [], true)
      if (person) {
        await this.run('exec sp_set_session_context @key = @p1, @value = @p2, @read_only = 1', [personSettingOf(this.settings), person.id])
        // one after the other, so that each of them has one
        if (person.hasRowRules && person.everyTable) for (const path of person.everyTable) await this.checkRowRules([path.slice(-2).map(quoted).join('.')])
        else if (person.hasRowRules) await this.checkRowRules(question.kind === 'table' ? [question.table.map(quoted).join('.')] : namesInQuery(question.parts))
      }
      const { made, columns, keys } = question.kind === 'table' ? await this.tableRead(question, limit) : await this.queryRead(question)
      const rows = new Rows(limit, request.into)
      await this.json(`set rowcount ${limit + 1};\n${made.text}\nfor json path, include_null_values`, made.values, (json) => {
        // each number as the digits that stand there
        const all = JSON.parse(json, ((_key: string, value: unknown, context?: { source?: string }) => (typeof value === 'number' ? rawJson(context!.source!) : value)) as (key: string, value: unknown) => unknown) as Row[]
        for (const row of all) rows.add(keys.map((key, index) => textOf(row[key], columns[index]!.isPadded)))
      }, request.into && { mostBytes: request.into.mostBytes, key: keys[0]!, rows })
      return { columns, ...rows.answer, behindSeconds: copy?.is_copy === 1 ? 'unknown' : null }
    })
  }

  /** With the right SHOWPLAN by the plan of the query, and else the whole of each table that it reads. */
  estimate(question: Extract<Question, { kind: 'query' }>, tables: readonly TablePath[], signal: AbortSignal): Promise<number | null> {
    return this.guarded(signal, MAX_READ_MS, async () => {
      const { text } = queryText(question)
      // says what is wrong with it, and in the words of a read
      await this.describeText(text, '')
      const plan = await this.planOf(text)
      const scans = plan === null ? null : sqlServerScans(plan)
      const names = scans?.map(({ table }) => table) ?? tables.map((path) => path.map(quoted).join('.'))
      const sizes = new Map<string, number>()
      const sizeOf = async (name: string): Promise<number | null> => {
        const [row] = await this.run('select cast(sum(a.used_pages) * 8192 as float) as bytes from sys.partitions p join sys.allocation_units a on a.container_id = case when a.type = 2 then p.partition_id else p.hobt_id end where p.object_id = object_id(@p1) and p.index_id in (0, 1)', [name])
        return typeof row?.bytes === 'number' ? row.bytes : null
      }
      for (const name of new Set(names)) {
        let bytes = await sizeOf(name)
        // a view has no size of its own: without a plan it is that of the tables that stand behind it
        if (bytes === null && !scans) {
          const behind = await this.tablesBehind(name)
          if (behind === null) return null
          bytes = 0
          for (const table of behind) {
            const one = await sizeOf(table)
            if (one === null) return null
            bytes += one
          }
        }
        if (bytes !== null) sizes.set(name, bytes)
      }
      return scans ? sqlServerBytes(scans, sizes) : names.reduce((sum, name) => sum + sizes.get(name)!, 0)
    })
  }

  /** The tables that a view reads, also through other views. Null: the account may not read what the view is made of, or something in it is no table (a function, another database). */
  private async tablesBehind(view: string): Promise<Set<string> | null> {
    const tables = new Set<string>()
    const seen = new Set([view])
    for (const name of seen) {
      let rows: Array<Record<string, unknown>>
      try {
        rows = await this.run(`select distinct quotename(object_schema_name(r.referenced_id)) + N'.' + quotename(object_name(r.referenced_id)) as name, rtrim(o.type) as type
          from sys.dm_sql_referenced_entities(@p1, N'OBJECT') r left join sys.objects o on o.object_id = r.referenced_id and r.referenced_database_name is null and r.referenced_server_name is null
          where r.referenced_class = 1`, [name])
      } catch (error) {
        // the database says no to it: then nobody knows, as before
        if ([...errorsIn(error)].some(({ number }) => number !== undefined)) return null
        throw error
      }
      if (rows.length === 0) return null
      for (const { name: found, type } of rows) {
        if (typeof found !== 'string' || (type !== 'U' && type !== 'V')) return null
        if (type === 'U') tables.add(found)
        else seen.add(found)
      }
    }
    return tables
  }

  /** The plan as XML, without running the query. Null: the account may not see plans. */
  private async planOf(text: string): Promise<string | null> {
    try {
      await this.run('set showplan_xml on', [], true)
      const [row] = await this.run(text, [], true)
      return row ? String(Object.values(row)[0]) : null
    } catch (error) {
      if ([...errorsIn(error)].some(({ number }) => number === 262)) return null
      throw error
    } finally {
      await this.run('set showplan_xml off', [], true)
    }
  }

  inspect(signal: AbortSignal): Promise<AccountReport> {
    return this.guarded(signal, CONNECT_MS, async () => {
      const [row] = await this.run(`
        select cast(serverproperty('ProductVersion') as nvarchar(100)) as version, cast(serverproperty('EngineEdition') as int) as edition, is_srvrolemember('sysadmin') as is_sysadmin, is_member('db_owner') as is_owner,
          (select top (1) p.permission_name + case when p.class = 1 then N' on ' + isnull(object_schema_name(p.major_id) + N'.' + object_name(p.major_id), N'a table') when p.class = 3 then N' on the schema ' + isnull(schema_name(p.major_id), N'') else N'' end
           from sys.database_permissions p where p.major_id >= 0 and p.state in ('G', 'W') and p.permission_name in ('INSERT', 'UPDATE', 'DELETE', 'ALTER', 'CONTROL', 'TAKE OWNERSHIP', 'IMPERSONATE') and (p.grantee_principal_id = user_id() or is_member(user_name(p.grantee_principal_id)) = 1 or p.grantee_principal_id in (select t.principal_id from sys.user_token t where t.principal_id > 0))) as granted,
          (select top (1) f.permission_name from sys.fn_my_permissions(null, 'DATABASE') f where f.permission_name in ('INSERT', 'UPDATE', 'DELETE', 'ALTER', 'CONTROL')) as everywhere,
          (select top (1) f.permission_name from sys.fn_my_permissions(null, 'DATABASE') f where f.permission_name = 'EXECUTE') as can_execute`)
      const { version, edition, is_sysadmin: isSysadmin, is_owner: isOwner, granted, everywhere, can_execute: canExecute } = row as { version: string; edition: number; is_sysadmin: number | null; is_owner: number | null; granted: string | null; everywhere: string | null; can_execute: string | null }
      // Azure SQL counts its versions in another way
      const isAzure = [5, 6, 8, 9, 11].includes(edition)
      const right = everywhere === null ? granted : `${everywhere} in the whole database`
      const refusal =
        !isAzure && Number(version.split('.')[0]) < 13 ? 'This connection needs SQL Server 2016 or later.'
        : isSysadmin === 1 || isOwner === 1 ? 'The account is an administrator of the database, for whom no rule holds. Make an account that can only read.'
        : null
      return { version: `${isAzure ? 'Azure SQL' : 'SQL Server'} ${version}`, refusal, canChange: right, warnings: canExecute === null ? [] : ['The account can run stored procedures (EXECUTE). No read needs it.'] }
    })
  }

  tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    return this.guarded(signal, CONNECT_MS, async () => {
      await this.run('set lock_timeout 2000; begin transaction', [], true)
      try {
        await this.run(`create table ${quoted(table)} (n int)`)
        return true
      } catch (error) {
        // no right to make one, or none in the schema of the account, or a database that is a copy
        if ([...errorsIn(error)].some(({ number }) => [262, 2760, 3906].includes(number ?? 0))) return false
        throw error
      }
    })
  }

  change(statement: string, signal: AbortSignal): Promise<void> {
    return this.guarded(signal, MAX_CHANGE_MS, async () => { await this.run(statement, [], true) })
  }

  catalog(text: string, values: ReadonlyArray<string | number>, signal: AbortSignal, timeoutMs = MAX_READ_MS): Promise<Array<Record<string, unknown>>> {
    return this.guarded(signal, timeoutMs, async () => {
      await this.run('set lock_timeout 2000; begin transaction', [], true)
      return await this.run(text, values.map(String))
    }, (error) => (error instanceof SqlFailure ? new SqlFailed(SQLSERVER_TIMEOUT, error.message) : sqlServerFailure(error as Error, true)))
  }

  describe(question: Question, signal: AbortSignal): Promise<Column[]> {
    return this.guarded(signal, MAX_READ_MS, async () => {
      const [text, declared] = question.kind === 'table' ? [describeText(question), ''] : [queryText(question).text, queryText(question).declared]
      return (await this.describeText(text, declared)).map(({ name, type }) => ({ name, kind: kindOf(type) }))
    })
  }

  /** The columns of the table as the server describes them, and then the read with values of their types. */
  private async tableRead(question: Extract<Question, { kind: 'table' }>, limit: number): Promise<{ made: SqlServerText; columns: ReadColumn[]; keys: string[] }> {
    const names = columnsOf(question)
    const found = await this.describeText(describeText(question), '')
    const described = new Map(names.map((name, index) => [name, found[index]!]))
    return {
      made: tableText(question, limit, described, this.settings.time_zone ?? 'UTC'),
      columns: question.columns.map(([field, column]) => columnOf(field, described.get(column)!)),
      keys: question.columns.map((_, index) => `c${index}`),
    }
  }

  private async queryRead(question: Extract<Question, { kind: 'query' }>): Promise<{ made: SqlServerText; columns: ReadColumn[]; keys: string[] }> {
    const made = queryText(question)
    const found = await this.describeText(made.text, made.declared)
    const names = found.map(({ name }) => name)
    if (names.includes('')) throw refused('bad_query', 'A column of the query has no name. Give it the name of a field of the output with "as".')
    const twice = names.find((name, index) => names.indexOf(name) !== index)
    if (twice !== undefined) throw refused('bad_query', `Two columns of the query have the name "${twice}".`)
    // the server would make an object of it
    const withPoint = names.find((name) => name.includes('.'))
    if (withPoint !== undefined) throw refused('bad_query', `The column "${withPoint}" has a point in its name. Give it the name of a field of the output with "as".`)
    return { made, columns: found.map((column) => columnOf(column.name, column)), keys: names }
  }

  /** What the server says about the columns of a text, without running it. */
  private async describeText(text: string, declared: string): Promise<Described[]> {
    const rows = await this.run('select name, system_type_name as type, user_type_name as own_type, is_nullable, collation_name, error_number, error_message from sys.dm_exec_describe_first_result_set(@p1, @p2, 0) order by column_ordinal', [text, declared])
    // the first one is the reason, and the others only say that there was one
    const wrong = rows.find(({ error_number: number }) => number !== null)
    if (wrong) throw aboutNumber(Number(wrong.error_number), String(wrong.error_message))
    if (rows.length === 0) throw refused('bad_query', 'The query gives no rows.')
    return rows.map(({ name, type, own_type: ownType, is_nullable: canBeEmpty, collation_name: collation }) => ({ name: String(name ?? ''), type: String(type ?? ownType ?? ''), canBeEmpty: canBeEmpty === true, collation: collation === null ? null : String(collation) }))
  }

  /** Rules about rows that the package counts on have to be there: an active filter for one of the tables, also behind a view. */
  private async checkRowRules(names: string[]): Promise<void> {
    for (const name of names) {
      const columns = await this.run("select c.name, o.type as kind from sys.objects o join sys.columns c on c.object_id = o.object_id where o.object_id = object_id(@p1) and has_perms_by_name(@p1, 'OBJECT', 'SELECT', quotename(c.name), 'COLUMN') = 1", [name])
      if (columns.length === 0) continue
      const isView = String(columns[0]!.kind).trim() === 'V'
      const [rule] = await this.run(
        `select top (1) 1 as is_there from sys.security_policies p join sys.security_predicates q on q.object_id = p.object_id where p.is_enabled = 1 and q.predicate_type_desc = 'FILTER' and q.target_object_id ${
          isView ? "in (select object_id(isnull(quotename(d.source_database) + N'.', N'') + quotename(d.source_schema) + N'.' + quotename(d.source_table)) from sys.dm_exec_describe_first_result_set(@p1, null, 1) d where d.source_table is not null)" : '= object_id(@p1)'
        }`,
        [isView ? `select ${columns.map((column) => quoted(String(column.name))).join(', ')} from ${name}` : name],
      )
      if (rule) return
    }
    throw refused('no_row_rules', 'The package says that the database has rules about the rows of this read, and the account sees no active one. Is there a security policy with a filter for one of its tables, and has the account the right VIEW DEFINITION on it?')
  }

  /** Runs `work` in a transaction that is always taken back, and ends it in the database too when `signal` or the clock says so. */
  private guarded<T>(signal: AbortSignal, timeoutMs: number, work: () => Promise<T>, failure: (error: unknown) => unknown = failureOf): Promise<T> {
    // the server ends what a connection does as soon as the connection is closed
    const drop = () => this.destroy()
    return guarded({ signal, timeoutMs, isUsable: () => this.isOpen, stop: drop, undo: () => this.run('if @@trancount > 0 rollback transaction', [], true), drop, failure }, work)
  }

  /** A new session on the same connection: what the last read set is gone, also the person. */
  private reset(): Promise<void> {
    return new Promise((resolve, reject) => this.connection.reset((error) => (error ? reject(error) : resolve())))
  }

  private run(text: string, values: Array<string | null> = [], isBatch = false): Promise<Row[]> {
    const rows: Row[] = []
    return this.ask(text, values, isBatch, (cells) => rows.push(Object.fromEntries(cells.map(({ metadata, value }) => [metadata.colName, value])))).then(() => rows)
  }

  /**
   * The JSON of a read, which comes in pieces. `take` gets a whole list, and never an empty text. With `inPieces` it gets one list after the other: two rows are told apart by the first key of each,
   * which no text can hold in this way, because each mark in a text has a stroke before it there.
   */
  private async json(text: string, values: Array<string | null>, take: (json: string) => void, inPieces?: { mostBytes: number; key: string; rows: Rows }): Promise<void> {
    const mostBytes = inPieces?.mostBytes ?? MAX_ANSWER_BYTES
    const between = inPieces && `},{${JSON.stringify(inPieces.key)}:`
    let pieces: string[] = []
    let bytes = 0
    let waiting = 0
    let sets = 0
    const large = Promise.withResolvers<never>()
    large.promise.catch(() => {})
    const taken = (json: string): void => {
      try {
        take(json)
      } catch (error) {
        bytes = Infinity
        large.reject(error)
        this.destroy()
      }
    }
    const asked = this.ask(text, values, false, ([cell]) => {
      if (bytes > mostBytes) return
      const piece = String(cell!.value)
      bytes += piece.length
      waiting += piece.length
      pieces.push(piece)
      if (bytes > mostBytes) {
        large.reject(tooLarge(mostBytes))
        return this.destroy()
      }
      if (between === undefined || waiting < PIECE_BYTES) return
      const all = pieces.join('')
      const end = all.lastIndexOf(between)
      pieces = end < 0 ? [all] : [`[${all.slice(end + 2)}`]
      waiting = end < 0 ? 0 : pieces[0]!.length
      if (end >= 0) taken(`${all.slice(0, end + 1)}]`)
    }, () => { sets++ }, inPieces?.rows)
    asked.catch(() => {})
    await Promise.race([asked, large.promise])
    if (sets > 1) throw refused('bad_query', 'The query gives more than one list of rows. One read is one query.')
    const rest = pieces.join('')
    if (rest !== '') take(rest)
  }

  private ask(text: string, values: Array<string | null>, isBatch: boolean, onRow: (cells: Array<{ metadata: { colName: string }; value: unknown }>) => void, onSet?: () => void, rows?: Rows): Promise<void> {
    return new Promise((resolve, reject) => {
      const { Request, TYPES } = this.driver
      const request = new Request(text, (error) => (error ? reject(error) : resolve()))
      values.forEach((value, index) => request.addParameter(`p${index + 1}`, TYPES.NVarChar, value, { length: (value?.length ?? 0) > 4000 ? Infinity : 4000 }))
      this.request = request
      const line = { pause: () => request.pause(), resume: () => this.isOpen && request.resume() }
      request.on('row', (cells) => {
        onRow(cells)
        if (rows) untilRoom(rows, line)
      })
      if (onSet) request.on('columnMetadata', onSet)
      if (isBatch) this.connection.execSqlBatch(request)
      else this.connection.execSql(request)
    })
  }
}

interface ReadColumn extends Column {
  isPadded: boolean
}

/**
 * How a collation such as `Latin1_General_CI_AS` compares two texts: the spaces at the end count for none, capital letters not for one with
 * "CI" in its name, and accents not for one with "AI". Only what is surely the same: a letter of another width, which most take for the plain
 * one, stays another one here.
 */
export function comparedBy(collation: string): (text: string) => string {
  const has = (mark: string): boolean => `_${collation}_`.toUpperCase().includes(`_${mark}_`)
  // "i" and "I" are two letters there. Everywhere else "ı" is no "i"
  const isTurkish = /^(?:SQL_)?(?:Turkish|Azeri_Latin)/i.test(collation)
  const upper = (text: string): string => (isTurkish ? text.toLocaleUpperCase('tr') : text.split('ı').map((part) => part.toUpperCase()).join('ı'))
  return (text) => {
    // "й" and "أ" are letters of their own
    const plain = has('AI') ? text.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC') : text
    return (has('CI') ? upper(plain) : plain).replace(/ +$/, '')
  }
}

const columnOf = (name: string, { type, collation }: Described): ReadColumn => ({
  name,
  kind: kindOf(type),
  isPadded: PADDED.has(baseOf(type)),
  ...(collation !== null && { compared: comparedBy(collation) }),
})

const { rawJSON: rawJson, isRawJSON: isRawJson } = JSON as unknown as { rawJSON(text: string): { rawJSON: string }; isRawJSON(value: unknown): value is { rawJSON: string } }

/** A cell as the text that the server wrote. */
function textOf(cell: unknown, isPadded: boolean): string | null {
  if (cell === null || cell === undefined) return null
  if (typeof cell === 'string') return isPadded ? cell.trimEnd() : cell
  return isRawJson(cell) ? cell.rawJSON : JSON.stringify(cell)
}

/** The errors of the driver, the server's number of each, and their reasons. */
function* errorsIn(error: unknown): Generator<{ code?: string; number?: number; message: string }> {
  if (typeof error !== 'object' || error === null) return
  yield error as { code?: string; number?: number; message: string }
  for (const inner of (error as { errors?: unknown[] }).errors ?? []) yield* errorsIn(inner)
  yield* errorsIn((error as { cause?: unknown }).cause)
}

/** Azure SQL: https://learn.microsoft.com/azure/azure-sql/database/troubleshoot-common-errors-issues (read on 28 December 2026) */
const FIREWALL = new Set([40615, 40914])
const BUSY = new Set([40197, 40501, 40613, 49918, 49919, 49920, 10928, 10929])
/** Nothing was asked yet: whatever went wrong, no read has reached the database. */
function connectFailure(error: unknown, numbers: readonly number[], notLetIn: () => string): Error {
  const all = [...errorsIn(error)]
  const own = all.find((one) => one instanceof SqlFailure)
  if (own) return own
  const codes = all.map(({ code }) => code ?? '')
  const said = all.map(({ message }) => message).join(' ')
  if (codes.includes('ELOGIN')) {
    if (numbers.some((number) => FIREWALL.has(number))) return refused('no_login', 'The firewall of the database does not let this machine in. Its administrator adds the address from which the Runtime comes, or its network.')
    if (numbers.some((number) => BUSY.has(number))) return new SqlFailure('not_sent', 'busy', 'The database takes nobody in at the moment: it starts, moves to another machine, or has too much to do.', true)
    return refused('no_login', notLetIn())
  }
  if (codes.includes('ENOTFOUND')) return new SqlFailure('not_sent', 'not_reachable', 'The name of the machine of the database is not known.')
  const certificate = codes.find((code) => /CERT|SELF_SIGNED|UNABLE_TO/.test(code)) ?? (/certificate|self.signed/i.test(said) ? 'no authority that is known' : undefined)
  if (certificate !== undefined) return new SqlFailure('not_sent', 'not_trusted', `The certificate of the database is not trusted (${certificate}). Put the certificate of your certificate authority into the settings of the connection.`)
  if (codes.includes('EENCRYPT')) return new SqlFailure('not_sent', 'not_encrypted', /not supported|no encryption|does not support/i.test(said) ? 'The database does not offer an encrypted connection.' : 'The database takes only an encrypted connection.')
  return new SqlFailure('not_sent', 'not_reachable', `The database could not be reached (${codes.findLast((code) => /^E[A-Z]+$/.test(code)) ?? `no answer in ${CONNECT_MS / 1000} seconds`}).`, true)
}

/** Numbers of SQL Server whose own words name parts of the query and never a value. */
const ABOUT_THE_TEXT = new Set([102, 103, 104, 105, 107, 108, 109, 116, 119, 121, 130, 137, 141, 144, 145, 147, 156, 164, 174, 189, 195, 205, 209, 214, 252, 257, 305, 306, 319, 321, 402, 421, 1011, 1013, 1033, 1035, 1038, 4104, 4112, 4113, 4145, 4757, 8117, 8120, 8127, 8133, 8155, 8156, 8158, 8159, 13604, 13605])

function aboutNumber(number: number, message: string): SqlFailure {
  switch (number) {
    // 5313: another name for a table that is gone (a synonym)
    case 208: case 5313: return refused('no_table', `The database has no such table: ${message}`)
    case 207: return refused('no_column', `The database has no such column: ${message}`)
    case 229: case 230: case 262: case 297: case 300: case 916: return refused('no_access', 'The account of the connection may not read this table or one of its columns.')
    case 206: case 220: case 235: case 241: case 242: case 244: case 245: case 248: case 293: case 295: case 517: case 529: case 8114: case 8115: case 8169: case 9809: return refused('bad_input', 'A value does not fit the column that it is compared with.')
    case 1205: case 3960: return new SqlFailure('not_known', 'conflict', 'The database ended the read because of another one.', true)
    case 1222: return new SqlFailure('not_known', 'timeout', 'Another program holds the table for too long.')
  }
  if (ABOUT_THE_TEXT.has(number)) return refused('bad_query', `The database cannot run this read: ${message}`)
  if (number >= 11501 && number <= 11530) return refused('bad_query', `The database cannot tell the columns of this query (${number}).`)
  // other errors can hold values in their words
  return refused('failed', `The database could not finish this read (error ${number}).`)
}

function failureOf(error: unknown): Error {
  if (error instanceof SqlFailure) return error
  const all = [...errorsIn(error)]
  const numbered = all.find(({ number }) => number !== undefined)
  if (numbered) return aboutNumber(numbered.number!, numbered.message)
  if (all.some(({ code }) => /^(ECONN|ESOCKET|EPIPE|ETIMEDOUT|EINVALIDSTATE|ECLOSE)/.test(code ?? ''))) return connectionLost()
  return refused('failed', `The database could not finish this read (${all.find(({ code }) => /^E[A-Z]+$/.test(code ?? ''))?.code ?? 'unknown'}).`)
}
