/**
 * Asks Snowflake over its SQL API: https://docs.snowflake.com/en/developer-guide/sql-api/index (read on 28 December 2026).
 *
 * Each question is sent with a number of our own, so that one whose answer was lost is found again and does not run twice. It runs without a
 * line that stands open, has a limit of time over there, and carries the area, the agent and the run as its tag.
 */
import { createHash, createPrivateKey, createPublicKey, createSign, randomUUID } from 'node:crypto'
import { changingInSnowflake, snowflakeVersion, type SnowflakeGrant } from '@nexgile/agent-ontology/from-sql'
import { digestOf, Kept } from '../../http/tokens.ts'
import { WAKE_WITHIN_MS } from '../../../contracts/index.ts'
import { saidNumberThere } from '../../../http/number-there.ts'
import { type AccountReport, type Around, type Column, MAX_CHANGE_MS, type ReadLabel, type Session } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { Rows, tooSlow } from '../guard.ts'
import type { Dialect, Made, Place, TableColumn } from '../plain.ts'
import type { DatabaseSecret } from '../secret.ts'
import { MOST_MEGABYTES, MOST_SECONDS, type SettingsOf } from '../settings.ts'
import type { SimpleKind } from '../values.ts'
import type { Words } from '../words.ts'
import { afterSending, beforeAsking, bytesOf, endLater, keptFor, labelText, looked, tooManyBytes, wokenUp } from './asked.ts'
import { shapeOf, strangeAnswer, tooManyRows } from './shape.ts'
import { Caller, LostAnswer, type Said } from './caller.ts'
import { baseOf, byOAuth, trusting } from './service.ts'
import { SaidNo, type Answer, type Sending, type TableAt, type Warehouse, WarehouseSession } from './session.ts'

const TITLE = 'Snowflake'
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const refused = (code: string, message: string) => new SqlFailure('refused', code, message)

const number = (text: string, place: Place): string => {
  const [whole, fraction = ''] = text.replace(/(\.\d*?)0+$/, '$1').split('.') as [string, string?]
  return `cast(${place(fraction === '' ? whole : `${whole}.${fraction}`)} as number(38, ${fraction.length}))`
}
const asText = ({ kind }: TableColumn, name: string): string => (kind === 'text' ? name : `to_varchar(${name})`)

export const snowflakeDialect: Dialect = {
  quoted,
  place: () => '?',
  // a file is not carried here only to be left out
  given: ({ kind }, name) => (kind === 'binary' ? `case when ${name} is null then null else 1 end` : name),
  typed({ kind }, text, place) {
    switch (kind) {
      case 'integer': case 'decimal': return number(text, place)
      case 'float': return `cast(${place(text)} as float)`
      case 'boolean': return `cast(${place(text === '1' || text === 'true' ? 'true' : 'false')} as boolean)`
      case 'date': return `cast(${place(text)} as date)`
      case 'time': return `cast(${place(text)} as time)`
      case 'moment': return `cast(${place(text)} as timestamp_tz(9))`
      default: return `cast(${place(text)} as timestamp_ntz(9))`
    }
  },
  number,
  flag: (value, place) => `cast(${place(String(value))} as boolean)`,
  compared(column, name, sign, text, place) {
    const plain = `${asText(column, name)} ${sign} ${place(text)}`
    // an order of letters of its own can take two letters for one: "é" for "e"
    return sign === '=' && column.collation ? `(${plain} and upper(collate(${name}, '')) = upper(collate(${place(text)}, '')))` : plain
  },
  beginsWith: (column, name, text, place) => `startswith(${asText(column, name)}, ${place(text)})`,
  isEmpty: ({ kind }, name) => (kind === 'text' ? `(${name} is null or ${name} = '')` : `(${name} is null)`),
  sorted: (_, name, isDown) => `${name} ${isDown ? 'desc' : 'asc'} nulls last`,
  limited: (text, rows) => `${text} limit ${rows}`,
}

export const snowflakeWords: Words = {
  skipped: /'(?:[^'\\]|''|\\[\s\S])*'|\$\$[\s\S]*?\$\$|"(?:[^"]|"")*"|\/\*[\s\S]*?\*\/|--[^\n]*|\/\/[^\n]*/g,
  // "insert(" is a function for texts
  changes: /(?<![\w$@.])(insert(?!\s*\()|update|delete|merge|into|call|create|alter|drop|truncate|grant|revoke|execute)(?![\w$])/i,
  begins: /^[\s(]*(?:select|with)\b/i,
  refused: [
    { sign: /\bsystem\$/i, why: 'A function that begins with "system$" can change something in Snowflake. Take it out.' },
    { sign: /->>/, why: 'With "->>" one statement goes on after another one. One read is one query.' },
  ],
  quoted,
}

type Settings = SettingsOf<'snowflake'>

const KINDS: Record<string, SimpleKind> = {
  text: 'text', real: 'float', boolean: 'boolean', date: 'date', time: 'time', timestamp_ntz: 'local_moment', timestamp_ltz: 'moment', timestamp_tz: 'moment', binary: 'binary',
  variant: 'json', object: 'json', array: 'json', map: 'json', vector: 'json', geography: 'json', geometry: 'json',
}

/** `NUMBER(38,2)`, `VARCHAR(20) COLLATE 'de-ci'`, `TIMESTAMP_NTZ(9)`, as DESCRIBE TABLE writes a type. */
export function snowflakeColumn(name: string, said: string, canBeEmpty: boolean): TableColumn {
  const [, base = '', first, second] = /^(\w+)(?:\((\d+)(?:,\s*(\d+))?\))?/.exec(said) ?? []
  const [, collation] = /COLLATE '([^']+)'/i.exec(said) ?? []
  const word = base.toLowerCase()
  const kind: SimpleKind = word === 'number' || word === 'decimal' ? (Number(second ?? 0) === 0 ? 'integer' : 'decimal') : word === 'float' ? 'float' : word === 'varchar' || word === 'char' ? 'text' : (KINDS[word] ?? 'text')
  return { name, kind, type: word, canBeEmpty, ...((kind === 'moment' || kind === 'local_moment') && { fraction: Number(first ?? 9) }), ...(collation !== undefined && { collation, compared: comparedBy(collation) }) }
}

/** `de-ci-ai`, `en-ci-trim`: only what is surely the same. */
const comparedBy = (collation: string): ((text: string) => string) => {
  const marks = collation.toLowerCase().split('-')
  return (text) => (marks.includes('ci') ? [...text].map((letter) => (letter.toUpperCase().length === letter.length ? letter.toUpperCase() : letter)).join('') : text)
}

const DAY_MS = 86_400_000
/** The clock of UTC for seconds with nine digits behind the point: `1719824400.250000000`. */
function clockOf(seconds: string): string {
  const [, minus, whole = '0', fraction = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(seconds) ?? []
  // below zero, the part behind the point counts back
  const isBack = minus === '-' && /[1-9]/.test(fraction)
  const at = new Date((minus === '-' ? -Number(whole) - (isBack ? 1 : 0) : Number(whole)) * 1000)
  const digits = isBack ? String(10n ** BigInt(fraction.length) - BigInt(fraction)).padStart(fraction.length, '0') : fraction
  if (Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1 || at.getUTCFullYear() > 9999) return '0000-00-00 00:00:00'
  return `${at.toISOString().slice(0, 19).replace('T', ' ')}${/[1-9]/.test(digits) ? `.${digits.replace(/0+$/, '')}` : ''}`
}
export function snowflakeCell(type: string): (cell: string) => string {
  switch (type) {
    case 'date': return (cell) => clockOf(`${BigInt(cell) * BigInt(DAY_MS / 1000)}`).slice(0, 10)
    case 'time': return (cell) => clockOf(cell).slice(11)
    case 'timestamp_ntz': return clockOf
    case 'timestamp_ltz': return (cell) => `${clockOf(cell)}Z`
    // the second number is how far the zone is from UTC, and the first one is in UTC already
    case 'timestamp_tz': return (cell) => `${clockOf(cell.split(' ')[0]!)}Z`
    case 'binary': return () => '1'
    default: return (cell) => cell
  }
}

interface RowType { name: string; type: string; scale: number | null }
interface Body {
  code?: string
  message?: string
  sqlState?: string
  statementHandle?: string
  resultSetMetaData?: { numRows: number; rowType: RowType[]; partitionInfo: Array<{ rowCount: number }> }
  data?: Array<Array<string | null>>
}

/** So soon after a question nobody looks whether it is awake. Somebody could have put it to sleep, and the time of a question counts from when it is sent. */
const AWAKE_FOR_MS = 5_000
const ACCOUNT_FOR_MS = 10 * 60_000
const TABLE_FOR_MS = 5 * 60_000
/** For a statement that asks the catalogue alone. */
const OWN_MS = 30_000

export function openSnowflake(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session> {
  const snowflake = new Snowflake(settings, secret, around)
  // the first question shows whether the account is taken
  const own = { zone: settings.time_zone ?? 'UTC', readMs: (settings.most_seconds ?? MOST_SECONDS) * 1000, area: around.area }
  return snowflake.account(signal).then(() => new WarehouseSession(snowflake, own), (error: unknown) => { throw beforeAsking(error) })
}

export class Snowflake implements Warehouse {
  readonly title = TITLE
  readonly dialect = snowflakeDialect
  readonly words = snowflakeWords
  private readonly caller: Caller

  constructor(private readonly settings: Settings, private readonly secret: DatabaseSecret, private readonly around: Around) {
    this.caller = new Caller({ base: baseOf(settings), fetch: trusting(around.fetch, settings), now: around.now, title: TITLE, signIn: signerOf(settings, secret, around), mayPass: ({ status }) => [500, 502, 504].includes(status) })
  }

  async ask(made: Made, sending: Sending, signal: AbortSignal): Promise<Answer> {
    const begin = performance.now()
    const limit = bytesOf(this.settings.most_megabytes ?? MOST_MEGABYTES)
    // it needs no warehouse, so nothing wakes up for a question that is refused
    const statedBytes = SAYS_BYTES.test(made.text) ? await this.stated(made, sending, signal) : null
    if (statedBytes !== null && statedBytes > limit) throw tooManyBytes(TITLE, statedBytes, limit)
    await this.wake(sending, signal).catch((error: unknown) => { throw beforeAsking(error) })
    // what is left when the warehouse had to wake up first
    const leftMs = Math.min(sending.timeoutMs, sending.withinMs - (performance.now() - begin) - 500)
    // after a question that failed nobody believes that it is still awake
    this.around.kept.delete('awake')
    const { handle, ...answer } = await this.run(made, { ...sending, timeoutMs: Math.max(1_000, leftMs) }, signal, true)
    this.around.kept.set('awake', this.now)
    const ms = Math.round(performance.now() - begin)
    return { ...answer, used: { statedBytes, readBytes: sending.isCounted ? await this.readBytes(handle, sending, signal) : null, ms } }
  }

  estimate(made: Made, label: ReadLabel, signal: AbortSignal): Promise<number | null> {
    return this.explained(made, { rows: 10, timeoutMs: OWN_MS, withinMs: OWN_MS, label, isCounted: false }, signal)
  }

  tableAt(name: readonly string[], signal: AbortSignal, isFresh: boolean): Promise<TableAt> {
    return keptFor(this.around.kept, `table ${JSON.stringify(name)}`, { now: this.now, forMs: TABLE_FOR_MS, isFresh }, async () => {
      const { database, schema = 'PUBLIC' } = this.settings
      const whole = [...[database, schema].slice(0, 3 - name.length), ...name]
      // a name without quotes is one in capitals there, and nobody writes them in a package
      const ways = [whole, whole.map((part) => part.toUpperCase())].filter((way, at, all) => all.findIndex((one) => one.join('\0') === way.join('\0')) === at)
      for (const [at, path] of ways.entries()) {
        try {
          const columns = await this.lines(`describe table ${path.map(quoted).join('.')}`, signal)
          return { path, columns: columns.filter((one) => one.kind === 'COLUMN').map((one) => snowflakeColumn(one.name!, one.type!, one['null?'] !== 'N')) }
        } catch (error) {
          if (!(error instanceof SaidNo && error.code === 'no_table') || at === ways.length - 1) throw error
        }
      }
      throw new Error('not reached')
    })
  }

  account(signal: AbortSignal): Promise<AccountReport> {
    return keptFor(this.around.kept, 'account', { now: this.now, forMs: ACCOUNT_FOR_MS }, async () => {
      const { warehouse } = this.settings
      const [who] = await this.lines('select current_version() as "version", current_role() as "role", current_secondary_roles() as "secondary", current_available_roles() as "available"', signal)
      const { state } = await this.warehouse(signal)
      if (state === null) throw refused('no_login', `The warehouse "${warehouse}" is not there, or the role may not use it. An administrator runs "grant usage on warehouse ${warehouse} to role …".`)
      // with "all", the rights of every role of the account hold, and not only those of the one that is named
      const isAll = /"value"\s*:\s*"ALL"/i.test(who!.secondary ?? '')
      const roles = [who!.role!, ...(isAll ? (JSON.parse(who!.available ?? '[]') as string[]) : [])]
      const grants = await this.grantsOf([...new Set(roles)], signal)
      const change = changingInSnowflake(grants)[0]
      const warnings = isAll && roles.length > 1 ? ['The account has several roles, and the rights of all of them hold ("default_secondary_roles"). Give it one role.'] : []
      return { version: snowflakeVersion(who!.version!), refusal: null, canChange: change ?? null, warnings }
    })
  }

  async tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    const { database } = this.settings
    const schema = this.settings.schema ?? (await this.lines(`show schemas in database ${quoted(database)}`, signal)).map(({ name }) => name!).find((name) => name !== 'INFORMATION_SCHEMA')
    if (schema === undefined) return false
    const name = [database, schema, table].map(quoted).join('.')
    try {
      await this.lines(`create table ${name} (n number)`, signal)
    } catch (error) {
      if (error instanceof SaidNo && ['no_access', 'no_table'].includes(error.code)) return false
      throw error
    }
    await this.lines(`drop table ${name}`, signal)
    return true
  }

  async change(statement: string, signal: AbortSignal): Promise<void> {
    await this.run({ text: statement, values: [] }, { rows: 10, timeoutMs: MAX_CHANGE_MS, withinMs: MAX_CHANGE_MS, label: this.nobody, isCounted: false }, signal, true)
  }

  private get nobody(): ReadLabel {
    return { area: this.around.area, agent: null, run: null }
  }

  private get now(): number {
    return this.around.now().getTime()
  }

  /** The roles with those inside of them, and what each one may do. */
  private async grantsOf(roles: string[], signal: AbortSignal): Promise<SnowflakeGrant[]> {
    const grants: SnowflakeGrant[] = []
    const seen = new Set<string>()
    for (const role of roles) {
      if (seen.has(role) || seen.size >= MOST_ROLES) continue
      seen.add(role)
      for (const one of await this.lines(`show grants to role ${quoted(role)}`, signal)) {
        if (one.granted_on === 'ROLE' && one.privilege === 'USAGE') roles.push(one.name!)
        else grants.push({ right: one.privilege!, on: one.granted_on!, name: one.name! })
      }
    }
    return grants
  }

  /** Nothing here needs the warehouse. */
  private async warehouse(signal: AbortSignal): Promise<{ state: string | null }> {
    const { warehouse } = this.settings
    const found = await this.lines(`show warehouses like '${warehouse.replaceAll('\\', '\\\\\\\\').replaceAll("'", "''").replaceAll('_', '\\\\_').replaceAll('%', '\\\\%')}'`, signal)
    return { state: found.find(({ name }) => name === warehouse)?.state ?? null }
  }

  /** The limit of time of a question counts the time in which the warehouse wakes up, so that is done before. */
  private async wake({ withinMs, timeoutMs, label }: Sending, signal: AbortSignal): Promise<void> {
    if (this.now - ((this.around.kept.get('awake') as number | undefined) ?? 0) < AWAKE_FOR_MS) return
    const { state } = await this.warehouse(signal)
    if (state === null || state === 'STARTED') return
    const mayWaitMs = Math.max(1_000, Math.min(WAKE_WITHIN_MS, withinMs - timeoutMs))
    await wokenUp({ title: TITLE, warehouse: this.settings.warehouse, mayWaitMs }, signal, (within) =>
      this.run({ text: 'select count(*) as "n" from table(generator(rowcount => 1))', values: [] }, { rows: 1, timeoutMs: mayWaitMs, withinMs: mayWaitMs, label, isCounted: false }, within, true))
    this.around.kept.set('awake', this.now)
  }

  /** What Snowflake would read, as its plan says it. It needs no warehouse. Null: it does not say it for this question. */
  private async stated(made: Made, sending: Sending, signal: AbortSignal): Promise<number | null> {
    try {
      return await this.explained(made, sending, signal)
    } catch (error) {
      signal.throwIfAborted()
      // the question itself says better what is wrong with it
      if (error instanceof SqlFailure || error instanceof SyntaxError) return null
      throw error
    }
  }

  /** Whoever takes the rows of a question takes none of a statement beside it. */
  private async explained(made: Made, { into: _, ...sending }: Sending, signal: AbortSignal): Promise<number | null> {
    const { rows } = await this.run({ ...made, text: `explain using json ${made.text}` }, { ...sending, rows: 10, timeoutMs: OWN_MS }, signal)
    const plan = JSON.parse(rows[0]?.[0] ?? '{}') as { GlobalStats?: { bytesAssigned?: number } }
    return plan.GlobalStats?.bytesAssigned ?? null
  }

  /** What it has read, for the record. The answer does not wait long for it, and whoever takes the rows of the question does not take this one. */
  private async readBytes(handle: string, { into: _, ...sending }: Sending, signal: AbortSignal): Promise<number | null> {
    try {
      const text = `select query_id, bytes_scanned from table(information_schema.query_history_by_user(result_limit => 1000)) where query_id = '${handle.replace(/[^\w-]/g, '')}'`
      const { rows } = await this.run({ text, values: [] }, { ...sending, rows: 1, timeoutMs: USE_WITHIN_MS }, AbortSignal.any([signal, AbortSignal.timeout(USE_WITHIN_MS)]))
      return rows[0]?.[1] === null || rows[0]?.[1] === undefined ? null : Number(rows[0][1])
    } catch {
      signal.throwIfAborted()
      return null
    }
  }

  /** The answer of a statement of this file, by the names of its columns. */
  private async lines(text: string, signal: AbortSignal): Promise<Array<Record<string, string | null>>> {
    const { columns, rows } = await this.run({ text, values: [] }, { rows: 100_000, timeoutMs: OWN_MS, withinMs: OWN_MS, label: this.nobody, isCounted: false }, signal)
    return rows.map((row) => Object.fromEntries(row.map((cell, at) => [columns[at]!.name, cell])))
  }

  /** Sends one statement and takes its answer. `isLong`: its number comes at once, and then somebody looks again and again, so that it can be ended soon. */
  private async run({ text, values }: Made, { rows: limit, timeoutMs, label, into }: Sending, signal: AbortSignal, isLong = false): Promise<Omit<Answer, 'used'> & { handle: string }> {
    const { database, schema, warehouse, role } = this.settings
    const requestId = randomUUID()
    const body = {
      statement: text,
      timeout: Math.max(1, Math.ceil(timeoutMs / 1000)),
      database, warehouse, ...(schema !== undefined && { schema }), ...(role !== undefined && { role }),
      ...(values.length > 0 && { bindings: Object.fromEntries(values.map((value, at) => [String(at + 1), { type: value.as ?? 'TEXT', value: value.text }])) }),
      parameters: { query_tag: labelText(label), timezone: 'UTC', rows_per_resultset: String(limit + 1), multi_statement_count: '1' },
    }
    const send = (on: AbortSignal, isAsync: boolean, isAgain: boolean) =>
      this.caller.call({ method: 'POST', path: '/api/v2/statements', query: { requestId, ...(isAsync && { async: 'true' }), ...(isAgain && { retry: 'true' }) }, again: { retry: 'true' }, body }, on, true)
    let handle: string | null = null
    try {
      let said = await send(signal, isLong, false)
      handle = (said.body as Body | undefined)?.statementHandle ?? null
      if (said.status === 202) {
        if (handle === null) throw new LostAnswer(TITLE)
        const path = `/api/v2/statements/${handle}`
        said = await looked(async () => {
          const at = await this.caller.call({ method: 'GET', path }, signal, true)
          return at.status === 202 ? null : at
        }, signal)
      }
      if (said.status !== 200) throw failureOf(said, this.settings)
      const answer = (said.body ?? {}) as Body
      const { rowType, partitionInfo, numRows } = answer.resultSetMetaData ?? {}
      if (!Array.isArray(rowType) || !Array.isArray(partitionInfo) || !Number.isSafeInteger(numRows)) throw strangeAnswer(TITLE)
      const columns = rowType.map(columnOf)
      const shaped = shapeOf(TITLE, columns, rowType.map(({ type }) => {
        const made = snowflakeCell(type.toLowerCase())
        return (cell: string | null) => (cell === null ? null : made(cell))
      }))
      const rows = new Rows(limit, into)
      take: for (const [part, { rowCount }] of partitionInfo.entries()) {
        const { data } = part === 0 ? answer : await this.part(handle!, part, rowCount, signal)
        if (data?.length !== rowCount) throw lostPart()
        for (const row of data) if (!rows.add(shaped(row))) break take
        await rows.room
      }
      if (rows.count > numRows!) throw tooManyRows(TITLE, numRows!)
      if (rows.count < Math.min(numRows!, limit + 1)) throw lostPart()
      return { columns, ...rows.answer, handle: handle! }
    } catch (error) {
      // one that has ended takes this without a word
      if (!(error instanceof SaidNo)) endLater(async (late) => {
        // with the same number it is the same question: this only asks how it is called over there
        const known = handle ?? ((await send(late, true, true)).body as Body | undefined)?.statementHandle
        if (known !== undefined) await this.caller.call({ method: 'POST', path: `/api/v2/statements/${known}/cancel`, query: { requestId: randomUUID() }, body: {} }, late, true)
      })
      signal.throwIfAborted()
      if (error instanceof LostAnswer) throw new SqlFailure('not_known', 'connection_lost', `The connection to ${TITLE} ended before the answer came.`)
      throw afterSending(error)
    }
  }

  private async part(handle: string, part: number, rowCount: number, signal: AbortSignal): Promise<Body> {
    for (let attempt = 1; ; attempt++) {
      const said = await this.caller.call({ method: 'GET', path: `/api/v2/statements/${handle}`, query: { partition: String(part) } }, signal, true)
      if (said.status !== 200) throw failureOf(said, this.settings)
      const body = said.body as Body
      if (body.data?.length === rowCount) return body
      if (attempt === 3) throw lostPart()
    }
  }
}

/** Snowflake explains a query, and no statement such as "show". */
const SAYS_BYTES = /^[\s(]*(?:select|with)\b/i
const MOST_ROLES = 100
const USE_WITHIN_MS = 5_000

const lostPart = (): SqlFailure => new SqlFailure('not_known', 'connection_lost', `A part of the answer of ${TITLE} is missing.`)
const columnOf = ({ name, type, scale }: RowType): Column => ({ name, kind: type.toLowerCase() === 'fixed' ? ((scale ?? 0) === 0 ? 'integer' : 'decimal') : (KINDS[type.toLowerCase()] ?? 'text') })

/** The name of the account is the first part of its address, in capitals. */
export const accountIn = ({ account, host }: Pick<Settings, 'account' | 'host'>): string => (account ?? host.split('.')[0]!).toUpperCase().replaceAll('.', '-')

function signerOf(settings: Settings, secret: DatabaseSecret, around: Around): (refused: boolean) => Promise<Record<string, string>> {
  if (settings.sign_in === 'oauth') {
    const { token_url, client_id, scope } = settings
    const token = byOAuth(TITLE, { token_url: token_url!, client_id: client_id!, ...(scope !== undefined && { scope }) }, secret.password, around)
    return async (refused) => ({ authorization: `Bearer ${await token(refused)}`, 'x-snowflake-authorization-token-type': 'OAUTH' })
  }
  const { now, kept } = around
  const signed = (kept.get('signed') as Kept<{ token: string; renewAt: number }> | undefined) ?? new Kept(now)
  kept.set('signed', signed)
  let last: string | null = null
  return async (refused) => {
    const { token } = await signed.of(digestOf(settings.user), () => Promise.resolve().then(() => signedToken(settings, secret, now())), (one) => !refused || one.token !== last)
    last = token
    return { authorization: `Bearer ${token}`, 'x-snowflake-authorization-token-type': 'KEYPAIR_JWT' }
  }
}

const TOKEN_FOR_MS = 55 * 60_000

/** https://docs.snowflake.com/en/developer-guide/sql-api/authenticating */
function signedToken(settings: Settings, { key }: DatabaseSecret, now: Date): { token: string; renewAt: number } {
  try {
    const own = createPrivateKey({ key: key!.pem, ...(key!.password !== undefined && { passphrase: key!.password }) })
    const digest = createHash('sha256').update(createPublicKey(own).export({ type: 'spki', format: 'der' })).digest('base64')
    const name = `${accountIn(settings)}.${settings.user!.toUpperCase()}`
    const begin = Math.floor(now.getTime() / 1000)
    const text = [{ alg: 'RS256', typ: 'JWT' }, { iss: `${name}.SHA256:${digest}`, sub: name, iat: begin, exp: begin + 3_600 }].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.')
    return { token: `${text}.${createSign('RSA-SHA256').update(text).sign(own, 'base64url')}`, renewAt: now.getTime() + TOKEN_FOR_MS }
  } catch {
    // the words of the library can hold a part of the key
    throw new SqlFailure('not_sent', 'bad_connection', 'The private key of the connection cannot be used: it has to be an RSA key as PEM, and "private_key_password" has to open it when it is locked.')
  }
}

const GONE = new Set(['002003', '002043'])
const ABOUT_THE_TEXT = new Set(['001003', '001044', '001104', '002040', '002049', '002140', '002141', '000002', '000005', '000006', '000008', '000905', '000928', '000979', '001007', '001011', '001038', '002016', '002018', '002022', '002025', '002026', '002028', '002076'])
const BAD_VALUE = new Set(['100035', '100037', '100038', '100039', '100040', '100046', '100048', '100058', '100071', '100078', '100096', '100097', '100108'])

function failureOf({ status, body }: Said, { warehouse }: Settings): SqlFailure {
  const { code = `HTTP ${status}`, message = '', statementHandle = '' } = (typeof body === 'object' && body !== null ? body : {}) as Body
  const line = message.replace(/\s+/g, ' ').trim()
  const no = (own: string, words: string, kind: SqlFailure['kind'] = 'refused') => new SaidNo(kind, own, words, code)
  if (status === 401 || code.startsWith('3901') || code.startsWith('3903')) return no('no_login', `${TITLE} did not accept the account of the connection (${code}). Look at the account, the user, the role and the key.`)
  if (status === 403) return no('no_login', `${TITLE} takes no question from this account or from this machine (HTTP 403).`)
  if (code === '000630' || status === 408) return no('timeout', tooSlow().message, 'not_known')
  if (code === '000604') return no('canceled', 'Somebody has ended this question in Snowflake.', 'not_known')
  if (code === '000606') return no('no_login', `The warehouse "${warehouse}" is not there, or the role may not use it.`)
  if (code === '003001') return no('no_access', 'The account of the connection has no right to do this.')
  if (GONE.has(code)) return no('no_table', `The database has no such table, or the account may not read it: ${line}`)
  if (code === '000904') return no('no_column', `The database has no such column: ${line}`)
  if (BAD_VALUE.has(code)) return no('bad_input', 'A value does not fit the column that it is compared with.')
  if (code === '391908') return no('too_large', 'The answer is larger than Snowflake gives in this way. Read fewer rows or fewer columns.')
  if (ABOUT_THE_TEXT.has(code) || /^SQL compilation error/i.test(line)) return no('bad_query', `The database cannot run this read: ${line}`)
  // other errors can hold values in their words. It stands under this number in "Query History", and Snowflake asks for it
  return no('failed', `The database could not finish this read (error ${code}).${/^[\da-f-]{30,40}$/i.test(statementHandle) ? saidNumberThere(statementHandle, '') : ''}`)
}
