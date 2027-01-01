/**
 * WIS-4 (#2366): one question to a database of the organisation, whoever brings it: a chat (runner-routes.ts) or a page (handlers.ts). There is no other way
 * to a warehouse than this one.
 *
 * 1. The person may ask, and the connection is open for them, checked, and not paused.
 * 2. The statement is read by a parser of this SQL and written anew (statement/check.ts). It only reads, touches only what may be seen, and hidden columns are
 *    left out or shown in part before anything else in it can look at them.
 * 3. The warehouse says how much it would read. Above the limit of a question or of the person's day it is not asked.
 * 4. The question stands in the record before the warehouse gets it, so that what is asked counts even when this program is stopped.
 * 5. The warehouse is asked, with limits of its own for time, bytes and rows, over an account that can only read.
 * 6. Before the rows are given, it is looked again whether the person may still have them and nothing was hidden meanwhile.
 *
 * A question that is not asked stands in the record too, with the reason. The rows are never kept. Neither the statement nor a value goes into a log.
 */
import { createHash } from 'node:crypto'
import { SqlFailure, type RawAnswer } from '@nexgile/agent-runtime/connectors/sql/alone'
import { ConnectionLost } from '@nexgile/agent-ontology/from-sql'
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import { bytesInWords } from '@nexgile/shared/databases'
import type { DataEstimate, DataPrice, DataReason, DataRows } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { beginCheck } from './check.ts'
import { type DataEnv, openPlace } from './env.ts'
import { MayWrite, WAKE_MS } from './sessions.ts'
import { checkStatement, type Shows, StatementRefused } from './statement/check.ts'
import * as store from './store.ts'

export interface Asking {
  orgId: string
  connectionId: string
  /** Made by whoever asks, so that a question that is sent twice is asked once. */
  questionId: string
  userId: string
  /** The person looks after the connections. */
  manages: boolean
  workspaceId: string | null
  sessionId: string | null
  /** For a chat: whether the person is still in its workspace. */
  isHere?: (tx: OrgTx) => Promise<boolean>
  title: string
  statement: string
  /** What the record of questions has of it, where the statement holds values that do not belong there (company-map/across/source.ts). Without it, the statement itself. */
  recorded?: string
  /** So many milliseconds it waits for a place while other questions of this person run. Without it, it says at once that there are too many. */
  waitsForPlaceMs?: number
}
export interface Asked {
  question: store.QuestionRow
  answer: DataRows | null
}

/** Questions of one person at one connection at the same time. */
export const PERSON_AT_ONCE = 3
/** For the estimate alone. */
const ESTIMATE_MS = 30_000
/** So long an answer waits for the database of the platform. */
const AWAY_MS = 45_000

const CHANGED = 'The connection or your right to ask it was changed while the question ran, so its rows are not given.'

const TERABYTE = 1e12
const HOUR_MS = 3600_000
export const usdOf = ({ perTerabyte, perHour }: DataPrice, bytes: number | null, ms: number | null): number | null => {
  const parts = [perTerabyte === null || bytes === null ? null : (perTerabyte * bytes) / TERABYTE, perHour === null || ms === null ? null : (perHour * ms) / HOUR_MS].filter((part) => part !== null)
  return parts.length === 0 ? null : Math.round(parts.reduce((sum, part) => sum + part, 0) * 1e6) / 1e6
}

/** Why a question got no answer, for whoever asked. */
class NoAnswer extends Error {
  constructor(
    readonly state: 'refused' | 'over_limit' | 'failed' | 'stopped',
    readonly reason: DataReason,
    message: string,
    readonly statedBytes: number | null = null,
  ) {
    super(message)
  }
}

/** What the library says, in the words of the record. */
const REASONS: Readonly<Record<string, DataReason>> = {
  no_login: 'sign_in', bad_connection: 'sign_in', no_access: 'no_right', no_table: 'no_table', no_column: 'no_column', too_expensive: 'bytes', timeout: 'time', too_large: 'too_large',
  too_many_calls: 'too_many_at_once', busy: 'not_reachable', not_reachable: 'not_reachable', not_trusted: 'not_reachable', not_encrypted: 'not_reachable', no_connection: 'not_reachable', closed: 'stopped', connection_lost: 'connection_lost', canceled: 'stopped',
}
/** The numbers that the systems have for a division by zero. The library passes on no words of a server, and this one is worth some of ours. */
const BY_ZERO = /\((?:code 22012|error (?:8134|1365|100051)|ORA-01476|DIVIDE_BY_ZERO)\)/
function failed(error: unknown, statedBytes: number | null, limit: number): NoAnswer {
  if (error instanceof NoAnswer) return error
  // what it can change is for whoever looks after the connection
  if (error instanceof MayWrite) return new NoAnswer('failed', 'not_ready', 'The account of this connection can change something in the database, so nobody asks with it until that is repaired under Settings, Databases.', statedBytes)
  if (error instanceof SqlFailure) {
    // the words of the library are for the settings of a file, which nobody has here
    if (error.code === 'too_expensive') return new NoAnswer('over_limit', 'bytes', `This question would read more than ${bytesInWords(limit)}, which is the limit of the connection for one question. It was not asked.`, statedBytes)
    return new NoAnswer('failed', REASONS[error.code] ?? 'database', BY_ZERO.test(error.message) ? 'Something in this question is divided by zero, so the database gave no answer. Leave those rows out, or divide by NULLIF(…, 0).' : error.message, statedBytes)
  }
  if (error instanceof ConnectionLost) return new NoAnswer('failed', 'connection_lost', error.message, statedBytes)
  throw error
}

const notReady = (row: store.ConnectionRow): string | null => {
  if (row.isPaused) return 'This connection is paused.'
  if (row.provenAt === null) return row.checkId !== null ? 'This connection is being checked. Ask again in a minute.' : 'Nobody has shown yet that the account of this connection can only read. Whoever looks after it sees why under Settings, Databases.'
  return row.cataloguePlace === null ? 'Nobody knows yet what is in this database. Whoever looks after it can check it under Settings, Databases.' : null
}

/** What the check of a statement has to know: every table that it can be about. */
const showsOf = (row: store.ConnectionRow, tables: readonly store.TableRow[]): Shows => {
  const { database, schema, schemas } = row.cataloguePlace!
  // a rule without the name of a table counts for a column that comes tomorrow too, so such a table is asked by the names of its columns
  const isListed = (table: store.TableRow): boolean => table.others.length > 0 || row.hidden.some((rule) => rule.table === null && rule.shown !== 'all' && (rule.schema === null || rule.schema.toLowerCase() === table.schema.toLowerCase()))
  return {
    system: row.system, schema, schemas,
    tables: tables.filter(({ state }) => state === 'seen').map((table) => ({ path: [...(database === null ? [] : [database]), table.schema, table.name], columns: table.columns.map(({ name }) => name), hidden: new Map(Object.entries(table.hidden)), isListed: isListed(table) })),
  }
}

/** A table that somebody chose and that nobody can ask at the moment: said instead of "no such table". */
function whyClosed(tables: readonly store.TableRow[]): NoAnswer | null {
  const closed = tables.find(({ state }) => state === 'look_at_view' || state === 'lost_rule')
  if (!closed) return null
  const name = `${closed.schema}.${closed.name}`
  return closed.state === 'look_at_view'
    ? new NoAnswer('refused', 'look_at_view', `The view "${name}" can show columns that are hidden. Whoever looks after the connection has to look at it first, under Settings, Databases.`)
    : new NoAnswer('refused', 'lost_rule', `In the table "${name}" a column that was hidden is not there any more, so it can have another name now. Whoever looks after the connection has to say which, under Settings, Databases.`)
}

interface Read {
  row: store.ConnectionRow
  sql: string
  names: string[]
  notes: string[]
  paths: string[][]
}
/** The first two steps. Throws `NoAnswer`. */
async function readStatement(row: store.ConnectionRow, tables: readonly store.TableRow[], statement: string): Promise<Read> {
  const why = notReady(row)
  if (why !== null) throw new NoAnswer('refused', 'not_ready', why)
  try {
    const { sql, tables: used, notes } = await checkStatement(statement, showsOf(row, tables))
    return { row, sql, notes, paths: used.map(({ path }) => [...path]), names: used.map(({ path }) => path.slice(-2).join('.')) }
  } catch (error) {
    if (!(error instanceof StatementRefused)) throw error
    throw (error.code === 'no_table' && whyClosed(tables)) || new NoAnswer('refused', error.code, error.message)
  }
}

/**
 * A digest of statements as they would go to the database now, with what is hidden in them now. Null: one of them may not be asked any more. As long as it is the same,
 * numbers that were kept from them hold nothing that may not be seen today.
 */
export async function rulesOf(tx: OrgTx, row: store.ConnectionRow, statements: readonly string[]): Promise<string | null> {
  if (row.cataloguePlace === null) return null
  const hash = createHash('sha256')
  try {
    for (const statement of statements) hash.update(`\0${(await checkStatement(statement, showsOf(row, await store.tablesIn(tx, row.id, statement)))).sql}`)
  } catch (error) {
    if (error instanceof StatementRefused) return null
    throw error
  }
  return hash.digest('hex')
}

const load = async (tx: OrgTx, { connectionId, userId, manages, statement }: Pick<Asking, 'connectionId' | 'userId' | 'manages' | 'statement'>) => {
  const row = await store.connectionFor(tx, connectionId, { userId, manages })
  if (!row) throw new ApiError('not_found')
  return { row, tables: await store.tablesIn(tx, connectionId, statement) }
}

async function stated(env: DataEnv, orgId: string, { row, sql, paths }: Read, signal: AbortSignal): Promise<number | null> {
  const within = AbortSignal.timeout(ESTIMATE_MS + WAKE_MS)
  try {
    return await env.sessions.estimate(openPlace(env, orgId, row), sql, paths, AbortSignal.any([signal, within]))
  } catch (error) {
    if (!signal.aborted && within.aborted) throw new NoAnswer('failed', 'time', 'The database did not say in time how much this question would read.')
    throw error
  }
}

/** Whether it fits into the limits of a question. The day is looked at where the question is written down. */
function overQuestion({ limits }: store.ConnectionRow, bytes: number | null): NoAnswer | null {
  if (bytes === null) return limits.asksWithoutEstimate ? null : new NoAnswer('over_limit', 'no_estimate', 'The database does not say how much this question would read, and this connection asks only questions of which it is known. It was not asked. Whoever looks after it can allow it under Settings, Databases.')
  return bytes > limits.bytes ? new NoAnswer('over_limit', 'bytes', `This question would read ${bytesInWords(bytes)}, and the limit of the connection for one question is ${bytesInWords(limits.bytes)}. It was not asked. Ask for fewer days or fewer columns.`, bytes) : null
}
function overDay({ limits }: store.ConnectionRow, before: number, bytes: number | null): NoAnswer | null {
  return before + (bytes ?? 0) > limits.personDayBytes || before >= limits.personDayBytes
    ? new NoAnswer('over_limit', 'day', `${bytes === null ? 'This question' : `This question would read ${bytesInWords(bytes)}. It`} does not fit into what one person may read here in a day: ${bytesInWords(limits.personDayBytes)}, of which ${bytesInWords(before)} are used. It was not asked. The next day begins at midnight UTC.`, bytes)
    : null
}

/** The account can change something, so nobody asks with it any more, and the check says what it is. */
async function closeForWriting(env: DataEnv, orgId: string, row: store.ConnectionRow): Promise<void> {
  env.sessions.forget(orgId, row.id)
  await env.db.withOrg(orgId, async (tx) => {
    await store.lockConnection(tx, row.id)
    const now = await store.connectionById(tx, row.id)
    if (now?.placeVersion !== row.placeVersion || now.provenAt === null) return
    await store.provenNoMore(tx, row.id, row.placeVersion)
    await beginCheck(env, tx, row.id)
  }, { name: 'data.not_proven' })
}

/** After so long without an answer from there, a question that did not get through is a reason to look anew. */
const LOOK_ANEW_MS = 60_000
/**
 * CMP-3: the database did not answer, or refused the account, or it answers again. The check says it to everybody within a minute, and not only with the next one that is due. One
 * that runs, or has just said it, is enough, however many ask.
 */
export async function lookAnew(env: Pick<DataEnv, 'db' | 'queue' | 'now'>, orgId: string, { id, placeVersion }: Pick<store.ConnectionRow, 'id' | 'placeVersion'>): Promise<void> {
  await env.db.withOrg(orgId, async (tx) => {
    await store.lockConnection(tx, id)
    const now = await store.connectionById(tx, id)
    const at = env.now()
    if (!now || now.placeVersion !== placeVersion || now.isPaused || (now.checkUntil !== null && now.checkUntil.getTime() > at) || (now.proof !== null && at - Date.parse(now.proof.at) < LOOK_ANEW_MS)) return
    await beginCheck(env, tx, id)
  }, { name: 'data.look_anew' })
}
const isNoWay = ({ reason }: NoAnswer): boolean => reason === 'not_reachable' || reason === 'sign_in'

/** What a question would read, and whether it would be asked. Nothing is read and nothing is written down. */
export async function estimate(env: DataEnv, asking: Pick<Asking, 'orgId' | 'connectionId' | 'userId' | 'manages' | 'statement'>, signal: AbortSignal): Promise<DataEstimate> {
  const { orgId, userId } = asking
  const { row, tables, today } = await env.db.withOrg(orgId, async (tx) => ({ ...(await load(tx, asking)), today: (await store.readToday(tx, [asking.connectionId], userId, new Date(env.now()))).get(asking.connectionId)?.bytes ?? 0 }), { name: 'data.estimate' })
  let read: Read | null = null
  const said = (error: NoAnswer | null, bytes: number | null): DataEstimate => ({ reason: error?.reason ?? null, message: error?.message.slice(0, 2_000) ?? null, statedBytes: bytes, usd: usdOf({ ...row.price, perHour: null }, bytes, null), tables: read?.names.slice(0, 200) ?? [] })
  try {
    read = await readStatement(row, tables, asking.statement)
    const bytes = await stated(env, orgId, read, signal)
    return said(overQuestion(row, bytes) ?? overDay(row, today, bytes), bytes)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof MayWrite) await closeForWriting(env, orgId, row)
    const no = failed(error, null, row.limits.bytes)
    if (isNoWay(no)) await lookAnew(env, orgId, row)
    return said(no, no.statedBytes)
  }
}

/** One entry for each question, in the transaction that ends it, without its statement. */
export const tellAsked = ({ audit }: Pick<DataEnv, 'audit'>, tx: OrgTx, { id, connectionId, connectionName, person, state, reason, workspace, rows, readBytes, statedBytes }: store.QuestionRow) => audit.record({
  action: 'data.asked', orgId: tx.orgId, actor: person.id === null ? { type: 'system', id: null } : { type: 'user', id: person.id }, target: { type: 'data_connection', id: connectionId },
  outcome: state === 'ok' ? 'success' : state === 'refused' || state === 'over_limit' ? 'denied' : 'failure',
  details: { connection: connectionName, question: id, state, reason, workspace: workspace?.id ?? null, rows, bytes: readBytes ?? statedBytes },
}, tx)

export async function ask(env: DataEnv, asking: Asking, signal: AbortSignal): Promise<Asked> {
  const { orgId, userId, questionId } = asking
  const { row, tables, before } = await env.db.withOrg(orgId, async (tx) => ({ ...(await load(tx, asking)), before: await store.questionById(tx, questionId) }), { name: 'data.ask' })
  // the same one once more, after a line that broke: it is asked once, and its rows were given or are lost
  if (before) {
    if (before.person.id !== userId || before.connectionId !== asking.connectionId) throw new ApiError('conflict', 'Another question has this id.')
    return { question: before, answer: null }
  }
  const maySee = async (tx: OrgTx): Promise<boolean> => (await store.mayStillAsk(tx, row, userId)) && (asking.isHere === undefined || (await asking.isHere(tx)))
  const at = new Date(env.now())
  const entry = (more: Pick<store.NewQuestion, 'state' | 'tables' | 'statedBytes'> & Partial<store.NewQuestion>): store.NewQuestion => ({
    id: questionId, connectionId: row.id, connectionName: row.name, userId, workspaceId: asking.workspaceId, sessionId: asking.sessionId, title: asking.title, statement: asking.recorded ?? asking.statement, at, ...more,
  })
  const entered = async (tx: OrgTx, no: NoAnswer, names: readonly string[]): Promise<Asked> => {
    const isNew = await store.insertQuestion(tx, entry({ state: no.state, reason: no.reason, message: no.message, tables: names, statedBytes: no.statedBytes }))
    const question = (await store.questionById(tx, questionId))!
    if (isNew) await tellAsked(env, tx, question)
    return { question, answer: null }
  }
  const notAsked = (no: NoAnswer, names: readonly string[] = []): Promise<Asked> => env.db.withOrg(orgId, (tx) => entered(tx, no, names), { name: 'data.not_asked' })

  let read: Read
  let bytes: number | null
  try {
    read = await readStatement(row, tables, asking.statement)
  } catch (error) {
    if (error instanceof NoAnswer) return notAsked(error)
    throw error
  }
  try {
    bytes = await stated(env, orgId, read, signal)
  } catch (error) {
    if (signal.aborted) return notAsked(new NoAnswer('stopped', 'stopped', 'The question was stopped before it was asked.'), read.names)
    if (error instanceof MayWrite) await closeForWriting(env, orgId, row)
    const no = failed(error, null, row.limits.bytes)
    if (isNoWay(no)) await lookAnew(env, orgId, row)
    return notAsked(no, read.names)
  }
  const over = overQuestion(row, bytes)
  if (over) return notAsked(over, read.names)

  const placeUntil = performance.now() + (asking.waitsForPlaceMs ?? 0)
  const reserve = () => env.db.withOrg(orgId, async (tx): Promise<Asked | 'full' | null> => {
    await store.lockDay(tx, row.id, userId)
    const today = (await store.readToday(tx, [row.id], userId, at)).get(row.id) ?? { bytes: 0, running: 0 }
    if (today.running >= PERSON_AT_ONCE && performance.now() < placeUntil && !signal.aborted) return 'full'
    const no = overDay(row, today.bytes, bytes) ?? (today.running >= PERSON_AT_ONCE ? new NoAnswer('refused', 'too_many_at_once', `${PERSON_AT_ONCE} of your questions to this connection are still running. Wait for one of them.`, bytes) : null)
    if (no) return entered(tx, no, read.names)
    // whoever asked the same one at the same moment goes on with it
    return (await store.insertQuestion(tx, entry({ state: 'running', tables: read.names, statedBytes: bytes }))) ? null : { question: (await store.questionById(tx, questionId))!, answer: null }
  }, { name: 'data.reserve' })
  let reserved = await reserve()
  while (reserved === 'full') {
    await Bun.sleep(400)
    reserved = await reserve()
  }
  if (reserved) return reserved

  const stop = new AbortController()
  const seen = setInterval(() => {
    env.db.withOrg(orgId, async (tx) => (await store.questionIsWaitedFor(tx, questionId, new Date(env.now()))) && maySee(tx), { name: 'data.waited_for' })
      .then((goesOn) => { if (!goesOn) stop.abort() })
      // the database of the platform is away for a moment: the question goes on
      .catch(() => undefined)
  }, env.seenEveryMs)
  const begun = performance.now()
  let answer: RawAnswer | null = null
  let no: NoAnswer | null = null
  let ms = 0
  try {
    answer = await env.sessions.read(openPlace(env, orgId, row), { sql: read.sql, rows: row.limits.rows, questionId }, AbortSignal.any([signal, stop.signal]))
  } catch (error) {
    if (signal.aborted) no = new NoAnswer('stopped', 'stopped', 'The question was stopped.', bytes)
    else if (stop.signal.aborted) no = new NoAnswer('stopped', 'stopped', CHANGED, bytes)
    else {
      if (error instanceof MayWrite) await closeForWriting(env, orgId, row)
      no = await Promise.resolve(error).then((it) => failed(it, bytes, row.limits.bytes)).catch(async (unknown: unknown) => {
        await ended(new NoAnswer('failed', 'database', 'The question could not be asked, because of a mistake here.', bytes), null)
        throw unknown
      })
    }
  } finally {
    clearInterval(seen)
    ms = Math.round(performance.now() - begun)
  }
  const asked = await ended(no, answer)
  if (no ? isNoWay(no) : row.proof?.steps.some(({ state }) => state === 'no')) await lookAnew(env, orgId, row)
  return asked

  async function ended(why: NoAnswer | null, given: RawAnswer | null): Promise<Asked> {
    return insist(() => env.db.withOrg(orgId, async (tx) => {
      // somebody took the right away, hid a column or paused the connection while it ran
      const isGiven = given !== null && (await maySee(tx))
      const no = why ?? (isGiven ? null : new NoAnswer('stopped', 'stopped', CHANGED, bytes))
      const readBytes = given?.used?.readBytes ?? null
      const took = given?.used?.ms ?? ms
      const isWritten = await store.endQuestion(tx, questionId, { state: no?.state ?? 'ok', reason: no?.reason ?? null, message: no?.message ?? null, rows: no ? null : given!.rows.length, readBytes, usd: usdOf(row.price, readBytes ?? bytes, took), ms: took })
      const question = await store.questionById(tx, questionId)
      if (!question) throw new ApiError('not_found')
      if (isWritten) await tellAsked(env, tx, question)
      // written by the try before this one, whose line broke before it was heard: only an answer that is here ends as `ok`
      return { question, answer: no || question.state !== 'ok' ? null : rowsOf(given!, read.notes) }
    }, { name: 'data.ended' }))
  }
}

/** What a warehouse has read is paid for, so its answer waits while the database of the platform is away. After that the question is lost (jobs.ts). */
async function insist<T>(work: () => Promise<T>): Promise<T> {
  const until = performance.now() + AWAY_MS
  for (let wait = 250; ; wait = Math.min(wait * 2, 2_000)) {
    try {
      return await work()
    } catch (error) {
      if (!isDbUnavailable(error) || performance.now() + wait > until) throw error
      await Bun.sleep(wait)
    }
  }
}

function rowsOf({ columns, rows, more, notes = [], behindSeconds }: RawAnswer, before: readonly string[]): DataRows {
  const behind = behindSeconds === null || behindSeconds === 0 ? [] : [behindSeconds === 'unknown' ? 'This database is a copy, which can be a little behind.' : `This database is a copy, which is ${behindSeconds} s behind.`]
  return { columns: columns.map(({ name, kind }) => ({ name: name.slice(0, 1_000), kind: typeof kind === 'string' ? kind : `list of ${kind.list}` })), rows, isCut: more, notes: [...before, ...notes, ...behind].slice(0, 50).map((note) => note.slice(0, 1_000)) }
}
