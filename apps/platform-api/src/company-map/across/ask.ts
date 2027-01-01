/**
 * ACR-3 (#2458): one question over several sources (docs/cloud/questions-over-several-sources.md). Whoever asks writes it with the names of the company map, and everything of the product that
 * asks several sources comes through here: a chat, a kept answer, an order by the clock, a document.
 *
 * 1. What counts in the map for this person today is read, and the question is held against it (map.ts). What is not in it does not exist.
 * 2. The plan says who is asked what, in which order, and which keys go on (`@nexgile/data-across/plan`). No model has a say in it.
 * 3. Before the first source is asked, all of them are looked at: the right, what is open, and whether the whole question fits into the limits. When one says no, none is asked.
 * 4. Each part goes the one way to a database, `ask` of data-connections/ask.ts, as a question of this person (parts.ts). There is no other way to a source in this file.
 * 5. The rows go through a closed process and nowhere else (`@nexgile/data-across/run`).
 * 6. Before the answer is given, it is looked once more whether the person may still have the rows of every source, and whether the map still says what was worked out with.
 *
 * It is all or nothing: one part without an answer, and there is a sentence that names the source and the reason, and no number. Nothing of a question, a key or a row goes into a log.
 */
import { checkQuestion, type CheckedColumn, type CheckedQuestion, factsOf } from '@nexgile/agent-spec/asked'
import { type Plan, planQuestion, tellPlan } from '@nexgile/data-across/plan'
import { runPlan } from '@nexgile/data-across/run'
import { type OrgTx, patiently } from '@nexgile/db'
import { DATA_ACROSS_LIMITS, DATA_DEFAULTS, DATA_LIMITS, type DataAcrossReason, type DataQuestionState } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { ask, givenNow, type LookedAhead, lookAhead } from '../../data-connections/ask.ts'
import { type DataEnv, isThere } from '../../data-connections/env.ts'
import { type ConnectionRow, connectionFor, mayStillAsk } from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { Viewer } from '../access.ts'
import { tableOf } from '../matches/lists.ts'
import { waysTo } from '../sources/ways.ts'
import { acrossById, acrossGoesOn, type AcrossRow, endAcross, insertAcross, type NewAcross, type PartRecord, type UseRecord } from './asked.ts'
import { type OpenMap, objectsOf, openMap, type Rests, restsOn, stillSay } from './map.ts'
import { NoPart, type PersonAsks, type Place, partsSource, recordOf, statementOf } from './parts.ts'
import { describeTable } from './source.ts'

export interface AskingAcross {
  orgId: string
  /** Made by whoever asks, so that a question that is sent twice is asked once. */
  id: string
  userId: string
  workspaceId: string | null
  sessionId: string | null
  /** The chat for which that session works, when that is another one. */
  chatId?: string | null
  /** Whether the person is still where they ask, such as in the workspace of the chat. Their right to ask is looked at here, whatever this says. */
  isHere?: (tx: OrgTx) => Promise<boolean>
  title: string
  /** One SELECT over the names of the map. */
  question: string
  /** The answer goes to others than this person, such as a channel. Nothing is given that depends on a person. */
  isForOthers?: boolean
  /** USE-4: everybody who will read the answer, this person too. Each source gives what each of them may see, and the map has what each of them may ask about (data-connections/ask.ts). */
  readers?: readonly string[] | undefined
  /** The most lines of the answer. */
  lines?: number
}
export interface AcrossAnswer {
  columns: CheckedColumn[]
  /** Each value as a text with all its digits. */
  rows: Array<Array<string | null>>
  /** There are more lines than these. */
  isCut: boolean
  /** What whoever reads the answer has to know: of the map, of each source, and of putting them together. */
  notes: string[]
  /** Sums, differences and the largest lines, worked out by a program, so that nobody who reads the answer adds them up. */
  facts: string[]
  /** The plan in the words of a person, one sentence for each step. */
  plan: string[]
}
export interface AskedAcross {
  question: AcrossRow
  /** Null: there is none, and `question.message` says why. Or it was asked before with this id, and its rows were given or are lost. */
  answer: AcrossAnswer | null
}

/** So long a question of a part waits for a place while others of this person run at the same connection. */
const PLACE_MS = 60_000
/** So long the work waits for the database of the platform: what a source has read is paid for. */
const AWAY_MS = 45_000
/** A key that is in no source, to see what a source would read for few of them. */
const NO_KEY = '0'

const NO_RIGHT = 'You may not ask one of the sources of this question any more, so there is no answer.'
const CHANGED = 'The company map, or what may be seen of a source, was changed while the question ran, so its answer is not given. Ask again.'

/** There is no answer. */
class No extends Error {
  constructor(readonly state: Exclude<DataQuestionState, 'running' | 'ok'>, readonly reason: DataAcrossReason, message: string) {
    super(message)
  }
}
const stopped = (): No => new No('stopped', 'stopped', 'The question was stopped.')

const dayIn = (now: number, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

/** Who asks, with the rights of this moment. Null: they may not, or are not where they asked. */
export async function askerNow(tx: OrgTx, { userId, isHere, readers }: Pick<AskingAcross, 'userId' | 'isHere' | 'readers'>): Promise<(Viewer & { userId: string; manages: boolean }) | null> {
  const standing = await memberNow(tx, userId)
  if (!standing || !memberAllows(standing, 'data.ask') || (isHere && !(await isHere(tx)))) return null
  // whoever looks after the connections answers for themselves, and not for the others who read it
  return { userId, standing, manages: readers === undefined && memberAllows(standing, 'data.manage'), isPerson: false, ...(readers && { readers }) }
}

/** What is known before anything is asked. */
interface Ready {
  question: CheckedQuestion
  plan: Plan
  places: ReadonlyMap<string, Place>
  rests: readonly Rests[]
  uses: UseRecord[]
  person: PersonAsks
  manages: boolean
}

export const askAcross = (env: DataEnv, asking: AskingAcross, signal: AbortSignal): Promise<AskedAcross> => patiently(() => asked(env, asking, signal), { forMs: AWAY_MS })

async function asked(env: DataEnv, asking: AskingAcross, outside: AbortSignal): Promise<AskedAcross> {
  const { orgId, userId, id } = asking
  const begun = performance.now()
  const at = new Date(env.now())
  const begin = await env.db.withOrg(orgId, async (tx) => {
    const before = await acrossById(tx, id)
    if (before) return { before }
    const who = await askerNow(tx, asking)
    return who && { who, map: await openMap(tx, who, at) }
  }, { name: 'data_across.begin' })
  if (begin === null) throw new ApiError('forbidden')
  if ('before' in begin) return same(begin.before!)
  const { who, map } = begin

  const entry = (more: Pick<NewAcross, 'state' | 'uses' | 'parts'> & Partial<NewAcross>): NewAcross => ({
    id, userId, workspaceId: asking.workspaceId, sessionId: asking.sessionId, chatId: asking.chatId ?? null, title: asking.title, question: asking.question.slice(0, DATA_ACROSS_LIMITS.questionChars), mapVersionAt: map.version?.at ?? null, at, ...more,
  })
  let ready: Ready
  try {
    ready = await prepare(env, asking, who, map)
  } catch (error) {
    if (!(error instanceof No)) throw error
    return env.db.withOrg(orgId, async (tx) => {
      const isNew = await insertAcross(tx, entry({ state: error.state, reason: error.reason, message: error.message, uses: [], parts: [] }))
      const question = (await acrossById(tx, id))!
      if (isNew) await tell(env, tx, question)
      return isNew ? { question, answer: null } : same(question)
    }, { name: 'data_across.not_asked' })
  }
  const { plan, places, rests, uses, person } = ready
  // in the order in which they are asked, as a person reads the plan
  const order = plan.steps.flat()
  const records = new Map(plan.parts.toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((part) => [part.id, recordOf(part, places, plan.parts)]))
  const other = await env.db.withOrg(orgId, async (tx) => ((await insertAcross(tx, entry({ state: 'running', uses, parts: [...records.values()] }))) ? null : acrossById(tx, id)), { name: 'data_across.running' })
  // whoever asked the same one at the same moment goes on with it
  if (other) return same(other)

  const stop = new AbortController()
  const signal = AbortSignal.any([outside, stop.signal])
  /** One after the other: what is written last is how it is. */
  let writes: Promise<unknown> = Promise.resolve()
  const goesOn = (): void => {
    writes = writes.then(() => env.db.withOrg(orgId, async (tx) => (await acrossGoesOn(tx, id, [...records.values()], new Date(env.now()))) && (await askerNow(tx, asking)) !== null, { name: 'data_across.goes_on' }))
      .then((isSo) => { if (!isSo) stop.abort() })
      // the database of the platform is away for a moment: the question goes on
      .catch(() => undefined)
  }
  const seen = setInterval(goesOn, env.seenEveryMs)
  const source = partsSource({
    places, records, person, onChange: goesOn,
    ask: async ({ part, connectionId, statement, recorded }, until) => {
      const now = await env.db.withOrg(orgId, (tx) => askerNow(tx, asking), { name: 'data_across.still_may' })
      if (!now) throw new No('stopped', 'rights', NO_RIGHT)
      return ask(env, {
        orgId, connectionId, questionId: Bun.randomUUIDv7(), userId, manages: now.manages, workspaceId: asking.workspaceId, sessionId: asking.sessionId, chatId: asking.chatId ?? null, isForOthers: asking.isForOthers,
        ...(asking.readers && { readers: asking.readers }), ...(asking.isHere && { isHere: asking.isHere }), title: asking.title, statement, ...(recorded !== undefined && { recorded }), waitsForPlaceMs: PLACE_MS, across: { id, part },
      }, until).catch((error: unknown) => {
        // closed for them, or gone, since the last look: no word about which one it was
        throw error instanceof ApiError && error.code === 'not_found' ? new No('stopped', 'rights', NO_RIGHT) : error
      })
    },
  })

  let no: No | null = null
  let answer: AcrossAnswer | null = null
  let together: AcrossRow['together'] = null
  const given = new Map<string, string | null>()
  try {
    await whatIsGiven((connectionId, now) => given.set(connectionId, now))
    await lookAtAll(env, asking, ready, records, signal)
    const rowsOf = await (plan.last === null ? alone() : several())
    answer = { ...rowsOf, facts: factsOf(ready.question, rowsOf.rows, rowsOf.isCut), notes: [...new Set([...plan.notes, ...source.notes(), ...rowsOf.notes])], plan: tellPlan(plan, (connection) => places.get(connection)!.row.name) }
  } catch (error) {
    no = await whyNot(error)
  } finally {
    await source.settled()
    clearInterval(seen)
  }
  await writes
  return env.db.withOrg(orgId, async (tx) => {
    // somebody took the right away, hid a column or changed the map while it ran
    // (a source that noticed it first says it in its own words, with its name)
    if (no === null || (no.state === 'stopped' && no.reason === 'part')) no = (await mayNotHave(tx)) ?? no
    if (no) answer = null
    for (const record of records.values()) {
      // no key of the part before belongs to anything there, so nobody had to ask
      if (record.state === 'waiting' && !no) Object.assign(record, { state: 'ok', rows: 0, keys: 0 })
      if (record.state === 'running') record.state = 'stopped'
    }
    const isWritten = await endAcross(tx, id, { state: no?.state ?? 'ok', reason: no?.reason ?? null, message: no?.message ?? null, rows: answer?.rows.length ?? null, ms: Math.round(performance.now() - begun), parts: [...records.values()], together })
    const question = await acrossById(tx, id)
    if (!question) throw new ApiError('not_found')
    if (isWritten) await tell(env, tx, question)
    return { question, answer: question.state === 'ok' ? answer : null }
  }, { name: 'data_across.ended' })

  async function alone(): Promise<Pick<AcrossAnswer, 'columns' | 'rows' | 'isCut' | 'notes'>> {
    const { rows, isCut } = await source.alone(plan.parts[0]!, signal)
    return { columns: [...plan.columns], rows, isCut, notes: [] }
  }
  async function several(): Promise<Pick<AcrossAnswer, 'columns' | 'rows' | 'isCut' | 'notes'>> {
    const result = await runPlan(plan, source, { asker: person, signal })
    if (!result.ok) {
      if (result.why === 'stopped' && signal.aborted) throw stopped()
      throw new No(result.why === 'no_room' || result.why === 'stopped' ? 'failed' : result.why === 'broken' ? 'failed' : result.why === 'numbers' || result.why === 'not_possible' ? 'refused' : 'over_limit', WHY[result.why], result.message)
    }
    together = { ms: Math.round(result.used.ms), bytes: result.used.bytes, memoryBytes: result.used.memoryBytes }
    const { columns, rows, more } = result.answer
    return { columns: columns as CheckedColumn[], rows, isCut: more, notes: result.notes }
  }
  async function whyNot(error: unknown): Promise<No> {
    const part = source.why()
    if (stop.signal.aborted && !outside.aborted) return new No('stopped', 'rights', NO_RIGHT)
    if (outside.aborted) return stopped()
    if (part) return noPart(part)
    if (error instanceof NoPart) return noPart(error)
    if (error instanceof No) return error
    await source.settled()
    await env.db.withOrg(orgId, async (tx) => {
      if (await endAcross(tx, id, { state: 'failed', reason: 'failed', message: 'The question could not be answered, because of a mistake here.', rows: null, ms: Math.round(performance.now() - begun), parts: [...records.values()], together: null })) await tell(env, tx, (await acrossById(tx, id))!)
    }, { name: 'data_across.failed' })
    throw error
  }
  function noPart({ part, state, reason, message }: NoPart): No {
    const { name } = records.get(part)!
    return reason === null ? new No(state, 'too_much', message) : new No(state, 'part', `"${name}" gave no answer, so there is none to the whole question. ${message}`)
  }
  async function whatIsGiven(each: (connectionId: string, now: string | null) => void): Promise<void> {
    await env.db.withOrg(orgId, async (tx) => { for (const { row } of places.values()) if (row.rowRules.by !== 'everyone') each(row.id, await givenHere(tx, row, ready.manages)) }, { name: 'data_across.given' })
  }
  /** What the parts of a connection give this person, where not everybody gets the same rows. Null: they would not get them. */
  function givenHere(tx: OrgTx, row: ConnectionRow, manages: boolean): Promise<string | null> {
    const statements = plan.parts.filter(({ connection }) => places.get(connection)!.row.id === row.id).map((part) => statementOf(places.get(part.connection)!, part, part.asks, person).text)
    return givenNow(tx, row, statements, { userId, manages, workspaceId: asking.workspaceId, sessionId: asking.sessionId, chatId: asking.chatId ?? null, isForOthers: asking.isForOthers, ...(asking.readers && { readers: asking.readers }) }, new Date(env.now()))
  }
  async function mayNotHave(tx: OrgTx): Promise<No | null> {
    const now = await askerNow(tx, asking)
    if (!now) return new No('stopped', 'rights', NO_RIGHT)
    for (const { row } of places.values()) {
      if (!(await connectionFor(tx, row.id, now))) return new No('stopped', 'rights', NO_RIGHT)
      if (!isThere(env, orgId, row) || !(await mayStillAsk(tx, row, userId)) || (given.has(row.id) && given.get(row.id) !== (await givenHere(tx, row, now.manages)))) return new No('stopped', 'map_changed', CHANGED)
    }
    return (await stillSay(tx, now, env.now(), rests)) ? null : new No('stopped', 'map_changed', CHANGED)
  }
  function same(question: AcrossRow): AskedAcross {
    if (question.person.id !== userId) throw new ApiError('conflict', 'Another question has this id.')
    return { question, answer: null }
  }
}

const WHY: Readonly<Record<Exclude<Extract<Awaited<ReturnType<typeof runPlan>>, { ok: false }>['why'], never>, DataAcrossReason>> = {
  too_many_rows: 'too_much', too_much: 'too_much', too_long: 'too_much', too_much_answer: 'too_much', too_many_keys: 'too_much', numbers: 'too_much', not_possible: 'not_possible', nobody: 'not_possible', no_rights: 'rights', broken_table: 'failed',
  no_room: 'no_room', stopped: 'no_room', broken: 'failed',
}

/** Steps 1 and 2: the question, its plan, and where each part lies. Nothing is asked. Throws `No`. */
async function prepare(env: DataEnv, asking: AskingAcross, who: Viewer & { userId: string; manages: boolean }, map: OpenMap): Promise<Ready> {
  const { orgId, userId } = asking
  const { askable } = map
  const checked = checkQuestion(asking.question, askable, { today: (zone) => dayIn(env.now(), zone ?? 'UTC'), limit: Math.min(asking.lines ?? DATA_DEFAULTS.rows, DATA_LIMITS.rowsMax) })
  if (!checked.ok) {
    const cut = map.isCut ? ' Parts of the company map are about sources that you may not ask, so they are not here.' : ''
    throw new No('refused', 'not_understood', `${checked.problems.map(({ message }) => message).join(' ')}${cut}`)
  }
  const objects = objectsOf(askable, checked.question)
  const { found, email } = await env.db.withOrg(orgId, async (tx) => {
    const found = new Map<string, { name: string; row: ConnectionRow | null; tables: Map<string, { described: NonNullable<ReturnType<typeof describeTable>>; rows: number | null } | null> }>()
    for (const { id, connection, place } of objects) {
      const known = found.get(connection) ?? { ...(await placeFor(env, tx, connection, who)), tables: new Map() }
      found.set(connection, known)
      const table = known.row && (await tableOf(tx, known.row, { table: place }))
      // the description has hidden columns too, so that the question is refused with the name of the column, and not as a mistake of the map
      const described = table && describeTable({ ...table, hidden: {} }, known.row!.system)
      known.tables.set(id, described ? { described, rows: table.state === 'seen' ? table.rows : null } : null)
    }
    const [user] = await tx.named('data_across.email')<{ email: string | null }>`select case when email_verified then primary_email::text end as email from users where id = ${userId}`
    return { found, email: user?.email ?? null }
  }, { name: 'data_across.places' })

  // the answer has no more lines than the smallest of its sources gives at once: one less, because one more says whether there are others
  const lines = Math.min(...[...found.values()].flatMap(({ row }) => (row ? [Math.max(1, row.limits.rows - 1)] : [])), checked.question.limit)
  const question: CheckedQuestion = { ...checked.question, limit: lines }
  const rowsOf = (object: string): number | null => [...found.values()].map(({ tables }) => tables.get(object)?.rows ?? null).find((rows) => rows !== null) ?? null
  const planned = planQuestion({ question, tables: askable.tables, rowsOf })
  if (!planned.ok) throw planned.why === 'too_many_rows' ? new No('over_limit', 'too_much', planned.message) : new No('refused', 'not_possible', planned.message)
  const { plan } = planned
  if (plan.parts.length > DATA_ACROSS_LIMITS.parts) throw new No('over_limit', 'too_much', `This question needs ${plan.parts.length} parts, and one question may have ${DATA_ACROSS_LIMITS.parts}. Ask for less at once.`)

  const places = new Map<string, Place>()
  for (const { connection, tables } of plan.parts) {
    const { name, row, tables: known } = found.get(connection)!
    if (row === null) throw new No('refused', 'not_possible', name)
    for (const { id, title, place } of tables) if (!known.get(id)) throw new No('refused', 'not_possible', `"${row.name}" shows no table "${place}", in which the rows of "${title}" lie. It was renamed or taken out, or it is not open. Whoever looks after the source can say it.`)
    places.set(connection, { row, tables: new Map([...known].flatMap(([id, table]) => (table ? [[id, table.described] as const] : []))) })
  }
  const asked = [...new Set(plan.parts.flatMap(({ tables }) => tables.map(({ id }) => id)))]
  const rests = restsOn(map, question, asked)
  return { question, plan, places, rests, uses: rests.slice(0, DATA_ACROSS_LIMITS.uses).map((one) => ({ kind: one.kind, id: one.id, title: one.title.slice(0, 300), on: liesIn(askable, one, places) })), person: { id: userId, email }, manages: who.manages }
}

/** The connection of a source for this person. `row` null: there is none, and `name` is the sentence that says so. */
export async function placeFor(env: DataEnv, tx: OrgTx, key: string, who: { userId: string; manages: boolean; readers?: readonly string[] | undefined }): Promise<{ name: string; row: ConnectionRow | null }> {
  const found = await waysTo({ isDataOn: env.isOn, now: env.now }, tx, key, who)
  const ways = (found?.ways ?? []).flatMap((way) => (way.kind === 'cowork' && way.connectionId !== null ? [{ id: way.connectionId, state: way.state }] : []))
  const id = (ways.find(({ state }) => state === 'ready') ?? ways[0])?.id
  const row = id === undefined ? null : await connectionFor(tx, id, who)
  if (row && isThere(env, tx.orgId, row)) return { name: row.name, row }
  return { row: null, name: found ? `"${found.source.name}" cannot be asked from here: ${found.ways.length === 0 ? 'nothing leads to it at the moment' : 'only a Runtime of your agents reaches it'}. Connect it under Settings, Databases.` : 'A source of this question is not connected any more. Whoever looks after the databases can connect it under Settings, Databases.' }
}

/** Over which connections an entry is asked. */
function liesIn(askable: OpenMap['askable'], { kind, id }: Rests, places: ReadonlyMap<string, Place>): string[] {
  const ofTable = (table: string): string[] => askable.tables.filter((one) => one.id === table).flatMap(({ connection, thing }) => (thing ? thing.parts.map(({ table: part }) => part.connection) : [connection]))
  const connections = kind === 'number' ? ofTable(askable.numbers.find((one) => one.id === id)!.table)
    : kind === 'link' ? askable.links.filter((one) => one.id === id).flatMap(({ from, to }) => [...ofTable(from.table), ...ofTable(to.table)]) : ofTable(id)
  return [...new Set(connections.flatMap((connection) => places.get(connection)?.row.id ?? []))]
}

/** Step 3. Whether each part would be asked, and all of them together fit into a day. Throws `NoPart` before the first source has given a row. */
async function lookAtAll(env: DataEnv, { orgId, userId, workspaceId, sessionId, chatId, isForOthers, readers }: AskingAcross, { plan, places, person, manages }: Ready, records: ReadonlyMap<string, PartRecord>, signal: AbortSignal): Promise<void> {
  // one source looks at its own question right before it is asked
  if (plan.parts.length < 2) return
  const byConnection = Map.groupBy(plan.parts, ({ connection }) => places.get(connection)!.row.id)
  const all = await Promise.all([...byConnection].map(async ([connectionId, parts]) => {
    let bytes = 0
    for (const part of parts) {
      const place = places.get(part.connection)!
      const look = async (isFew: boolean): Promise<LookedAhead> => {
        const among = isFew ? { columns: part.keys!.pairs[0]!.columns, rule: part.keys!.pairs[0]!.rule, keys: [NO_KEY] } : null
        const times = part.keys === null && !part.isFirstLines && part.expected !== null ? Math.min(DATA_ACROSS_LIMITS.questionsOfPart, Math.max(1, Math.ceil(part.expected / place.row.limits.rows))) : 1
        return lookAhead(env, { orgId, connectionId, userId, manages, statement: statementOf(place, part, part.asks, person, { among }).text, workspaceId, sessionId, chatId: chatId ?? null, isForOthers, ...(readers && { readers }) }, signal, { bytes, times })
      }
      let looked = await look(false)
      // nobody knows yet for how many keys it is asked: what fits for a few is begun, and the limits are looked at again for each question
      if (looked.no?.state === 'over_limit' && part.keys !== null) looked = await look(true).catch(() => looked)
      if (looked.no) return { part: part.id, no: looked.no }
      bytes += looked.bytes ?? 0
    }
    return null
  }))
  const first = all.find((one) => one !== null)
  if (!first) return
  const { part, no: { state, reason, message } } = first
  Object.assign(records.get(part)!, { state, reason, message })
  throw new NoPart(part, state as NoPart['state'], reason, message ?? '')
}

/** One entry for each question, in the transaction that ends it, without a word of it. */
export const tell = (env: Pick<DataEnv, 'audit' | 'log'>, tx: OrgTx, { id, person, state, reason, parts, workspace, rows, ms }: AcrossRow) => {
  env.log.info('A question over several sources has ended', { event: 'data.asked_across', org_id: tx.orgId, question_id: id, state, reason, parts: parts.length, rows, ms })
  return env.audit.record({
    action: 'data.asked_across', orgId: tx.orgId, actor: person.id === null ? { type: 'system', id: null } : { type: 'user', id: person.id }, target: { type: 'data_question_across', id },
    outcome: state === 'ok' ? 'success' : state === 'refused' || state === 'over_limit' ? 'denied' : 'failure',
    details: { state, reason, connections: [...new Set(parts.map(({ name }) => name))], questions: parts.reduce((sum, part) => sum + part.questions, 0), workspace: workspace?.id ?? null, rows },
  }, tx)
}
