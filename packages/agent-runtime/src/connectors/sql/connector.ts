/**
 * The connector for databases (KDL-1, DAT-1): reads from every system of `systems.ts`, live, and changes nothing.
 *
 * What is read stands in the package: a table with its columns and conditions, or a query that a person wrote. Of a model come only values,
 * and they reach the database beside the text. (docs/agents/databases.md)
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { ConnectionLost, SqlFailed, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { KnownReaches } from '@nexgile/agent-ontology/questions'
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { type AskedDatabase, type ConnectionTest, isBusy, notAsked, type TestAsked, WAKE_WITHIN_MS, type JsonObject, type ToolCall, type ToolConnector, type ToolOutcome } from '../../contracts/index.ts'
import { LARGE_BYTES, roomForLarge } from '../../engine/large.ts'
import type { Fetch, MayCall } from '../../http/index.ts'
import type { OldSecret } from '../../secrets/index.ts'
import { withoutSecrets } from '../../secrets/without.ts'
import { dayShareOf } from '../day-share.ts'
import { CallFailure, notNamed, whyNoSettings } from '../failure.ts'
import { type DayBook, type DayCall, SALESFORCE_SAYS, usedOfDay } from '../http/day.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { smallerWords } from '../question-answer.ts'
import { ifUsable, WhichFirst } from '../which-first.ts'
import { answerOf, endingIn, hidingIn, KnownTables, madeFor, type MadeQuestion, unseenIn } from './asked.ts'
import { askOver } from './asking.ts'
import { CHECK_SAYS } from './check-says.ts'
import { type Contents, contentsOf, describedContents, isAskedSystem } from './contents.ts'
import { MAX_PART_MS, MAX_READ_MS, type AccountReport, type Around, type RawAnswer, type ReadRequest, type Session } from './driver.ts'
import { noQueries, onlyFixedReads, SqlFailure } from './failure.ts'
import { lookWith, type DatabaseLook, type DatabaseQuestions } from './look.ts'
import { type AskedOperation, type AskedTable, isAskedOperation } from './operation.ts'
import { partsOf } from './parts.ts'
import { SessionPool } from './pool.ts'
import { behindInWords, operationOf, personOfAsked, questionOf, secondsInWords, type Operation } from './question.ts'
import { shapeRows } from './rows.ts'
import { secretOf, secretsIn, type DatabaseSecret } from './secret.ts'
import { DEFAULT_AT_ONCE, isOfDocuments, SqlSettingsSchema, settingsProblem, type SqlSettings, type SystemName } from './settings.ts'
import { refusalOf, systemOf } from './systems.ts'
import { takesSecret, testConnection } from './test.ts'

export interface SqlConnection {
  /** `SqlSettingsSchema`. */
  settings: JsonObject
  /** The password, or JSON with the parts of a sign-in by certificate (secret.ts). */
  password: string
  /** The one before, which an administrator lets go on for a while. It is tried when the database refuses the new one. */
  old?: OldSecret | null
}

export interface SqlConnectorOptions {
  /**
   * The settings and the password of a connection of an area, or null when there is none. It is asked at each read, so a changed password
   * or address works at once. When it rejects, nothing was sent.
   */
  connectionOf(areaId: string, connection: string): Promise<SqlConnection | null>
  /**
   * How a database knows the person of a call: by their email address. Null when they have none. It is asked at each read. Without it, the
   * call already names the person as the database does.
   */
  addressOf?(areaId: string, person: string): Promise<string | null>
  now?: () => Date
  /** `Network.fetch` of the program, for the systems that are asked over HTTPS. */
  fetch?: Fetch
  /** `OpenNetwork.mayCall` of the program, for the systems that have a line of their own. Without it, every machine is called. */
  mayCall?: MayCall
  /** Counts the calls to a system that takes so many in a day for the whole company, such as Salesforce. */
  days?: DayBook
}

export interface SqlConnector extends ToolConnector {
  /** What the account of a connection may do. For the page of an administrator. */
  inspect(areaId: string, connection: string): Promise<{ ok: true; report: AccountReport } | { ok: false; code: string; message: string }>
  /**
   * The test of a connection, one line for each question: is the server there, is its certificate right, does it take the account, can the
   * account read, and is a write refused. For the page of an administrator, before a connection is kept, and for the command line.
   */
  test(asked: Pick<TestAsked, 'areaId' | 'connection' | 'byItself'>): Promise<ConnectionTest>
  /** The same with settings and a secret that a page has not saved yet. Nothing of them stays. */
  tryOut(asked: { areaId: string; name: string; settings: JsonObject; secret: string }): Promise<ConnectionTest>
  /** For the watch: what the database says now about the tables, columns and queries that entries of the map rest on. No row is read. */
  look(areaId: string, connection: string, questions: DatabaseQuestions, signal?: AbortSignal): Promise<DatabaseLook>
  /**
   * What the database says about itself, and the questions of the checks of the map: for the drafts of an area for tests. Its questions share
   * the connections of the reads. They throw `ConnectionLost` and `SqlFailed`. Rejects with a `SqlFailure` when the settings are not right.
   */
  catalogue(areaId: string, connection: string, signal?: AbortSignal): Promise<ConnectedCatalogue>
  /**
   * Whether the database answers and takes the account now, over a connection of the reads. Null: nobody can say it at this moment, because all of them are
   * in use, or because a question would wake up a warehouse, which costs money.
   */
  answers(areaId: string, connection: string, signal: AbortSignal): Promise<{ ok: true } | { ok: false; code: string } | null>
  /** The names of its tables and columns with their keys, for a list that is kept (CMP-3). No row is read. Rejects as `catalogue` does. */
  contents(areaId: string, connection: string, signal: AbortSignal): Promise<Pick<Contents, 'tables' | 'isCut' | 'hasKeys'>>
  /** Ends all connections. Reads that run end first. */
  close(): void
}

export type ConnectedCatalogue = Pick<OpenedDatabase, 'reader' | 'rows'> & {
  system: SystemName
  /** Such as `PostgreSQL`. */
  title: string
  /** By which clock the database writes times without a zone. Null: the settings do not say it. */
  zone: string | null
}

/** The first try and two more. */
const TRIES = 3
const WAIT_MS = 150
/** A look at a database with thousands of tables. Each question of it has the time of a read. */
const LOOK_MS = 120_000
/** Something in the text of a query is not there any more, or is of another sort. */
const GONE = new Set(['no_table', 'no_column', 'bad_query'])
const TOO_MUCH = new Set(['timeout', 'too_expensive', 'too_much'])
/** One question of a draft, and what a table is like for a question of a model. */
const QUESTION_MS = 15_000
const WAY_MS = 10_000
/** So long at the most somebody waits for the sentence up to when a table goes. A warehouse needs a second for the smallest question. */
const SMALL_MS = 2_000
const SMALL_IN_CLOUD_MS = 10_000
const SMALL_WAIT_MS = 500
/** Of one database, in a list that is kept. */
const MOST_TOLD = { mostTables: 10_000, mostColumns: 1_000 }

/** The settings and the secret of a connection, read and found right. `secrets`: what must stand in no message. */
interface Usable {
  settings: SqlSettings
  secret: DatabaseSecret
  secrets: string[]
  old: { secret: DatabaseSecret; from: OldSecret; key: string } | null
}

class OverError extends Error {
  constructor(readonly code: 'timeout' | 'canceled') {
    super(code)
  }
}

export function createSqlConnector({ connectionOf, addressOf, now = () => new Date(), fetch = (input, init) => globalThis.fetch(input, init), mayCall = () => true, days }: SqlConnectorOptions): SqlConnector {
  const pools = new Map<string, { digest: string; pool: SessionPool; tables: KnownTables; reaches: KnownReaches; signedOut: () => void }>()
  const whichFirst = new WhichFirst(now)
  /** Who asks while a test runs gets its answer too: an account with a wrong password is locked after a few tries. */
  const tests = new Map<string, Promise<ConnectionTest>>()

  /** A session belongs to whoever asks at the moment, and its calls to that run. */
  const whoAsks = new AsyncLocalStorage<Pick<DayCall, 'runId' | 'isNeeded'>>()
  const NOBODY: Pick<DayCall, 'runId' | 'isNeeded'> = { runId: null, isNeeded: false }
  /** What a person tries with a button always goes, and is counted. */
  const byPerson = <T>(work: () => Promise<T>): Promise<T> => whoAsks.run({ runId: null, isNeeded: true }, work)

  function aroundOf(areaId: string, connection: string, settings: SqlSettings): Around {
    const share = days ? dayShareOf({ kind: 'sql', settings }) : null
    return {
      fetch, now, kept: new Map(), area: areaId,
      ...(days && share && {
        day: {
          begin: () => days.begin({ areaId, connection, ...(whoAsks.getStore() ?? NOBODY) }, share).catch((error: unknown) => {
            throw error instanceof CallFailure && error.kind === 'not_sent' ? new SqlFailure('not_sent', error.code, error.message) : error
          }),
          said(headers) {
            const use = settings.system === 'salesforce' ? usedOfDay(SALESFORCE_SAYS, headers) : null
            if (use) days.said({ areaId, connection }, use)
          },
        },
      }),
    }
  }

  async function settingsOf(areaId: string, name: string): Promise<Usable> {
    let connection: SqlConnection | null
    try {
      connection = await connectionOf(areaId, name)
    } catch (error) {
      const { code, message, mayPass } = whyNoSettings(error, name, 'The settings or the password')
      throw new SqlFailure('not_sent', code, message, mayPass)
    }
    if (!connection) throw new SqlFailure('not_sent', 'no_connection', `The area has no connection "${name}".`)
    return usable(name, connection)
  }

  function usable(name: string, connection: SqlConnection): Usable {
    const problem = settingsProblem(connection.settings)
    if (problem !== null) throw new SqlFailure('not_sent', 'bad_connection', `The settings of the connection "${name}" are not right. ${problem}`)
    const settings = SqlSettingsSchema.parse(connection.settings)
    const system = systemOf(settings)
    // what is asked over HTTPS goes by `fetch`, which looks itself
    if (!system.addressOf && !mayCall(settings.host!, system.portOf(settings))) {
      const { code, message } = notNamed(settings.host!, `the database of the connection "${name}"`)
      throw new SqlFailure('not_sent', code, message)
    }
    const secret = secretOf(settings, connection.password)
    const { old: from } = connection
    const before = from ? ifUsable(() => secretOf(settings, from.value)) : null
    const old = from && before ? { secret: before, from, key: WhichFirst.keyOf(name, connection.password, from) } : null
    return { settings, secret, secrets: [...secretsIn(connection.password, secret), ...(old ? secretsIn(old.from.value, old.secret) : [])], old }
  }

  /** `signedOut`: a session that is open was refused, so nothing that is known of the account holds any more. */
  async function poolOf(areaId: string, name: string, isForCheck = false): Promise<{ pool: SessionPool; tables: KnownTables; reaches: KnownReaches; settings: SqlSettings; secrets: string[]; hasOld: boolean; signedOut: () => void }> {
    const { settings, secret, secrets, old } = await settingsOf(areaId, name)
    // an agent never gets a connection whose rights only the check has overlooked
    const key = JSON.stringify([areaId, name, isForCheck])
    const digest = createHash('sha256').update(JSON.stringify([settings, secret, old?.secret ?? null])).digest('hex')
    const before = pools.get(key)
    if (before?.digest === digest) return { pool: before.pool, tables: before.tables, reaches: before.reaches, settings, secrets, hasOld: old !== null, signedOut: before.signedOut }
    // what a system keeps for a while, such as a token, belongs to one of the two secrets
    const [around, aroundOld] = [aroundOf(areaId, name, settings), aroundOf(areaId, name, settings)]
    const open = (isOld: boolean, signal: AbortSignal) => {
      const [own, its] = isOld && old ? [old.secret, aroundOld] : [secret, around]
      return isForCheck ? systemOf(settings).open(settings, own, signal, its) : openChecked(settings, own, signal, its)
    }
    const signedOut = () => [around, aroundOld].forEach(({ kept }) => kept.clear())
    const pool = new SessionPool(settings.at_once ?? DEFAULT_AT_ONCE, async (signal) => {
      if (!old) return open(false, signal)
      const isOldFirst = whichFirst.isOld(old.key)
      try {
        return await open(isOldFirst, signal)
      } catch (error) {
        if (!(error instanceof SqlFailure) || error.code !== 'no_login') throw error
        whichFirst.refused(old.key, isOldFirst ? 'old' : 'new', old.from)
        return open(!isOldFirst, signal)
      }
    })
    const [tables, reaches] = [new KnownTables(now), new KnownReaches(now)]
    pools.set(key, { digest, pool, tables, reaches, signedOut })
    before?.pool.close()
    return { pool, tables, reaches, settings, secrets, hasOld: old !== null, signedOut }
  }

  /** Reads the catalogue over the connections of the reads. */
  const asksOver = ({ pool, settings, secrets }: Pick<Awaited<ReturnType<typeof poolOf>>, 'pool' | 'settings' | 'secrets'>, signal?: AbortSignal) => {
    const { inCloud, title } = systemOf(settings)
    return askOver(pool, { connections: settings.at_once ?? DEFAULT_AT_ONCE, timeoutMs: QUESTION_MS, waitMs: inCloud ? WAKE_WITHIN_MS : WAY_MS, title, secrets, ...(signal && { signal }) })
  }

  /** The query of this database for a question that a model asks. */
  async function madeOf(asks: AskedOperation, name: string, found: Awaited<ReturnType<typeof poolOf>>, isPlain: boolean, signal: AbortSignal): Promise<MadeQuestion & { isKept: boolean; described: ReadonlyMap<string, TableDescription>; notes(said: RawAnswer['hides']): string[] }> {
    const { tables, unseen, isKept } = await untilOver(found.tables.of(asks.tables, () => systemOf(found.settings).reader(asksOver(found, signal), name)), signal)
    const made = madeFor(asks, tables, found.settings, isPlain)
    return { ...made, isKept, described: tables, notes: (said) => [...hidingIn(asks, tables, said), ...unseenIn(asks, unseen), ...made.takesForGranted] }
  }

  /** A question beside the one that was asked, for a sentence of its answer. It never takes long, and waits for no connection that others need. Rejects when the database does not say it in time. */
  async function askSmall(
    question: CheckedQuestion, { part: _, ...asks }: AskedOperation, described: ReadonlyMap<string, TableDescription>, { pool, settings }: Pick<Awaited<ReturnType<typeof poolOf>>, 'pool' | 'settings'>,
    { person, label, endsAt }: Pick<ReadRequest, 'person' | 'label'> & { endsAt: number }, signal: AbortSignal,
  ): Promise<Array<Array<string | null>>> {
    const made = madeFor({ ...asks, asks: question, limit: question.limit }, described, settings)
    const timeoutMs = Math.floor(Math.min(systemOf(settings).inCloud ? SMALL_IN_CLOUD_MS : SMALL_MS, (endsAt - performance.now()) / 2))
    if (timeoutMs < 1) throw new SqlFailure('not_sent', 'timeout', 'There is no time left for it.')
    const { rows } = await pool.use(signal, (session) => made.pipeline
      ? asking(session).askDocuments({ question: made.pipeline, limit: made.limit, mostBytes: made.allowed.mostBytes, timeoutMs, label }, signal)
      : session.read({ question: made.question, person, limit: made.limit, ...(made.allowed && { allowed: made.allowed }), timeoutMs, withinMs: timeoutMs, label }, signal), SMALL_WAIT_MS)
    return made.lines(rows)
  }

  async function inWordsOfDatabase(call: ToolCall): Promise<string | null> {
    if (call.forPerson === null || call.isForCheck || !addressOf) return call.forPerson
    const address = await addressOf(call.areaId, call.forPerson)
    if (address === null) throw new SqlFailure('refused', 'no_address', 'A database knows a person by the email address, and the sign-in service gives none for this person, or does not say that it is verified.')
    return address
  }

  const read = (call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> => whoAsks.run({ runId: call.from?.runId ?? null, isNeeded: call.isNeeded === true }, () => readNow(call, signal))
  async function readNow(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
    const asks = isAskedOperation(call.operation) ? (call.operation as unknown as AskedOperation) : null
    const operation = asks ? null : operationOf(call.operation)
    const schema = outputSchemaOf(call.outputSchema)
    const over = new AbortController()
    const begin = performance.now()
    let withinMs = call.timeoutMs
    const endAt = (end: number) => setTimeout(() => over.abort(new OverError('timeout')), end - performance.now())
    let timer = endAt(begin + withinMs)
    const cancel = () => over.abort(new OverError('canceled'))
    if (signal?.aborted) cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    let secrets: string[] = []
    /** Whether a read has left for the database. */
    let hasLeft = false
    /** Of a part of a question: whether somebody has rows of it already. */
    let hasGiven = false
    /** The query of a question, when it has gone to the database. */
    const sent: { asked?: AskedDatabase } = {}
    try {
      over.signal.throwIfAborted()
      const forPerson = await untilOver(inWordsOfDatabase(call), over.signal)
      const written = operation && questionOf(operation, { input: call.input, forPerson, person: call.person })
      const person = written ? written.person : personOfAsked(asks!, forPerson)
      const found = await untilOver(poolOf(call.areaId, call.connection, call.isForCheck), over.signal)
      secrets = found.secrets
      // before anything is asked: nobody has to wait for a no
      if (isOfDocuments(found.settings) && operation && !('columns' in operation)) throw noQueries(systemOf(found.settings).title)
      if (asks && found.settings.system === 'dynamodb') throw onlyFixedReads(systemOf(found.settings).title)
      const { most_rows: mostRows } = found.settings
      const { limit } = operation ?? asks!
      // a question of a model gets fewer lines then, and says that there are more
      if (operation && mostRows !== undefined && limit > mostRows) throw new SqlFailure('refused', 'too_many_rows', `This read asks for up to ${limit.toLocaleString('en-US')} rows, and the connection allows ${mostRows.toLocaleString('en-US')} for one question. It was not asked. Write a smaller "limit" into the read, or let an administrator raise "most_rows".`)
      const { inCloud } = systemOf(found.settings)
      if (inCloud) {
        withinMs += call.wakeMs ?? 0
        clearTimeout(timer)
        timer = endAt(begin + withinMs)
      }
      const end = begin + withinMs
      const readMs = inCloud?.readMs(found.settings) ?? (asks?.part ? MAX_PART_MS : MAX_READ_MS)
      const label = { area: call.areaId, agent: call.from?.agentId ?? null, run: call.from?.runId ?? null }
      let isPlain = false
      for (let attempt = 1; ; attempt++) {
        const at = now()
        let isIn = false
        let made: Awaited<ReturnType<typeof madeOf>> | null = null
        try {
          made = asks && (await madeOf(asks, call.connection, found, isPlain, over.signal))
          const question = made ? made.question : written!.question
          const isWholeTo = made?.early?.isWholeTo ?? null
          const give = (rows: RawAnswer['rows']) => { hasGiven = true; return call.rowsInto!.take(made!.lines(rows)) }
          // the faster way can leave rows out, and then the question is asked once more. So its rows, which are no more than an answer may have, wait here until it is known that they are all
          const held: Array<RawAnswer['rows']> = []
          const into = asks?.part && { mostBytes: call.rowsInto!.mostBytes, take: isWholeTo === null ? give : (rows: RawAnswer['rows']) => void held.push(rows) }
          const most = made ? { limit: made.limit, ...(made.question && made.allowed && { allowed: made.allowed }) } : { limit }
          let began = 0
          const answer = await found.pool.use(over.signal, (session) => {
            hasLeft = isIn = true
            began = performance.now()
            if (made) sent.asked = made.asked
            const leftMs = Math.max(1, Math.floor(end - performance.now()))
            // an index gives the first rows at once. Where nearly no row fits, it is the long way, and there has to be time for the other one
            const timeoutMs = Math.ceil(Math.min(readMs, leftMs, call.timeoutMs) / (made?.early && made.question ? 2 : 1))
            if (made?.pipeline) return asking(session).askDocuments({ question: made.pipeline, limit: made.limit, mostBytes: made.allowed.mostBytes, timeoutMs, label, ...(into && { into }) }, over.signal)
            // the time in which a warehouse wakes up is on top of the time of the question, and never a part of it
            return session.read({ question: question!, person, ...most, timeoutMs, withinMs: leftMs, label, ...(into && { into }) }, over.signal)
            // as in "Deadline": who comes to its turn late has no time left for the answer
          }, Math.max(0, end - performance.now() - withinMs / 2), call.from?.runId)
          if (isWholeTo !== null && !answer.more && (answer.used?.documents ?? Infinity) > isWholeTo) {
            isPlain = true
            continue
          }
          // who asked in plain language wants to know what it took, also from a database that says nothing about it
          const used = answer.used ?? (made && { statedBytes: null, readBytes: null, ms: Math.round(performance.now() - began) })
          if (sizeOf(answer.rows) >= LARGE_BYTES) roomForLarge()
          if (made && asks!.part) {
            if (answer.more && !(asks!.part.isFirstRows && made.limit === asks!.asks.limit)) throw new SqlFailure('refused', 'too_many_rows', `One question of this connection gives up to ${made.limit.toLocaleString('en-US')} rows, and there are more.`)
            for (const rows of held) await give(rows)
            // a question to documents about no document at all can have a line too
            const last = hasGiven ? [] : made.lines([])
            if (last.length > 0) await call.rowsInto!.take(last)
          }
          const said = made && !asks!.part ? answerOf(asks!, made, answer) : null
          const { output, notes } = made ? { output: said && fitted(schema, said.output, 'the database'), notes: [...asks!.asks.notes, ...made.notes(answer.hides)] } : shapeRows(answer, schema, { name: found.settings.time_zone ?? 'UTC', isGiven: found.settings.time_zone !== undefined })
          const upTo = made && !call.isForCheck ? await endingIn(asks!, found.reaches, (small) => askSmall(small, asks!, made!.described, found, { person, label, endsAt: end }, over.signal)) : []
          return { kind: 'done', output, at: at.toISOString(), version: null, more: said?.more ?? answer.more, notes: [...notesAbout(operation ?? asks!, answer), ...notes, ...upTo], ...(used && { used }), ...sent }
        } catch (error) {
          if (!(error instanceof SqlFailure)) throw error
          // it was refused before it ran, or never arrived
          if (error.kind === 'not_sent' || error.code === 'too_expensive') delete sent.asked
          // whoever puts the rows together has some of them, and they cannot be taken back
          if (attempt === TRIES || hasGiven) throw error
          // the faster way needs more memory than the database gives to one step, or goes through very many rows before it finds enough of them
          if (made?.early && (error.code === 'too_much' || (made.question && error.code === 'timeout'))) {
            isPlain = true
            continue
          }
          // a column has another name or another sort since the database was asked what the table is like
          if (made?.isKept && GONE.has(error.code)) {
            found.tables.forget(asks!.tables)
            continue
          }
          // the warehouse takes the secret of this session no more. The next session begins with whichever of the two it takes now
          if (isIn && error.code === 'no_login') {
            found.signedOut()
            if (found.hasOld) continue
          }
          if (!error.mayPass) throw error
          await pause(WAIT_MS * attempt ** 2, over.signal)
        }
      }
    } catch (error) {
      // of a part nobody knows here what would make the whole question smaller
      const smaller = asks && !asks.part ? ` ${smallerWords(asks.asks)}` : ''
      if (error instanceof SqlFailure) return { kind: error.kind, code: error.code, message: `${withoutSecrets(error.message, secrets)}${TOO_MUCH.has(error.code) ? smaller : ''}`, ...sent }
      if (!(error instanceof OverError)) throw error
      if (error.code === 'canceled') return { kind: 'not_known', code: 'canceled', message: 'The read was canceled.', ...sent }
      const message = `The database did not answer within ${withinMs >= 1000 ? `${Math.round(withinMs / 1000)} seconds` : `${withinMs} milliseconds`}.`
      return hasLeft ? { kind: 'not_known', code: 'timeout', message: `${message}${smaller}`, ...sent } : { kind: 'not_sent', code: 'timeout', message }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  }

  async function test(areaId: string, name: string, find: () => Usable | Promise<Usable>, mayWrite: boolean): Promise<ConnectionTest> {
    try {
      const { settings, secret, secrets, old } = await find()
      const around = () => aroundOf(areaId, name, settings)
      const result = await testConnection(settings, secret, around(), { old: old && (async () => ({ works: await takesSecret(settings, old.secret, around()), until: old.from.until ?? null })), mayWrite })
      const { message } = result
      return { ...result, ...(message !== undefined && { message: withoutSecrets(message, secrets) }), steps: result.steps.map((step) => ({ ...step, message: withoutSecrets(step.message, secrets) })) }
    } catch (error) {
      if (error instanceof SqlFailure) return notAsked(error)
      throw error
    }
  }

  return {
    kind: 'sql',
    read,
    async forParts({ areaId, connection, timeoutMs, wakeMs = 0, tables }, outer) {
      let secrets: string[] = []
      const over = new AbortController()
      let timer = setTimeout(() => over.abort(new OverError('timeout')), timeoutMs)
      const cancel = () => over.abort(new OverError('canceled'))
      if (outer?.aborted) cancel()
      outer?.addEventListener('abort', cancel, { once: true })
      try {
        over.signal.throwIfAborted()
        const found = await untilOver(poolOf(areaId, connection), over.signal)
        secrets = found.secrets
        const { inCloud, title } = systemOf(found.settings)
        if (found.settings.system === 'dynamodb') throw onlyFixedReads(title)
        if (inCloud) {
          clearTimeout(timer)
          timer = setTimeout(() => over.abort(new OverError('timeout')), timeoutMs + wakeMs)
        }
        const { tables: described } = await untilOver(found.tables.of(tables as unknown as readonly AskedTable[], () => systemOf(found.settings).reader(asksOver(found, over.signal), connection)), over.signal)
        return { ...partsOf(found.settings), rows: new Map([...described].map(([id, { rows }]) => [id, rows.count])) }
      } catch (error) {
        if (error instanceof SqlFailure) return { kind: error.kind, code: error.code, message: withoutSecrets(error.message, secrets) }
        if (!(error instanceof OverError)) throw error
        return { kind: 'not_known', code: error.code, message: error.code === 'canceled' ? 'The read was canceled.' : 'The database did not say in time what its tables are like.' }
      } finally {
        clearTimeout(timer)
        outer?.removeEventListener('abort', cancel)
      }
    },
    write(call) {
      if (!isAskedOperation(call.operation)) operationOf(call.operation)
      return Promise.resolve({ kind: 'refused', code: 'read_only', message: 'A database is only read. Changes go through the system that owns the data.' })
    },
    inspect: (areaId, name) => byPerson(async () => {
      const signal = AbortSignal.timeout(10_000)
      try {
        const { settings, secret } = await settingsOf(areaId, name)
        const session = await systemOf(settings).open(settings, secret, signal, aroundOf(areaId, name, settings))
        try {
          const found = await session.inspect(signal)
          const report = { ...found, refusal: refusalOf(settings, found) }
          return { ok: true, report: settings.tls === 'off' ? { ...report, warnings: [...report.warnings, CHECK_SAYS.notEncrypted] } : report }
        } finally {
          session.destroy()
        }
      } catch (error) {
        if (error instanceof SqlFailure) return { ok: false, code: error.code, message: error.message }
        if (signal.aborted) return { ok: false, code: 'timeout', message: 'The database did not answer within 10 seconds.' }
        throw error
      }
    }),
    test({ areaId, connection: name, byItself = false }) {
      const key = JSON.stringify([areaId, name, byItself])
      const ask = () => test(areaId, name, () => settingsOf(areaId, name), !byItself)
      const running = tests.get(key) ?? (byItself ? ask() : byPerson(ask)).finally(() => tests.delete(key))
      tests.set(key, running)
      return running
    },
    tryOut: ({ areaId, name, settings, secret }) => byPerson(() => test(areaId, name, () => usable(name, { settings, password: secret }), true)),
    async look(areaId, name, questions, outer) {
      const time = AbortSignal.timeout(LOOK_MS)
      const signal = outer ? AbortSignal.any([outer, time]) : time
      let secrets: string[] = []
      try {
        const found = await untilOver(poolOf(areaId, name), signal)
        secrets = found.secrets
        return { ok: true, ...(await found.pool.use(signal, (session) => lookWith(session, systemOf(found.settings), name, questions, signal))) }
      } catch (error) {
        if (outer?.aborted) return { ok: false, code: 'canceled', message: 'The look was canceled.' }
        if (time.aborted) return { ok: false, code: 'timeout', message: `The database did not say what is in it within ${LOOK_MS / 60_000} minutes.` }
        if (error instanceof SqlFailure) return { ok: false, code: error.code, message: withoutSecrets(error.message, secrets) }
        // of the readers of the catalogue
        if (error instanceof SqlFailed) return { ok: false, code: 'failed', message: `The database could not say what is in it (code ${error.code}).` }
        if (error instanceof ConnectionLost) return { ok: false, code: 'connection_lost', message: error.message }
        throw error
      }
    },
    async catalogue(areaId, name, signal) {
      const found = await poolOf(areaId, name)
      const { settings } = found
      const system = systemOf(settings)
      const connection = asksOver(found, signal)
      return { system: settings.system, title: system.title, zone: settings.time_zone ?? null, reader: system.reader(connection, name), rows: system.rows(connection) }
    },
    async answers(areaId, name, signal) {
      try {
        const found = await poolOf(areaId, name)
        if (systemOf(found.settings).inCloud) return null
        await found.pool.use(signal, (session) => session.inspect(signal), 0)
        return { ok: true }
      } catch (error) {
        if (error instanceof SqlFailure) return isBusy(error.code) ? null : { ok: false, code: error.code }
        if (signal.aborted) return { ok: false, code: 'timeout' }
        throw error
      }
    },
    async contents(areaId, name, signal) {
      const found = await poolOf(areaId, name)
      const { system } = found.settings
      const connection = asksOver(found, signal)
      return isAskedSystem(system) ? contentsOf(system, connection, MOST_TOLD) : describedContents(systemOf(found.settings).reader(connection, name), signal)
    },
    close() {
      for (const { pool } of pools.values()) pool.close()
      pools.clear()
    },
  }
}

/** A connection whose account is no danger: for one that may do everything, no rule of the database holds. */
async function openChecked(settings: SqlSettings, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session> {
  const session = await systemOf(settings).open(settings, secret, signal, around)
  try {
    const refusal = refusalOf(settings, await session.inspect(signal))
    if (refusal !== null) throw new SqlFailure('refused', 'too_many_rights', refusal)
    return session
  } catch (error) {
    session.destroy()
    throw error
  }
}

function asking(session: Session): Session & Required<Pick<Session, 'askDocuments'>> {
  if (!session.askDocuments) throw new Error('A pipeline goes to a database of documents, and this is none.')
  return session as Session & Required<Pick<Session, 'askDocuments'>>
}

/** What a reader has to know about where the rows come from. */
export function notesAbout(operation: Operation | AskedOperation, { behindSeconds, more, hides }: Pick<RawAnswer, 'behindSeconds' | 'more' | 'hides'>): string[] {
  const notes: string[] = []
  // what the database measures now is better than what the package says in general
  if (typeof behindSeconds === 'number') notes.push(behindSeconds > 0 ? `The database is a copy and can be ${secondsInWords(behindSeconds)} behind.` : 'The database is a copy and is not behind.')
  else {
    if (behindSeconds === 'unknown') notes.push('The database is a copy and cannot tell how far it is behind.')
    if (operation.behind !== undefined) notes.push(`The database is a copy, and what stands in it can be ${behindInWords(operation.behind)} old.`)
  }
  if (more && 'columns' in operation && !operation.order) notes.push(`There are more rows than the ${operation.limit} that are asked for. The read names no order, so these are any of them.`)
  // a question of a model says it itself, with the names of the map (`hidingIn`)
  if (hides && !('asks' in operation)) {
    if (hides.rows) notes.push('The database has rules for rows, and gives this connection only those that they let through.')
    if (hides.values) notes.push('The database hides a value from this connection (a mask), and something else stands in its place. It does not say which. Do not take a number or a day of it for the real one.')
  }
  return notes
}

async function untilOver<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const over = Promise.withResolvers<never>()
  const stop = () => over.reject(signal.reason as Error)
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([work, over.promise])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => {
  let timer: ReturnType<typeof setTimeout>
  return untilOver(new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) }), signal).finally(() => clearTimeout(timer))
}

const sizeOf = (rows: ReadonlyArray<ReadonlyArray<string | null>>): number => rows.reduce((sum, row) => row.reduce((all, cell) => all + (cell?.length ?? 0), sum), 0)
