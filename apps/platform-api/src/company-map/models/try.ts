/**
 * Works out numbers of the map in their source (DRF-4), so that somebody sees what a formula that was translated comes to before anybody approves it. The one way to a database is `ask`
 * (data-connections/ask.ts): the rights, hidden columns and limits of this person count, and each question stands in the record. What came out stays beside the entry without the value, and the value is
 * in the answer alone. Nothing is approved here.
 */
import type { OrgTx } from '@nexgile/db'
import { checkNumberEntry, comparedWith, fieldsAt, withPersonalMarks, type Checked } from '@nexgile/agent-ontology/checks'
import { describedFrom } from '@nexgile/agent-ontology/from-models'
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { exactOf } from '@nexgile/agent-ontology/questions'
import { checkNumber } from '@nexgile/agent-spec/meanings'
import type { SaidDays } from '@nexgile/agent-spec/working-days'
import type { PackageNumber } from '@nexgile/agent-spec/schema'
import { COMPANY_MODEL_LIMITS as L, DATA_LIMITS, type CompanyModelNotTried, type CompanyMapNoValue, type CompanyModelTried, type DataReason } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import { whyNoAnswer } from '../../data-connections/answers.ts'
import { ask } from '../../data-connections/ask.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { clockOf } from '../../data-connections/place.ts'
import { connectionFor, tablesCalled, type ConnectionRow } from '../../data-connections/store.ts'
import { askerOf, openSources } from '../access.ts'
import { lookAt, recordResults } from '../checks.ts'
import { isGroup } from '../needs.ts'
import { daysFor } from '../numbers/days.ts'
import { NoNumber } from '../numbers/value.ts'
import type { Decider, MapEnv } from '../service.ts'
import { ofCowork } from '../sources/contents.ts'
import { waysTo } from '../sources/ways.ts'
import { readEntry, type MapRow } from '../store.ts'
import { askSide, sideOf } from '../versions/side.ts'
import { numberThrough } from './number-question.ts'
import { placesOf } from './tables.ts'

/** The program that the results are of. */
const FROM = 'try-model'
/** So long a question waits for a place, when the same person asks elsewhere. */
const PLACE_MS = 30_000
/** All of them together. What is not done then says so, and can be tried again. */
const TOGETHER_MS = 95_000
/** A person has three places at one connection. One of them stays free for what they do beside. */
const AT_ONCE = 2

type Tried = CompanyModelTried['numbers'][number]

interface Ready {
  number: MapRow
  object: MapRow['entry']['content']
  connection: ConnectionRow
  table: TableDescription
  closed: ReadonlySet<string>
  /** What the map says of working days, for a number that counts them. */
  days: readonly SaidDays[]
  /** Each person gets only their own rows of it (ACR-5), so the value is this person's. */
  ownRows: boolean
}
class NotTried extends Error {
  constructor(readonly why: CompanyModelNotTried, readonly note: string | null = null) { super(why) }
}

const groupIn = (value: unknown): Record<string, unknown> => (isGroup(value) ? value : {})
/** The object as the check of a formula needs it. A draft can lack a key, and a formula over its rows needs none. */
function overRows(object: Ready['object'], table: TableDescription): Ready['object'] {
  const fields = groupIn(object.fields)
  const key = Array.isArray(object.key) && object.key.length > 0 ? object.key : Object.keys(fields).slice(0, 1)
  return { ...object, key, table: typeof object.table === 'string' ? object.table : `${table.schema}.${table.name}` }
}

/** Where its table is for this person now. Throws `NotTried`. */
async function readyFor(env: DataEnv, tx: OrgTx, act: Decider, number: MapRow): Promise<Ready> {
  const open = await openSources(tx, act.viewer)
  const asker = askerOf(act.viewer)
  const id = number.entry.content.object
  const object = typeof id === 'string' ? await readEntry(tx, { kind: 'object', id }, open) : null
  if (!object || object.removed) throw new NotTried('cannot', 'The object over whose rows it goes is not in the map.')
  if (!memberAllows(act.viewer.standing, 'data.ask')) throw new NotTried('not_connected')
  let why: CompanyModelNotTried = 'not_connected'
  for (const { keys, place } of placesOf(object.entry.content)) for (const key of keys) {
    const found = await waysTo({ isDataOn: env.isOn, now: env.now }, tx, key, asker)
    if (!found) continue
    const way = found.ways.find((one) => one.kind === 'cowork' && one.state === 'ready' && one.connectionId !== null)
    if (way?.kind !== 'cowork') { why = found.ways.some(({ kind, state }) => kind === 'cowork' && state !== 'gone') ? 'not_ready' : found.ways.some(({ kind }) => kind === 'runtime') ? 'runtime' : why; continue }
    const connection = (await connectionFor(tx, way.connectionId!, asker))!
    const [row] = await tablesCalled(tx, connection.id, place, 1)
    if (!row) throw new NotTried('no_table')
    const table = describedFrom(ofCowork(row, asker), connection.system)
    return { number, object: overRows(object.entry.content, table), connection, table, closed: new Set(Object.keys(row.hidden)), ownRows: row.state === 'own_rows', days: await daysFor(tx, open, number.entry.content, { isWritten: true }) }
  }
  throw new NotTried(why)
}

/** A column that is closed in part would be counted as if it were whole, so nobody asks for it. */
function closedIn({ number: { entry: { content } }, object, closed }: Ready): string[] {
  if (closed.size === 0 || typeof content.formula !== 'string') return []
  const columns = new Map(fieldsAt(object).map(({ field, column }) => [field, column]))
  const used = checkNumber({ formula: content.formula, ...(typeof content.where === 'string' && { where: content.where }) }, { fields: groupIn(object.fields) as never }).columns
  return [...new Set(used.map((field) => columns.get(field) ?? field).filter((column) => closed.has(column)))]
}

const REASONS: Partial<Record<DataReason, CompanyModelNotTried>> = { not_ready: 'not_ready', hidden_column: 'closed', no_table: 'no_table', look_at_view: 'closed', lost_rule: 'closed' }
const whyOf = (state: string, reason: DataReason | null): CompanyModelNotTried => (reason !== null ? REASONS[reason] : undefined) ?? (whyNoAnswer(reason) === 'limit' ? 'limit' : state === 'refused' ? 'refused' : 'failed')

const OWN_ROWS = 'Worked out over the rows that one person may see.'
interface Outcome {
  why: CompanyModelNotTried | null
  note: string | null
  value: string | null
  ownRows: boolean
  results: Checked[]
}

async function workOut(env: DataEnv, orgId: string, act: Decider, ready: Ready, signal: AbortSignal): Promise<Outcome> {
  const { number: { entry: { content } }, object, connection, table, ownRows, days } = ready
  const closed = closedIn(ready)
  if (closed.length > 0) throw new NotTried('closed', closed.map((name) => `"${name}"`).join(', '))
  const marked = withPersonalMarks(new Map([[object.id, object]]), [], () => table).get(object.id)!
  const personal = new Set(fieldsAt(marked).filter((field) => field.personal).map(({ field }) => field))
  const once = async (statement: string) => {
    const asked = await ask(env, {
      orgId, connectionId: connection.id, questionId: Bun.randomUUIDv7(), userId: act.person.userId, manages: askerOf(act.viewer).manages, workspaceId: null, sessionId: null,
      title: `Company map: ${content.title}`.slice(0, DATA_LIMITS.titleChars), statement, waitsForPlaceMs: PLACE_MS,
    }, signal)
    const { question, answer } = asked
    if (question.state !== 'ok' || !answer) throw new NotTried(whyOf(question.state, question.reason), question.message)
    const [row] = answer.rows
    return { row: row && Object.fromEntries(answer.columns.map(({ name }, at) => [name, row[at]])) }
  }
  const { results, numbers } = await checkNumberEntry(content, { object, personal, table, days, zone: clockOf(connection) ?? 'UTC', rows: numberThrough(connection.system, once) as Parameters<typeof checkNumberEntry>[1]['rows'] }, new Date(env.now()).toISOString().slice(0, 10), false)
  const [formula] = results
  if (formula!.outcome !== 'passed') return { why: 'cannot', note: formula!.note ?? null, value: null, ownRows, results }
  // a sum over the rows of a few people says something about them
  const used = checkNumber({ formula: String(content.formula), ...(typeof content.where === 'string' && { where: content.where }) }, { fields: groupIn(object.fields) as never }).columns
  const note = results.find(({ outcome }) => outcome === 'failed')?.note ?? null
  const kept = ownRows ? results.map((one) => (one === formula ? { ...one, note: [OWN_ROWS, one.note].filter(Boolean).join(' ') } : one)) : results
  return { why: null, note, value: used.some((name) => personal.has(name)) ? null : numbers.value, ownRows, results: kept }
}

const NO_VALUE: Readonly<Record<CompanyMapNoValue, CompanyModelNotTried>> = { not_there: 'cannot', not_complete: 'cannot', no_day: 'cannot', closed: 'closed', too_long: 'limit', limit: 'limit', away: 'failed', other: 'failed' }
/** One over a thing can lie in several sources: it is asked as every question over several sources, with its map as it is written now. */
async function workOutOverThing(env: DataEnv, orgId: string, act: Decider, { entry: { content }, revision }: MapRow, signal: AbortSignal): Promise<Outcome> {
  const { known } = content as Partial<Pick<PackageNumber, 'known'>>
  const reader = { orgId, userId: act.person.userId, manages: askerOf(act.viewer).manages }
  const numberEnv = { ...env, isDataOn: env.isOn }
  const saidAs = (error: unknown, other: CompanyModelNotTried): never => { throw error instanceof NoNumber ? new NotTried(error.why === 'other' ? other : NO_VALUE[error.why], error.message) : error }
  const side = await env.db.withOrg(orgId, (tx) => sideOf(numberEnv, tx, { reader, viewer: act.viewer }, content.id, { revision }), { userId: reader.userId, name: 'company_models.try_side' }).catch((error: unknown) => saidAs(error, 'not_connected'))
  const isLate = (): boolean => signal.aborted && signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'
  // a known answer for some rows only is held against the number by the check of the map, which can ask for these rows
  const days = known?.from !== undefined && known.to !== undefined && known.where === undefined ? { from: known.from, to: known.to } : null
  if (days !== null && side.noDays !== null) throw new NotTried('cannot', side.noDays)
  const title = `Company map: ${side.title}`.slice(0, DATA_LIMITS.titleChars)
  const value = await askSide(numberEnv, reader, { ...side, title }, days, { signal, isLate, isAway: () => undefined }).catch((error: unknown) => saidAs(error, 'failed'))
  // what is kept beside the entry has no value in its words
  const { results, numbers } = comparedWith(known?.where === undefined ? known : undefined, value === null ? null : exactOf(value), { unit: side.unit, isShown: false })
  const all: Checked[] = known?.where === undefined ? results : [{ name: 'formula', outcome: 'passed' }, { name: 'known answer', outcome: 'not_run', note: 'It is about some rows only. The check of the map looks at it.' }]
  return {
    why: null, note: all.find(({ outcome }) => outcome === 'failed')?.note ?? null, value: side.isPersonal() ? null : numbers.value, ownRows: side.isOwnRows,
    results: side.isOwnRows ? all.map((one, at) => (at === 0 ? { ...one, note: [OWN_ROWS, one.note].filter(Boolean).join(' ') } : one)) : all,
  }
}

/** What is worth keeping beside the entry. Whether a source can be asked at this moment says nothing about it. */
const KEPT: ReadonlySet<CompanyModelNotTried | null> = new Set([null, 'cannot', 'no_table', 'closed', 'refused'])
const SAID: Partial<Record<CompanyModelNotTried, string>> = { no_table: 'The source has no table with this name that can be asked.', closed: 'It counts a column that is closed in the source', refused: 'The question was refused' }

async function tryOne(env: DataEnv, map: MapEnv, orgId: string, act: Decider, id: string, signal: AbortSignal): Promise<Tried | null> {
  const from = performance.now()
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { userId: act.person.userId, name: `company_models.${name}` })
  const number = await inOrg('try_read', async (tx) => readEntry(tx, { kind: 'number', id }, await openSources(tx, act.viewer)))
  if (!number || number.removed) return null
  const { content } = number.entry
  let outcome: Outcome
  try {
    outcome = content.thing !== undefined ? await workOutOverThing(env, orgId, act, number, signal) : await workOut(env, orgId, act, await inOrg('try_place', (tx) => readyFor(env, tx, act, number)), signal)
  } catch (error) {
    if (!(error instanceof NotTried)) throw error
    const said = [SAID[error.why] ?? error.note, error.why in SAID && error.note ? `: ${error.note}` : ''].join('')
    outcome = { why: error.why, note: error.note, value: null, ownRows: false, results: [{ name: 'formula', outcome: error.why === 'cannot' ? 'failed' : 'not_run', ...(said && { note: said }) }] }
  }
  if (KEPT.has(outcome.why)) {
    await inOrg('try_keep', async (tx) => {
      const { results } = await lookAt(tx, { open: await openSources(tx, act.viewer), asker: askerOf(act.viewer), now: env.now() }, number.entry)
      await recordResults(map, tx, act, {
        from: FROM, key: { kind: 'number', id }, digest: number.digest,
        results: [...results.map(({ note, ...one }) => ({ ...one, ...(note !== null && { note }) })), ...outcome.results.map(({ findings: _, ...one }) => one)],
      })
    })
  }
  return {
    id, title: content.title, why: outcome.why, note: outcome.note?.slice(0, 2_000) ?? null, value: outcome.value?.slice(0, 200) ?? null, ...(outcome.ownRows && { ownRows: true as const }), unit: typeof content.unit === 'string' ? content.unit : null, ms: Math.round(performance.now() - from),
  }
}

export async function tryNumbers(env: DataEnv, map: MapEnv, orgId: string, act: Decider, ids: readonly string[], signal: AbortSignal): Promise<CompanyModelTried> {
  const until = AbortSignal.any([signal, AbortSignal.timeout(TOGETHER_MS)])
  const wanted = [...new Set(ids)].slice(0, L.tries)
  const found = wanted.map((): Tried | null => null)
  let next = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let at = next++; at < wanted.length; at = next++) found[at] = await tryOne(env, map, orgId, act, wanted[at]!, until)
  }))
  return { numbers: found.filter((one) => one !== null) }
}
