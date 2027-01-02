/**
 * Orders for a Runtime (STU-12): a try of a draft (STU-10), its tests (EVL-1), answers for a judge (QUA-1), what is in a test database
 * (DAT-4), which fields a company has in a system (CNX-8), or a round of simulated users (QUA-4), in an area that the Runtime's settings mark as one for tests. Whoever orders calls `makeOrder` in the transaction of the request, and reads what came of it with `readOrder`.
 *
 * A Runtime takes an order with its next question, which is open most of the time. It names what it works on in every question; after
 * `LEASE_MS` without a word the order is given to the next one. The id of the order is the id of the work, so a Runtime that gets it a
 * second time goes on with the run of the first. After three times, or when nobody took it in 15 minutes, it failed.
 *
 * What the person typed in and what came back are encrypted with the organisation's key, and go after 30 days (jobs.ts).
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_TEST_RUNTIME_LIMITS as OURS } from '@nexgile/platform-client'
import { STUDIO_LINK_LIMITS, STUDIO_LINK_TAKEN_AS, StudioLinkOrder, takesOrder, type StudioLinkAnswer, type StudioLinkFailure, type StudioLinkOrderKind } from '@nexgile/agent-spec/studio-link'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { StudioActor } from '../projects/service.ts'
import { knownVersion, openProject, tokenIdOf } from '../projects/service.ts'
import { isUnder } from '../units/store.ts'
import { LINK_OF_CHAT, LINK_OF_PINS, LINK_OF_SEEN, LINK_OF_TEXTS, standIn, stateOf, usableRuntime } from './store.ts'

/** Payload: the id of a Runtime. There is something new for it. */
export const STUDIO_LINK_CHANNEL = 'studio_link'
/** Payload: the id of an order. It ended. */
export const STUDIO_ORDERS_CHANNEL = 'studio_orders'

/** A program that says nothing of an order it took for this long does not work on it any more. */
export const LEASE_MS = 90_000
/** One that ended the program that took it, again and again, is not given to it for ever. */
export const TRIES = 3
/** The page waits for a Runtime that is connected, so a Runtime that is away for so long will not be waited for. */
export const WAITS_MS = 15 * 60_000
/** Orders of one Runtime that did not end: those that wait for it, and those that it works on, without the tries that it has taken. */
export const OPEN_ORDERS = 50
/** Tries that a Runtime has taken and that did not end. Most of them wait for a person, and take no place of what works there. */
export const OPEN_TRIES = STUDIO_LINK_LIMITS.waiting
const DAY_MS = 86_400_000
/** What a person typed into a try is gone after these days, and what came of it too. */
export const ORDER_DAYS = 30

export const ORDER_LABEL = 'studio-order'
export const ANSWER_LABEL = 'studio-answer'

/** Why an order failed: what the Runtime said, or `not_taken` and `lost`, when no Runtime asked for it or none came back with it. */
export type OrderFailure = StudioLinkFailure | 'not_taken' | 'lost' | 'key_taken_back'

/**
 * What Studio does with what an order brought, before the answer is stored: the answer that comes back is stored in its place. It runs in
 * the transaction of the answer, for an order that somebody still waits for.
 */
export type OrderKeeper = (tx: OrgTx, order: Pick<OrderState, 'id' | 'projectId' | 'version' | 'createdBy' | 'tokenId'>, answer: StudioLinkAnswer) => Promise<StudioLinkAnswer>
export type OrderKeepers = { [K in StudioLinkOrderKind]?: OrderKeeper }

export interface OrderEnv {
  audit: AuditSink
  now(): number
  encryptForOrg: EncryptForOrg
}

type Work = StudioLinkOrder extends infer O ? (O extends unknown ? Omit<O, 'id' | 'link'> : never) : never
export type NewOrder = Work & { runtimeId: string; projectId: string; version: number }

/** The first number of the messages that has what an order of this kind needs. One that needs more says so in `linkOf`. */
export const LINK_OF: Record<StudioLinkOrderKind, number> = { try: 1, tests: 1, judge: 2, tables: 3, fields: 10, text: LINK_OF_TEXTS, simulate: 8, classify: 9, groups: 11, improve: 11 }
/** A look tells of which a finding can be made, and a change that says something of a tool (EVA-7). */
export const LINK_OF_FINDINGS = 14
const saysOfTool = ({ refused, own }: Extract<Work, { do: 'improve' }>['improve']): boolean =>
  refused.some(({ edits, missing }) => missing?.kind === 'tool' || edits?.some(isLater)) || (own?.some(isLater) ?? false)
/** The judge is a program, with its text and what it sees as data (EVA-5). */
export const LINK_OF_PROGRAMS = 15
const isLater = (edit: { do: string }): boolean => edit.do === 'describe' || edit.do === 'search'
const linkOf = (work: Work): number => ((work.do === 'groups' && work.groups.signs) || (work.do === 'improve' && saysOfTool(work.improve)) ? LINK_OF_FINDINGS : work.do === 'judge' && work.program !== undefined ? LINK_OF_PROGRAMS : work.do === 'judge' && work.answers.some(({ seen }) => seen) ? LINK_OF_SEEN : work.do !== 'try' ? LINK_OF[work.do] : work.chat ? LINK_OF_CHAT : work.pins ? LINK_OF_PINS : 'step' in work.start ? 4 : LINK_OF.try)

const TOO_LARGE: Record<StudioLinkOrderKind, string> = {
  try: 'The input is too large: a try',
  tests: 'The locked cases of this project and its rows of real runs are too large: one order',
  judge: 'The answers are too large: one measurement',
  tables: 'These entries of the map are too large: one check',
  fields: 'This question is too large: one',
  text: 'This text is too large: one',
  simulate: 'This round is too large: one order',
  classify: 'The marked cases are too large: one measurement',
  groups: 'The failed tests are too large: one look at what goes wrong',
  improve: 'This change is too large: one order',
}

/** What our test Runtime does not do, because it has the connections and the models of nobody. */
const NOT_LENT: Record<Exclude<StudioLinkOrderKind, 'try'>, string> = { tests: 'The tests of a draft run', judge: 'A judge is measured', tables: 'A database is asked', fields: 'A system is asked for its fields', text: 'A text is looked at', simulate: 'Simulated users talk', classify: 'The scores of a step are measured', groups: 'What goes wrong in real work is looked at', improve: 'A change of an agent is tried' }

const refuse = (reason: string, message: string): never => {
  throw new ApiError('conflict', message, { details: { reason } })
}

/** The models of our Runtime cost us money, and it has room for so many tries at a time. */
function checkOurs({ open, today }: { open: number; today: number }): void {
  const over = (limit: string, max: number, message: string) => new ApiError('limit_reached', message, { details: { limit, max } })
  if (open >= OURS.open) throw over('studio_test_runtime_open', OURS.open, `Our test Runtime does at most ${OURS.open} tries of an organisation at the same time. Wait for one of them, or stop one.`)
  if (today >= OURS.perDay) throw over('studio_test_runtime_day', OURS.perDay, `Our test Runtime does at most ${OURS.perDay} tries of an organisation in 24 hours. Go on tomorrow, or connect a Runtime of your own.`)
}

/** Writes the order down. 409 when the Runtime would not take it, with a sentence that says what to do. `orderId`: for whoever needs its id before it is written. */
export async function makeOrder(env: OrderEnv, tx: OrgTx, actor: StudioActor, order: NewOrder, orderId: string = Bun.randomUUIDv7()): Promise<{ orderId: string }> {
  const { runtimeId, projectId, version, ...work } = order
  const project = await openProject(tx, projectId)
  await knownVersion(tx, projectId, version)
  const runtime = await usableRuntime(tx, runtimeId)
  if (!runtime) throw new ApiError('not_found', 'There is no such Runtime.')
  // ORG-3: the agents of a unit reach the systems of that unit alone
  if (!(await isUnder(tx, project.unitId, runtime.unitId)) && !(await isUnder(tx, runtime.unitId, project.unitId))) refuse('other_unit', 'This Runtime belongs to another unit than the project. Choose one of the unit of the project, or one of the whole organisation.')
  // a report lets a release be approved, and the locked cases are nobody else's to read
  if (runtime.isLent && work.do !== 'try') refuse('order_not_taken', `Our test Runtime does tries alone. ${NOT_LENT[work.do]} in a Runtime that your organisation has connected.`)
  const state = stateOf(runtime, env.now())
  if (state === 'waiting' || state === 'taken_back') refuse('runtime_not_connected', 'This Runtime is not connected. Pair it first.')
  if (state === 'silent' || !('areas' in runtime.said)) refuse('runtime_silent', 'Nothing is heard of this Runtime now. Look whether its program runs and reaches Studio.')
  const said = runtime.said as Exclude<typeof runtime.said, Record<string, never>>
  const link = linkOf(work)
  if (runtime.link! < link) refuse('runtime_too_old', 'This Runtime is too old for it. Install a newer version of it.')
  if (!takesOrder(said.takes, work.do)) refuse('order_not_taken', `The settings of this Runtime do not take this. Its administrator can add "${STUDIO_LINK_TAKEN_AS[work.do][0]}" to "studio.orders".`)
  const area = said.areas.find(({ id }) => id === work.area)
  if (!area) refuse('area_unknown', 'This Runtime has no such area.')
  if (!area!.isTest) refuse('area_not_for_tests', 'A draft runs only in an area that is marked for tests, and this one is for real work.')
  const at = new Date(env.now())
  const rowId = runtime.isLent ? await standIn(tx, runtime, at) : runtimeId
  // those of projects that are shut to the person take their place too
  const [count] = await forNobody(tx, () => tx.named('studio.orders.count')<{ open: number; tries: number; today: number }>`
    select count(*) filter (where state in ('waiting', 'taken'))::int as open, count(*) filter (where state = 'taken' and kind = 'try')::int as tries, count(*) filter (where created_at > ${new Date(at.getTime() - DAY_MS)})::int as today
    from studio_runtime_orders where org_id = ${tx.orgId} and runtime_id = ${rowId} and (${runtime.isLent} or state in ('waiting', 'taken'))`)
  if (runtime.isLent) checkOurs(count!)
  else if (count!.open - count!.tries >= OPEN_ORDERS) refuse('too_many_orders', `This Runtime has ${OPEN_ORDERS} orders that did not end. Wait for one of them, or stop one.`)
  else if (work.do === 'try' && count!.tries >= OPEN_TRIES) refuse('too_many_orders', `This Runtime has ${OPEN_TRIES} tries that did not end. Stop those that nobody needs any more, such as one that still waits for an answer.`)

  const text = JSON.stringify(StudioLinkOrder.parse({ ...work, id: orderId, link }))
  if (Buffer.byteLength(text) > STUDIO_LINK_LIMITS.orderBytes) {
    throw new ApiError('limit_reached', `${TOO_LARGE[work.do]} can have at most ${STUDIO_LINK_LIMITS.orderBytes / 1024 / 1024} MB.`, { details: { limit: 'studio_order_bytes', max: STUDIO_LINK_LIMITS.orderBytes } })
  }
  const encrypted = packEncrypted(await env.encryptForOrg(tx, { label: ORDER_LABEL, id: orderId }, text))
  await tx.named('studio.orders.insert')`
    insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_by, by_runtime, token_id, created_at, expires_at)
    values (${orderId}, ${tx.orgId}, ${rowId}, ${work.do}, ${link}, ${work.area}, ${projectId}, ${version}, ${encrypted}, ${actor.userId}, ${actor.audit.type === 'system'}, ${tokenIdOf(actor)}, ${at}, ${new Date(at.getTime() + WAITS_MS)})`
  await env.audit.record({ orgId: tx.orgId, actor: actor.audit, action: 'studio.runtime.ordered', target: { type: 'studio_runtime', id: runtimeId }, outcome: 'success', ...actor.meta, details: { kind: work.do, orderId, projectId, version } }, tx)
  await tellRuntime(tx, runtimeId)
  return { orderId }
}

export interface OrderState {
  id: string
  runtimeId: string
  kind: StudioLinkOrderKind
  area: string
  projectId: string
  version: number
  createdBy: string | null
  /** Somebody at the Runtime asked for it, and nobody of the organisation (CNX-2). */
  byRuntime: boolean
  /** The API token through which they gave it (OPN-1). */
  tokenId: string | null
  createdAt: Date
  state: 'waiting' | 'taken' | 'done' | 'failed' | 'stopped'
  /** When a Runtime took it for the first time. */
  takenAt: Date | null
  endedAt: Date | null
  failed: OrderFailure | null
}

/** The Runtime of an order, for whoever tells it something: for a row that stands for ours, ours. */
const RUNTIME = (tx: OrgTx) => tx.fragment`(select coalesce(r.stands_for, r.id) from studio_runtimes r where r.org_id = studio_runtime_orders.org_id and r.id = studio_runtime_orders.runtime_id)`
const COLUMNS = (tx: OrgTx) => tx.fragment`
  id, ${RUNTIME(tx)} as "runtimeId", kind, area, project_id as "projectId", project_version as version, created_by as "createdBy", by_runtime as "byRuntime", token_id as "tokenId", created_at as "createdAt", state, taken_at as "takenAt", ended_at as "endedAt", failed`

/** How far an order is, and what came back: the result, or the sentence that says why there is none. Null too when its Runtime is of a unit that is shut to the reader: what happened there is the unit's. */
export async function readOrder(decryptForOrg: DecryptForOrg, tx: OrgTx, orderId: string): Promise<{ order: OrderState; answer: StudioLinkAnswer | null } | null> {
  const [row] = await tx.named('studio.orders.get')<OrderState & { answer: Uint8Array | null }>`select ${COLUMNS(tx)}, answer_encrypted as answer from studio_runtime_orders where org_id = ${tx.orgId} and id = ${orderId}`
  if (!row?.runtimeId) return null
  const { answer, ...order } = row
  return { order, answer: answer ? (JSON.parse(new TextDecoder().decode(await decryptForOrg(tx, { label: ANSWER_LABEL, id: orderId }, unpackEncrypted(new Uint8Array(answer))))) as StudioLinkAnswer) : null }
}

/** Nobody waits for it any more: a Runtime that works on it hears so with its next question, and what it answers is not kept. */
export async function stopOrder(env: Pick<OrderEnv, 'audit' | 'now'>, tx: OrgTx, actor: StudioActor, orderId: string): Promise<void> {
  const [row] = await forNobody(tx, () => tx.named('studio.orders.stop')<{ runtimeId: string; kind: StudioLinkOrderKind }>`
    update studio_runtime_orders set state = 'stopped', taken_until = null, ended_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${orderId} and state in ('waiting', 'taken') returning ${RUNTIME(tx)} as "runtimeId", kind`)
  // a second click, or it ended meanwhile
  if (!row) return
  await env.audit.record({ orgId: tx.orgId, actor: actor.audit, action: 'studio.runtime.order_stopped', target: { type: 'studio_runtime', id: row.runtimeId }, outcome: 'success', ...actor.meta, details: { kind: row.kind, orderId } }, tx)
  await tellRuntime(tx, row.runtimeId)
  await tellWaiting(tx, [orderId])
}

/**
 * What a project that is deleted asked of Runtimes. Nobody can open it to stop a test round, so it would cost money until its end and nobody would read the
 * answer. How a judge of the library was measured is read there, so that goes on.
 */
export async function stopOrdersOf(env: Pick<OrderEnv, 'audit' | 'now'>, tx: OrgTx, actor: StudioActor, projectId: string): Promise<void> {
  const open = await forNobody(tx, () => tx.named('studio.orders.open_of_project')<{ id: string }>`
    select o.id from studio_runtime_orders o where o.org_id = ${tx.orgId} and o.project_id = ${projectId} and o.state in ('waiting', 'taken')
      and not exists (select 1 from studio_judge_measurements m where m.org_id = o.org_id and m.id = o.id and (m.judge_id is not null or m.ready is not null)) order by o.id`)
  for (const { id } of open) await stopOrder(env, tx, actor, id)
}

/** Every order that this Runtime did not end: its key was taken back, or another program took its place. */
export async function failOpenOrders(tx: OrgTx, runtimeId: string, why: OrderFailure, at: Date): Promise<void> {
  const gone = await forNobody(tx, () => tx.named('studio.orders.fail_open')<{ id: string }>`
    update studio_runtime_orders set state = 'failed', failed = ${why}, taken_until = null, ended_at = ${at} where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and state in ('waiting', 'taken') returning id`)
  await tellWaiting(tx, gone.map(({ id }) => id))
}

/** Wakes a Runtime whose question is open. */
export async function tellRuntime(tx: OrgTx, runtimeId: string): Promise<void> {
  await tx.named('studio.runtimes.tell')`select pg_notify(${STUDIO_LINK_CHANNEL}, ${runtimeId})`
}

/** All of the organisation, also those of a unit that is shut to the person. */
export async function tellAllRuntimes(tx: OrgTx): Promise<void> {
  await forNobody(tx, () => tx.named('studio.runtimes.tell_all')`select pg_notify(${STUDIO_LINK_CHANNEL}, id::text) from studio_runtimes where org_id = ${tx.orgId} and public_key is not null`)
}

/** Wakes who waits for the end of these orders. */
export async function tellWaiting(tx: OrgTx, orderIds: readonly string[]): Promise<void> {
  if (orderIds.length > 0) await tx.named('studio.orders.tell')`select pg_notify(${STUDIO_ORDERS_CHANNEL}, id) from unnest(${textArray(orderIds)}::text[]) as id`
}
