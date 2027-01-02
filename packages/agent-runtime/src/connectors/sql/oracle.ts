/**
 * Reads from Oracle (19c and later). The driver speaks to the server by itself, so no program of Oracle is needed on this machine. Three things
 * hold a read: an account that can change something is refused, the transaction may only read, and a query with a word that changes something is
 * refused. The second one alone is not enough here, because a statement such as `create table` ends the transaction before it runs. A query that
 * a person wrote also stands inside of ours, where only a query can stand.
 */
import { ConnectionLost, ORACLE_FORMS, ORACLE_TIMEOUT, oracleCode, oracleConnectText, oracleFailure, rightsOf, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { KEPT_IN_ORACLE, lostInOracle } from '@nexgile/agent-ontology/questions'
import type { BindParameters, Connection, FetchTypeResponse, Metadata as MetadataOf } from 'oracledb'
import { MAX_ANSWER_BYTES, MAX_CHANGE_MS, MAX_READ_MS, type AccountReport, type Column, type Question, type RawAnswer, type ReadRequest, type Session } from './driver.ts'
import { ifGoneBefore, ownCertificateFailure, SqlFailure } from './failure.ts'
import { shortest } from './fit.ts'
import { connectionLost, guarded, openedInTime, Rows, tooLarge, tooSlow } from './guard.ts'
import { columnsOf, queryText, tableText, type Dialect, type Made, type Place, type TableColumn, type Value } from './plain.ts'
import type { DatabaseSecret } from './secret.ts'
import type { SettingsOf } from './settings.ts'
import type { SimpleKind } from './values.ts'
import { checkWords, tablesIn, type Words } from './words.ts'

const refused = (code: string, message: string) => new SqlFailure('refused', code, message)
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** The words of the server for the types, without lengths. What is not here is a text. */
const KINDS: Record<string, SimpleKind> = {
  NUMBER: 'decimal', BINARY_FLOAT: 'float', BINARY_DOUBLE: 'float', BINARY_INTEGER: 'integer', BOOLEAN: 'boolean',
  DATE: 'local_moment', TIMESTAMP: 'local_moment', 'TIMESTAMP WITH TIME ZONE': 'moment', 'TIMESTAMP WITH LOCAL TIME ZONE': 'moment',
  CHAR: 'padded', NCHAR: 'padded', JSON: 'json', RAW: 'binary', 'LONG RAW': 'binary', BLOB: 'binary', BFILE: 'binary', VECTOR: 'binary',
}
const AS_TEXT = new Set(['VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR', 'CLOB', 'NCLOB', 'LONG', 'ROWID', 'UROWID', 'SYS.XMLTYPE', 'INTERVAL DAY TO SECOND', 'INTERVAL YEAR TO MONTH'])
const LARGE = new Set(['CLOB', 'NCLOB', 'JSON', 'SYS.XMLTYPE'])
/** The most bytes of a text that every Oracle compares with a column as it is. A longer one is compared as a CLOB. */
const SHORT_BYTES = 4_000
/** Stands in the answer for a text that is too long to be carried here. */
const TOO_LONG = '\u0001too long\u0001'
/** The letters of a CLOB, of which each can be up to 4 bytes. */
const LONGEST = MAX_ANSWER_BYTES

const DAY_AND_TIME = 'YYYY-MM-DD"T"HH24:MI:SS'
const bytesOf = (text: string): number => Buffer.byteLength(text)
const isAscii = (text: string): boolean => /^[\0-\x7f]*$/.test(text)

/** A type of the driver for a value (`BINDS`). */
type As = 'nvarchar' | 'char' | 'nchar' | 'clob' | 'nclob'

/** Oracle writes no number longer than this one, and rounds what is longer. */
function number(text: string, place: Place): string {
  const digits = text.replace(/^-/, '').replace('.', '').replace(/^0+/, '')
  if ((text.includes('.') ? digits.replace(/0+$/, '') : digits).length > 38) throw refused('bad_input', 'A number has more than 38 digits, which is more than Oracle can hold.')
  return `to_number(${place(text)})`
}
/** A column as a text that can be compared, sorted and found in. */
function plainText({ type }: TableColumn, name: string): string {
  if (type === 'JSON') return `json_serialize(${name} returning clob)`
  if (type === 'SYS.XMLTYPE') return `xmlserialize(content ${name} as clob)`
  return ['ROWID', 'UROWID'].includes(type) || type.startsWith('INTERVAL') ? `to_char(${name})` : name
}

/** `isUnicode`: the database keeps its `VARCHAR2` in Unicode. In an old one a letter that it does not know becomes "?", which would be found. */
export const oracleDialect = (isUnicode: boolean): Dialect => {
  const isNational = ({ type }: TableColumn): boolean => ['NVARCHAR2', 'NCHAR', 'NCLOB'].includes(type)
  const given = (column: TableColumn, name: string): string => {
    const { type, kind } = column
    if (LARGE.has(type)) return `case when dbms_lob.getlength(${plainText(column, name)}) > ${LONGEST} then to_clob('${TOO_LONG}') else ${type === 'NCLOB' ? `to_clob(${name})` : plainText(column, name)} end`
    switch (kind) {
      // a file is not carried here only to be left out
      case 'binary': return `case when ${name} is null then null else 1 end`
      case 'boolean': return `case when ${name} then 1 when not ${name} then 0 end`
      // a year before the first one has a minus there, and becomes no other year
      case 'local_moment': return `to_char(${name}, 'SYYYY-MM-DD HH24:MI:SS${type === 'DATE' ? '' : '.FF9'}')`
      case 'moment': return `to_char(sys_extract_utc(${name}), 'SYYYY-MM-DD HH24:MI:SS.FF9')`
      default: return plainText(column, name)
    }
  }
  return {
    quoted,
    place: (at) => `:p${at}`,
    given,
    typed({ kind, type }, text, place) {
      switch (kind) {
        case 'float': return type === 'BINARY_FLOAT' ? `to_binary_float(${place(text)})` : `to_binary_double(${place(text)})`
        case 'boolean': return `to_boolean(${place(text === 'true' || text === '1' ? 'true' : 'false')})`
        case 'local_moment': return type === 'DATE' ? `to_date(${place(text.slice(0, 19))}, '${DAY_AND_TIME}')` : `to_timestamp(${place(text.replace(/Z$/, ''))}, '${DAY_AND_TIME}.FF9')`
        case 'moment': return `to_timestamp_tz(${place(text.replace(/Z$/, '+00:00'))}, '${DAY_AND_TIME}.FF9TZH:TZM')`
        default: return number(text, place)
      }
    },
    number,
    // in the signs of a keyboard, so that none of them gets lost on the way
    ...(!isUnicode && { list: (items, place) => place(JSON.stringify(items).replace(/[^\0-\x7f]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)) }),
    flag: (value, place) => `to_number(${place(value ? '1' : '0')})`,
    compared(column, name, sign, text, place) {
      // for Oracle a text without a letter is no value at all
      if (text === '') return sign === '=' || sign === '<=' ? dialect.isEmpty(column, name) : sign === '<' ? '1 = 0' : `not ${dialect.isEmpty(column, name)}`
      const own = plainText(column, name)
      if (LARGE.has(column.type) || bytesOf(text) > SHORT_BYTES) {
        const isWide = !isAscii(text) && (!isUnicode || column.type === 'NCLOB')
        return `dbms_lob.compare(${isWide ? 'to_nclob' : 'to_clob'}(${own}), ${place(text, isWide ? 'nclob' : 'clob')}) ${sign} 0`
      }
      if (column.kind === 'padded') return `${own} ${sign} ${place(text, isNational(column) || (!isUnicode && !isAscii(text)) ? 'nchar' : 'char')}`
      if (isNational(column)) return `${own} ${sign} ${place(text, 'nvarchar')}`
      // the index helps to find the value, and what it loses in the letters of the database is found by the other comparison
      return isUnicode || isAscii(text) ? `${own} ${sign} ${place(text)}` : sign === '=' ? `(${own} = ${place(text)} and to_nchar(${own}) = ${place(text, 'nvarchar')})` : `to_nchar(${own}) ${sign} ${place(text, 'nvarchar')}`
    },
    beginsWith(column, name, text, place) {
      const pattern = `${text.replace(/[|%_]/g, '|$&')}%`
      if (column.kind !== 'text' && column.kind !== 'padded') {
        const written = column.kind === 'decimal' || column.kind === 'integer' || column.kind === 'digit' || column.kind === 'float' ? `regexp_replace(to_char(${name}), '^(-?)\\.', '\\10.')` : LARGE.has(column.type) ? `dbms_lob.substr(${plainText(column, name)}, 1000, 1)` : `ltrim(${given(column, name)})`
        return `${written} like ${place(pattern)} escape '|'`
      }
      // no column holds a text that is so long, but a CLOB can begin with it
      if (bytesOf(pattern) > SHORT_BYTES) return LARGE.has(column.type) ? `dbms_lob.compare(${name}, ${place(text, 'clob')}, ${text.length}) = 0` : '1 = 0'
      const own = plainText(column, name)
      if (isNational(column) && column.type !== 'NCLOB') return `${own} like ${place(pattern, 'nvarchar')} escape '|'`
      return isUnicode || isAscii(text) ? `${own} like ${place(pattern)} escape '|'` : `to_nchar(${column.type === 'CLOB' ? `dbms_lob.substr(${own}, 1000, 1)` : own}) like ${place(pattern, 'nvarchar')} escape '|'`
    },
    isEmpty: ({ type, kind }, name) => (type === 'CLOB' || type === 'NCLOB' ? `(${name} is null or dbms_lob.getlength(${name}) = 0)` : kind === 'padded' ? `(rtrim(${name}) is null)` : `(${name} is null)`),
    // Oracle looks at no index for an order that says where the empty ones stand, also when there can be none
    sorted: (column, name, isDown) => `${LARGE.has(column.type) ? `dbms_lob.substr(${plainText(column, name)}, 1000, 1)` : name} ${isDown ? 'desc' : 'asc'}${column.canBeEmpty ? ' nulls last' : ''}`,
    limited: (text, rows) => `${text} fetch first ${rows} rows only`,
  }
}
const dialect = oracleDialect(true)

export const oracleWords: Words = {
  // q'[it's]' too
  skipped: /n?q'(?:\[[\s\S]*?\]|\{[\s\S]*?\}|\([\s\S]*?\)|<[\s\S]*?>|([^\s[{(<])[\s\S]*?\1)'|'(?:[^']|'')*'|"[^"]*"|\/\*[\s\S]*?\*\/|--[^\n]*/gi,
  // a function can stand in "with", and it can do everything
  changes: /(?<![\w$#@.:])(insert|update|delete|merge|into|call|create|alter|drop|truncate|grant|revoke|lock|commit|rollback|savepoint|begin|declare|execute|function|procedure|pragma)(?![\w$#])/i,
  quoted: (name) => quoted(name.toUpperCase()),
}

const CONNECT_MS = 5_000
/** Until a read that nobody waits for has to be over at the server, before the connection is cut. */
const CANCEL_MS = 2_000
/** Beside the limit of the driver for each call, because a read is several calls. */
const LATE_MS = 500
const SETTLED_MS = 2_500
/** Oracle refuses a longer name, in bytes. */
const LONGEST_PERSON = 64
const BATCH_ROWS = 100
/** Texts of any length are in these rows. */
const BATCH_LARGE = 10

type Settings = SettingsOf<'oracle'>
type Driver = typeof import('oracledb')
type Metadata = MetadataOf<object>
type Cell = string | number | null

const isTls = ({ tls }: Settings): boolean => tls !== 'off'

async function connect(settings: Settings, { password, certificate }: DatabaseSecret, signal: AbortSignal): Promise<{ driver: Driver; connection: Connection }> {
  signal.throwIfAborted()
  // only who reads an Oracle loads its driver
  const { default: driver } = await import('oracledb')
  const wallet = [certificate?.pem, settings.ca].filter((part) => part !== undefined).join('\n')
  let isOver = false
  const opened = await openedInTime(
    signal,
    async () => {
      const connection = await driver.getConnection({
        user: settings.user,
        password,
        connectString: oracleConnectText({ host: settings.host, port: settings.port ?? null, database: settings.database, encrypt: isTls(settings) }, CONNECT_MS / 1000),
        ...(isTls(settings) && wallet !== '' && { walletContent: wallet, ...(certificate?.password !== undefined && { walletPassword: certificate.password }) }),
      })
      if (isOver) cut(connection)
      return connection
    },
    () => { isOver = true },
    (error) => connectFailure(error, certificate !== undefined),
  )
  return { driver, connection: opened }
}

/** Ends a connection at once. The driver waits for its last answer otherwise. */
function cut(connection: Connection): void {
  try {
    ;(connection as unknown as { _impl?: { nscon?: { disconnect(how: number): void } } })._impl?.nscon?.disconnect(0x40)
  } catch {
    // it was closed before
  }
}

export async function openOracle(settings: Settings, secret: DatabaseSecret, signal: AbortSignal): Promise<Session> {
  const { driver, connection } = await connect(settings, secret, signal)
  try {
    return await openedInTime(signal, () => OracleSession.of(settings, driver, connection), () => cut(connection), connectFailure)
  } catch (error) {
    cut(connection)
    throw error
  }
}

interface Described extends TableColumn {
  /** Digits behind the point that each number of the column has. */
  digits?: number
}

class OracleSession implements Session {
  usable = true
  isOver: Promise<boolean> | null = null
  private readonly dialect: Dialect

  private constructor(
    private readonly settings: Settings,
    private readonly driver: Driver,
    private readonly connection: Connection,
    /** The database is a copy, and gets its changes from another one. */
    private readonly isCopy: boolean,
    private readonly isUnicode: boolean,
  ) {
    this.dialect = oracleDialect(isUnicode)
  }

  /** Which of these texts have a letter that the database would lose. In Unicode that is none. */
  private readonly lost = lostInOracle(async (signs) => (await this.connection.execute<[string]>(KEPT_IN_ORACLE, [signs])).rows![0]![0])
  private async whatIsLost(values: readonly unknown[]): Promise<(value: unknown) => boolean> {
    return this.isUnicode ? () => false : await this.lost(values)
  }

  static async of(settings: Settings, driver: Driver, connection: Connection): Promise<OracleSession> {
    connection.callTimeout = CONNECT_MS
    connection.module = 'nexgile-agent'
    await connection.execute(ORACLE_FORMS)
    const { rows } = await connection.execute<[string | null, string | null]>("select sys_context('USERENV', 'DATABASE_ROLE'), (select value from nls_database_parameters where parameter = 'NLS_CHARACTERSET') from dual")
    const [role, letters] = rows?.[0] ?? [null, null]
    return new OracleSession(settings, driver, connection, role !== null && role !== 'PRIMARY', letters === 'AL32UTF8' || letters === 'UTF8')
  }

  destroy(): void {
    this.usable = false
    cut(this.connection)
  }

  read(request: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    return this.guarded(signal, request.timeoutMs + LATE_MS, async () => {
      const { question, person, limit } = request
      if (question.kind === 'query') checkWords(question.parts, oracleWords)
      return await this.whenSettled(async () => {
        await this.begin(request.timeoutMs, person?.id ?? '')
        if (person?.hasRowRules) await this.checkPerson(person.id)
        if (person?.hasRowRules) await this.checkRowRules(question.kind === 'table' ? [question.table] : tablesIn(question.parts, oracleWords, NAME).map(partsOf))
        const { made, described, columns } = question.kind === 'table' ? await this.tableRead(question, limit) : await this.queryRead(question, limit)
        const rows = new Rows(limit, request.into)
        await this.stream(made, described, limit + 1, (row) => rows.add(row), () => rows.room)
        return { columns, ...rows.answer, behindSeconds: this.isCopy ? 'unknown' : null }
      })
    })
  }

  inspect(signal: AbortSignal): Promise<AccountReport> {
    return this.guarded(signal, CONNECT_MS, async () => {
      await this.begin(CONNECT_MS)
      const { isAdministrator, everywhere, onTables, owns, canExecute } = await rightsOf({ query: (text, values) => this.rows(text, values).catch((error: unknown) => { throw oracleCatalogFailure(error) }) })
      const [everything, one] = [everywhere[0], onTables[0]]
      const version = this.connection.oracleServerVersionString ?? ''
      return {
        version: `Oracle ${version}`,
        refusal: Number(version.split('.')[0]) < 19 ? 'This connection needs Oracle 19c or later.' : null,
        canChange:
          isAdministrator ? 'it is an administrator of the database'
          : everything ? `${everything.right} ${everything.onSchema === undefined ? 'in the whole database' : `in the schema ${everything.onSchema}`}`
          : one ? `${one.right} on ${one.schema}.${one.name}`
          : owns > 0 ? `it owns ${owns === 1 ? 'a table' : `${owns} tables`}`
          : null,
        warnings: canExecute ? ['The account can run procedures (EXECUTE). No read needs it.'] : [],
      }
    })
  }

  catalog(text: string, values: ReadonlyArray<string | number>, signal: AbortSignal, timeoutMs = MAX_READ_MS): Promise<Array<Record<string, unknown>>> {
    let hasBegun = false
    return this.guarded(signal, timeoutMs + LATE_MS, async () => {
      return await this.whenSettled(async () => {
        await this.begin(timeoutMs)
        hasBegun = true
        return await this.rows(text, values)
      })
    }, (error) => ifGoneBefore(oracleCatalogFailure(error), hasBegun))
  }

  describe(question: Question, signal: AbortSignal): Promise<Column[]> {
    return this.guarded(signal, MAX_READ_MS + LATE_MS, async () => {
      if (question.kind === 'query') checkWords(question.parts, oracleWords)
      await this.begin(MAX_READ_MS)
      return (question.kind === 'table' ? await this.tableRead(question, 1) : await this.queryRead(question, 1)).columns
    })
  }

  tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    return this.guarded(signal, CONNECT_MS, async () => {
      this.connection.callTimeout = CONNECT_MS
      try {
        await this.connection.execute(`create table ${quoted(table.toUpperCase())} (n number)`)
      } catch (error) {
        // no right to make one, no place for it, or a database that is a copy
        if (NO_RIGHT.has(oracleCode(error)) || ['ORA-01950', 'ORA-16000', 'ORA-01536'].includes(oracleCode(error))) return false
        throw error
      }
      await this.connection.execute(`drop table ${quoted(table.toUpperCase())} purge`)
      return true
    })
  }

  change(statement: string, signal: AbortSignal): Promise<void> {
    return this.guarded(signal, MAX_CHANGE_MS, async () => {
      this.connection.callTimeout = MAX_CHANGE_MS
      await this.connection.execute(statement, [], { autoCommit: true })
    })
  }

  /** For a second after a table was made or emptied, or got an index, Oracle gives none of its rows to a transaction that only reads. */
  private async whenSettled<T>(work: () => Promise<T>): Promise<T> {
    for (const end = Date.now() + SETTLED_MS; ; await new Promise((resolve) => setTimeout(resolve, 200))) {
      try {
        return await work()
      } catch (error) {
        if (oracleCode(error) !== 'ORA-01466' || Date.now() > end) throw error
        await this.connection.rollback()
      }
    }
  }

  private async begin(timeoutMs: number, person = ''): Promise<void> {
    this.connection.callTimeout = Math.max(1, Math.ceil(timeoutMs))
    // it goes with the next call. Also when there is nobody, because another one was there before
    this.connection.clientId = bytesOf(person) > LONGEST_PERSON ? '' : person
    await this.connection.execute('set transaction read only')
  }

  /** The name of the person is what the rules of the database ask for, so it has to be there with every letter. */
  private async checkPerson(id: string): Promise<void> {
    const [row] = await this.rows(`select sys_context('USERENV', 'CLIENT_IDENTIFIER') as "id" from dual`, [])
    if (row?.id !== id) throw refused('no_person', 'The name of this person is too long for Oracle, or has signs that the database does not know. Only a read with the column of the person can be made for them.')
  }

  /** Rules about rows that the package counts on have to be there: an active policy on one of the tables, also behind a view, that holds for this account. */
  private async checkRowRules(tables: string[][]): Promise<void> {
    const [exempt] = await this.rows(`select count(*) as "n" from session_privs where privilege = 'EXEMPT ACCESS POLICY'`, [])
    for (const parts of Number(exempt?.n) > 0 ? [] : tables) {
      const [name, schema] = [parts.at(-1)!, parts.at(-2) ?? null]
      const rows = await this.rows(
        `with asked as (select coalesce(:1, sys_context('USERENV', 'CURRENT_SCHEMA')) as owner, :2 as name from dual),
          own as (select owner, name from asked union all select s.table_owner, s.table_name from all_synonyms s join asked a on s.synonym_name = a.name and s.owner in (a.owner, 'PUBLIC') where s.db_link is null),
          inside (owner, name, depth) as (select owner, name, 0 from own union all select d.referenced_owner, d.referenced_name, i.depth + 1 from inside i join all_dependencies d on d.owner = i.owner and d.name = i.name and d.type = 'VIEW' and d.referenced_type in ('VIEW', 'TABLE') and i.depth < 10)
        select count(*) as "n" from all_policies p join inside i on i.owner = p.object_owner and i.name = p.object_name where p.enable = 'YES' and p.sel = 'YES'`,
        [schema, name],
      )
      if (Number(rows[0]?.n) > 0) return
    }
    throw refused('no_row_rules', 'The package says that the database has rules about the rows of this read, and the account sees no active one. Is there a policy (DBMS_RLS) for one of its tables, and is the account without the right EXEMPT ACCESS POLICY?')
  }

  /** The columns of the table as the server describes them, and then the read with values of their types. */
  private async tableRead(question: Extract<Question, { kind: 'table' }>, limit: number): Promise<{ made: Made; described: Described[]; columns: Column[] }> {
    if (question.table.length > 2) throw refused('no_table', `"${question.table.join('.')}" has three parts. A table of Oracle is named with its schema: "SHOP.ORDERS".`)
    const names = columnsOf(question)
    let found: Metadata[]
    try {
      found = await this.columnsOf(`select ${names.map(quoted).join(', ')} from ${question.table.map(quoted).join('.')}`)
    } catch (error) {
      const hint = 'Oracle keeps a name in capitals when it was made without quotes'
      const small = oracleCode(error) === 'ORA-00904' ? names.find((name) => name !== name.toUpperCase() && saidOf(error).includes(name)) : undefined
      if (small !== undefined) throw refused('no_column', `The database has no such column: "${small}". ${hint}, so write "${small.toUpperCase()}".`)
      // an old version does not say which name it looked for
      const table = question.table.join('.')
      if (oracleCode(error) === 'ORA-00942' && table !== table.toUpperCase()) throw refused('no_table', `The database has no such table, or the account may not read it: "${table}". ${hint}. Is it "${table.toUpperCase()}"?`)
      throw error
    }
    const described = new Map(names.map((name, index) => [name, describedFrom(found[index]!, name)]))
    const own = question.columns.map(([, column]) => described.get(column)!)
    return { made: tableText(this.dialect, question, limit, described, this.settings.time_zone ?? 'UTC'), described: own, columns: question.columns.map(([field], index) => ({ name: field, kind: own[index]!.kind })) }
  }

  /** The query stands inside of ours, which writes each value as the text that we want. Nothing but a query can stand there. */
  private async queryRead(question: Extract<Question, { kind: 'query' }>, limit: number): Promise<{ made: Made; described: Described[]; columns: Column[] }> {
    const { text, values: given } = queryText(this.dialect, question)
    const isLostHere = await this.whatIsLost(given.map((value) => value.text))
    const values = given.map((value) => (value.as === undefined && isLostHere(value.text) ? { ...value, as: 'nvarchar' } : value))
    const inside = `(\n${text}\n) q`
    const described = (await this.columnsOf(`select * from ${inside}`)).map((column) => describedFrom(column, column.name))
    // the text of an expression is its name there, when it has none
    if (described.some(({ name }) => name.includes('"') || /[(+*/|]|^'|^:|^\d/.test(name))) throw refused('bad_query', 'A column of the query has no name. Give it the name of a field of the output with "as".')
    return {
      made: { text: this.dialect.limited(`select ${described.map((column, index) => `${this.dialect.given(column, `q.${quoted(column.name)}`)} as c${index}`).join(', ')} from ${inside}`, limit + 1), values },
      described,
      columns: described.map(({ name, kind }) => ({ name, kind })),
    }
  }

  /** What the server says about the columns of a query, without running it. */
  private async columnsOf(text: string): Promise<Metadata[]> {
    const { metaData } = await this.connection.getStatementInfo(text)
    if (!metaData) throw refused('bad_query', 'The query gives no rows.')
    return metaData
  }

  /** Runs `work` in a transaction that is always taken back, and ends it in the database too when `signal` or the clock says so. */
  private guarded<T>(signal: AbortSignal, timeoutMs: number, work: () => Promise<T>, failure: (error: unknown) => unknown = failureOf): Promise<T> {
    const stop = () => {
      this.usable = false
      this.isOver ??= this.cancel()
    }
    return guarded({ signal, timeoutMs, isUsable: () => this.usable && this.connection.isHealthy(), stop, undo: () => this.connection.rollback(), drop: () => { if (this.usable) this.destroy() }, failure }, work)
  }

  /** Asks the server to end what this session does. The connection is cut when it is over, or soon after. */
  private async cancel(): Promise<boolean> {
    const cutLater = setTimeout(() => cut(this.connection), CANCEL_MS)
    try {
      await this.connection.break()
      // waits behind the call that is ended
      await this.connection.close()
      return true
    } catch {
      // it is cut
      return false
    } finally {
      clearTimeout(cutLater)
      cut(this.connection)
    }
  }

  private async rows(text: string, values: ReadonlyArray<string | number | null>): Promise<Array<Record<string, unknown>>> {
    const isLostHere = await this.whatIsLost(values)
    const beside = values.map((value) => (isLostHere(value) ? { val: value, type: this.driver.DB_TYPE_NVARCHAR } : value))
    const { rows } = await this.connection.execute<Record<string, unknown>>(text, beside as BindParameters, { outFormat: this.driver.OUT_FORMAT_OBJECT, maxRows: 0, fetchArraySize: 500, fetchTypeHandler: this.fetched })
    return rows ?? []
  }

  /** A number keeps each of its digits as a text, and a long text comes as one. */
  private readonly fetched = ({ dbType }: Metadata): FetchTypeResponse | undefined => {
    const { DB_TYPE_NUMBER, DB_TYPE_CLOB, DB_TYPE_NCLOB, DB_TYPE_LONG, STRING } = this.driver
    return [DB_TYPE_NUMBER, DB_TYPE_CLOB, DB_TYPE_NCLOB, DB_TYPE_LONG].includes(dbType as never) ? ({ type: STRING } as unknown as FetchTypeResponse) : undefined
  }

  private bind({ text, as }: Value): { val: string | null; type: unknown } {
    const { DB_TYPE_NVARCHAR, DB_TYPE_CHAR, DB_TYPE_NCHAR, DB_TYPE_CLOB, DB_TYPE_NCLOB, DB_TYPE_VARCHAR } = this.driver
    // a list can be long, and is read by "json_table"
    const type = text !== null && text !== '' && as === undefined && bytesOf(text) > 32_767 ? DB_TYPE_CLOB : ({ nvarchar: DB_TYPE_NVARCHAR, char: DB_TYPE_CHAR, nchar: DB_TYPE_NCHAR, clob: DB_TYPE_CLOB, nclob: DB_TYPE_NCLOB } as Record<As | '', unknown>)[(as ?? '') as As] ?? DB_TYPE_VARCHAR
    return { val: text, type }
  }

  /** Gives each row as it comes, a few at a time. */
  private async stream({ text, values }: Made, described: readonly Described[], most: number, onRow: (row: Array<string | null>) => boolean, room: () => Promise<void> | null): Promise<void> {
    const batch = Math.min(most, described.some(({ type }) => LARGE.has(type)) ? BATCH_LARGE : BATCH_ROWS)
    const { resultSet } = await this.connection.execute<Cell[]>(text, Object.fromEntries(values.map((value, index) => [`p${index + 1}`, this.bind(value)])) as never, { resultSet: true, outFormat: this.driver.OUT_FORMAT_ARRAY, fetchArraySize: batch, prefetchRows: batch, fetchTypeHandler: this.fetched as never })
    const read = described.map(cellOf)
    try {
      for (;;) {
        const rows = await resultSet!.getRows(batch)
        for (const row of rows) if (!onRow(row.map((cell, index) => read[index]!(cell)))) return
        if (rows.length < batch) return
        await room()
      }
    } finally {
      await resultSet!.close().catch(() => {})
    }
  }
}

/** A name in a query: in quotes as it stands, and in capitals without them. */
const NAME = String.raw`(?:"[^"]*"|[\p{L}][\p{L}\p{N}_$#]*)`
const partsOf = (written: string): string[] => [...written.matchAll(new RegExp(NAME, 'gu'))].map(([one]) => (one.startsWith('"') ? one.slice(1, -1) : one.toUpperCase()))

function describedFrom({ dbTypeName = '', precision, scale, nullable }: Metadata, name: string): Described {
  const type = dbTypeName.toUpperCase()
  // a sum, or anything else that is calculated, has the precision 0: nobody knows its digits
  const isWhole = type === 'NUMBER' && precision !== 0 && scale !== undefined && scale <= 0 && scale > -127
  const kind: SimpleKind = isWhole ? (precision === 1 && scale === 0 ? 'digit' : 'integer') : (KINDS[type] ?? (AS_TEXT.has(type) ? 'text' : 'binary'))
  return {
    name,
    kind,
    type,
    canBeEmpty: nullable !== false,
    ...(type === 'NUMBER' && scale !== undefined && scale > 0 && { digits: scale }),
    ...(type === 'DATE' && { fraction: 0 }),
    ...(type.startsWith('TIMESTAMP') && { fraction: precision ?? 6 }),
  }
}

/** Makes the text of a value that the driver gives, for a column of the answer. */
function cellOf({ kind, type, digits = 0 }: Described): (cell: Cell) => string | null {
  return (cell) => {
    if (cell === null || cell === undefined) return null
    if (typeof cell === 'number') return String(type === 'BINARY_FLOAT' ? shortest(cell) : cell)
    if (cell === TOO_LONG) throw tooLarge()
    switch (kind) {
      case 'integer': case 'digit': case 'decimal': {
        // Oracle writes ".5", and leaves out the zeros that every number of the column has
        const [whole = '', fraction = ''] = cell.replace(/^(-?)\./, '$10.').split('.')
        return digits > 0 || fraction !== '' ? `${whole}.${fraction.padEnd(digits, '0')}` : whole
      }
      case 'local_moment': return cell.trimStart()
      case 'moment': return `${cell.trimStart()}Z`
      case 'text': case 'json': return cell
      default: return cell
    }
  }
}

const NO_RIGHT = new Set(['ORA-01031', 'ORA-41900', 'ORA-01720', 'ORA-01749'])
const TOO_SLOW = new Set(['NJS-123', 'ORA-01013', 'ORA-00040', 'ORA-03136', 'ORA-03156'])
const LOST = new Set(['NJS-500', 'NJS-501', 'NJS-503', 'NJS-510', 'NJS-511', 'NJS-521', 'NJS-003', 'ORA-00028', 'ORA-01012', 'ORA-01089', 'ORA-01092', 'ORA-02391', 'ORA-02396', 'ORA-03113', 'ORA-03114', 'ORA-03135', 'ORA-12537', 'ORA-12547', 'ORA-12570'])
const DOES_NOT_FIT = new Set(['ORA-01722', 'ORA-01426', 'ORA-01438', 'ORA-01460', 'ORA-01461', 'ORA-06502', 'ORA-12899', 'ORA-01821', 'ORA-01830', 'ORA-01839', 'ORA-01840', 'ORA-01841', 'ORA-01843', 'ORA-01847', 'ORA-01850', 'ORA-01851', 'ORA-01852', 'ORA-01858', 'ORA-01861', 'ORA-01867', 'ORA-01878', 'ORA-01882', 'ORA-01898', 'ORA-61800'])
/** Codes whose words name parts of the query and never a value. */
const ABOUT_THE_TEXT = /^ORA-(?:009\d\d|01427|01747|01748|01762|01785|01789|01790|01791|01799|02000|02070|0304[89]|22848|22849|22998|24344|30483|32031|3203\d|40441|40442|40597|56900)$/

/** The words of the database without its code and without the address of a help page. */
const saidOf = (error: unknown): string => (((error as { message?: string } | null)?.message ?? '').split('\n')[0] ?? '').replace(/^(?:ORA|NJS)-\d+:\s*/, '').replace(/\.$/, '')
const isLost = (error: unknown): boolean => LOST.has(oracleCode(error)) || /^(?:ECONN|EPIPE|ETIMEDOUT|ERR_STREAM)/.test(oracleCode(error))

/** Nothing was asked yet: whatever went wrong, no read has reached the database. `showsOwn`: with a certificate of its own. */
function connectFailure(error: unknown, showsOwn = false): Error {
  if (error instanceof SqlFailure) return error
  const [code, message] = [oracleCode(error), (error as { message?: string } | null)?.message ?? '']
  const own = ownCertificateFailure(message)
  if (own) return own
  // a server that does not know the certificate ends the connection without a word
  if (showsOwn && /NJS-5(?:01|21)/.test(message)) return refused('no_login', 'The database ended the connection when it saw the certificate of the wallet. Its administrator knows from which authority it has to be.')
  const certificate = /\b(?:[A-Z]+_)*(?:CERT|SELF_SIGNED|UNABLE_TO)[A-Z_]*\b/.exec(message)?.[0]
  if (code === 'ORA-01017' || code === 'ORA-01005') return refused('no_login', 'The database did not accept the account of the connection.')
  if (code === 'ORA-28000') return refused('no_login', 'The account of the connection is locked. An administrator has to open it again.')
  if (code === 'ORA-28001' || code === 'ORA-28002') return refused('no_login', 'The password of the account is over. An administrator has to give it a new one.')
  if (code === 'ORA-01045') return refused('no_login', 'The account of the connection may not sign in (it has no right CREATE SESSION).')
  if (code === 'NJS-518' || code === 'NJS-519' || code === 'ORA-12514' || code === 'ORA-12505') return refused('no_login', 'The server knows no service with the name of the database.')
  if (code === 'NJS-138') return refused('too_old', 'This connection needs Oracle 19c or later.')
  if (code === 'NJS-116') return refused('no_login', 'The account has only an old form of its password (10G). An administrator has to set the password again.')
  if (code === 'NJS-533' || /ORA-12660|ORA-12650|native network encryption/i.test(message)) return new SqlFailure('not_sent', 'not_encrypted', 'The database asks for the own encryption of Oracle (native network encryption), which this connection does not know. Let it take TLS.')
  if (/NJS-50[78]/.test(message)) return new SqlFailure('not_sent', 'not_trusted', 'The certificate of the database is not trusted (it is for another machine). Put the certificate of your certificate authority into the settings of the connection.')
  if (certificate !== undefined || /certificate|self.signed/i.test(message)) return new SqlFailure('not_sent', 'not_trusted', `The certificate of the database is not trusted (${certificate ?? 'no authority that is known'}). Put the certificate of your certificate authority into the settings of the connection.`)
  if (code === 'NJS-505' || code === 'NJS-506') return new SqlFailure('not_sent', 'not_encrypted', 'The connection to the database could not be encrypted. The database does not offer TLS at this port, or asks for the certificate of a wallet.')
  if (['ORA-00018', 'ORA-00020', 'ORA-12516', 'ORA-12519', 'ORA-12520', 'ORA-02391', 'NJS-517'].includes(code) && !/ORA-125(?:05|14)/.test(message)) return new SqlFailure('not_sent', 'busy', 'The database takes no new connection at the moment.', true)
  if (['ORA-01033', 'ORA-01034', 'ORA-01089', 'ORA-01090'].includes(code)) return new SqlFailure('not_sent', 'not_reachable', 'The database is starting or stopping at the moment.', true)
  if (code === 'NJS-530' || /ENOTFOUND|EAI_AGAIN/.test(message)) return new SqlFailure('not_sent', 'not_reachable', 'The name of the machine of the database is not known.')
  return new SqlFailure('not_sent', 'not_reachable', `The database could not be reached (${/\bE[A-Z]{5,}\b/.exec(message)?.[0] ?? (/^(?:ORA|NJS)-\d+$/.test(code) && code !== 'NJS-510' ? code : `no answer in ${CONNECT_MS / 1000} seconds`)}).`, true)
}

/** What the readers of the catalogue know an error by. */
const oracleCatalogFailure = (error: unknown): Error => (error instanceof SqlFailure ? new SqlFailed(ORACLE_TIMEOUT, error.message) : oracleFailure(error as Error))

function failureOf(error: unknown): Error {
  if (error instanceof SqlFailure) return error
  const code = oracleCode(error)
  if (error instanceof ConnectionLost || isLost(error)) return connectionLost()
  if (TOO_SLOW.has(code)) return tooSlow()
  if (NO_RIGHT.has(code)) return refused('no_access', 'The account of the connection may not read this table or one of its columns.')
  if (code === 'ORA-00942' || code === 'ORA-04043' || code === 'ORA-00980') return refused('no_table', `The database has no such table, or the account may not read it: ${saidOf(error)}.`)
  if (code === 'ORA-00904') return refused('no_column', `The database has no such column: ${saidOf(error)}.`)
  if (['ORA-01456', 'ORA-14551', 'ORA-14552', 'ORA-16000', 'ORA-14553'].includes(code)) return refused('read_only', 'The query tried to change something. A read can change nothing.')
  if (DOES_NOT_FIT.has(code)) return refused('bad_input', 'A value does not fit the column that it is compared with.')
  if (['ORA-01466', 'ORA-01555', 'ORA-08177', 'ORA-00060', 'ORA-00054', 'ORA-04021', 'ORA-08103', 'ORA-04068'].includes(code)) return new SqlFailure('not_known', 'conflict', 'The database ended the read because of another one.', true)
  if (ABOUT_THE_TEXT.test(code)) return refused('bad_query', `The database cannot run this read: ${saidOf(error)}.`)
  // other errors can hold values in their words
  return refused('failed', `The database could not finish this read (${code || 'unknown'}).`)
}
