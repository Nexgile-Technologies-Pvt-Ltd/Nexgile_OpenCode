/**
 * Tries of a draft in the database (STU-10; migration 0366_studio_tries.sql says what each column is). Rules are in service.ts and told.ts.
 * Every function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import type { StudioTry, StudioTryStart, StudioTryState } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import { person } from '../projects/store.ts'
import type { OrderFailure, OrderState } from '../runtimes/orders.ts'

/** What is encrypted, each with its own word, so that one cannot take the place of another. */
export const STEP_LABEL = 'studio-try-step'
export const SAID_LABEL = 'studio-try-said'
export const SAID_PROBLEM_LABEL = 'studio-try-said-problem'
export const CHAT_TITLE_LABEL = 'studio-try-chat-title'

export interface TryRow {
  id: string
  groupId: string
  version: number
  startKind: StudioTryStart['kind']
  startId: string
  startStep: string | null
  model: string | null
  runtimeId: string
  runtimeName: string
  runtimeConsole: string | null
  area: string
  fromTry: string | null
  fromStep: string | null
  createdBy: string | null
  createdByName: string | null
  tokenName: string | null
  createdAt: Date
  takenAt: Date | null
  endedAt: Date | null
  order: OrderState['state']
  failed: OrderFailure | null
  ended: 'done' | 'failed' | 'overdue' | 'canceled' | null
  costUsd: string | null
  changes: number
  isCut: boolean
  pins: number
  /** Of a message to an agent (CHT-6): its conversation, and its number in it. */
  chatId: string | null
  chatTurn: number | null
}

export function stateOfTry({ order, ended }: Pick<TryRow, 'order' | 'ended'>): StudioTryState {
  if (order === 'taken') return 'running'
  if (order === 'done') return ended ?? 'not_run'
  return order === 'failed' ? 'not_run' : order
}

export const startOf = ({ startKind: kind, startId: id, startStep }: Pick<TryRow, 'startKind' | 'startId' | 'startStep'>): StudioTryStart => (kind === 'step' ? { kind, id, step: startStep! } : { kind, id })

export const isOver = (state: StudioTryState): boolean => state !== 'waiting' && state !== 'running'

export const tryJson = (row: TryRow): StudioTry => ({
  id: row.id,
  group: row.groupId,
  version: row.version,
  start: startOf(row),
  model: row.model,
  runtime: { id: row.runtimeId, name: row.runtimeName, console: row.runtimeConsole },
  area: row.area,
  from: row.fromStep === null ? null : { tryId: row.fromTry, step: row.fromStep },
  startedBy: person(row.createdBy, row.createdByName, row.tokenName),
  startedAt: row.createdAt.toISOString(),
  takenAt: row.takenAt?.toISOString() ?? null,
  endedAt: row.endedAt?.toISOString() ?? null,
  state: stateOfTry(row),
  costUsd: row.costUsd,
  pins: row.pins,
  ...(row.chatId !== null && { chat: { id: row.chatId, turn: row.chatTurn! } }),
})

const triesWith = (tx: OrgTx) => tx.fragment`
  t.id, t.group_id as "groupId", o.project_version as version, t.start_kind as "startKind", t.start_id as "startId", t.start_step as "startStep", t.model, coalesce(r.stands_for, r.id) as "runtimeId", r.name as "runtimeName", case when r.public_key is not null then r.console_address end as "runtimeConsole", o.area,
  t.from_try as "fromTry", t.from_step as "fromStep", o.created_by as "createdBy", u.display_name as "createdByName", api_token_name(o.org_id, o.token_id) as "tokenName", o.created_at as "createdAt", o.taken_at as "takenAt", o.ended_at as "endedAt",
  o.state as "order", o.failed, t.ended, trim_scale(t.cost_usd)::text as "costUsd", t.changes, t.is_cut as "isCut", t.pins, t.chat_id as "chatId", t.chat_turn as "chatTurn"
  from studio_tries t join studio_runtime_orders o on o.org_id = t.org_id and o.id = t.id join studio_runtimes r on r.org_id = o.org_id and r.id = o.runtime_id left join users u on u.id = o.created_by`

/** Those that are no message to an agent. The newest first, only those before the try `before` when it is given. */
export function listTries(tx: OrgTx, projectId: string, before: string | null, limit: number): Promise<TryRow[]> {
  return tx.named('studio.tries.list')<TryRow>`select ${triesWith(tx)} where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.chat_id is null ${before === null ? tx.fragment`` : tx.fragment`and t.id < ${before}`} order by t.id desc limit ${limit}`
}

export async function findTry(tx: OrgTx, projectId: string, id: string): Promise<TryRow | null> {
  const [row] = await tx.named('studio.tries.get')<TryRow>`select ${triesWith(tx)} where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.id = ${id}`
  return row ?? null
}

/** The tries of a conversation, the oldest first. `only`: these of them. */
export function triesOfChat(tx: OrgTx, projectId: string, chat: string | readonly string[], only: readonly string[] | null = null): Promise<TryRow[]> {
  return tx.named('studio.tries.chat')<TryRow>`
    select ${triesWith(tx)} where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.chat_id = any(${textArray(typeof chat === 'string' ? [chat] : chat)}::uuid[]) ${only === null ? tx.fragment`` : tx.fragment`and t.id = any(${textArray(only)}::uuid[])`} order by t.id`
}

/** The tries that were started together, in the order in which they were asked for. */
export const listTogether = async (tx: OrgTx, projectId: string, groupId: string): Promise<string[]> =>
  (await tx.named('studio.tries.together')<{ id: string }>`select id from studio_tries where org_id = ${tx.orgId} and project_id = ${projectId} and group_id = ${groupId} and id >= ${groupId} order by id`).map(({ id }) => id)

export interface NewTry {
  id: string
  projectId: string
  groupId: string
  start: StudioTryStart
  model: string | null
  from: { tryId: string; step: string } | null
  /** How many pinned answers it has. */
  pins: number
  /** `title`: encrypted, for the first try of the message. */
  chat?: { id: string; turn: number; title: Uint8Array | null }
}

export async function insertTry(tx: OrgTx, { id, projectId, groupId, start, model, from, pins, chat }: NewTry): Promise<void> {
  await tx.named('studio.tries.insert')`
    insert into studio_tries (org_id, id, project_id, group_id, start_kind, start_id, start_step, model, from_try, from_step, pins, chat_id, chat_turn, chat_title_encrypted)
    values (${tx.orgId}, ${id}, ${projectId}, ${groupId}, ${start.kind}, ${start.id}, ${start.kind === 'step' ? start.step : null}, ${model}, ${from?.tryId ?? null}, ${from?.step ?? null}, ${pins},
      ${chat?.id ?? null}, ${chat?.turn ?? null}, ${chat?.title ?? null})`
}

/** By which a step is found, because its key can have a value of the data in it. */
export const hashOfKey = (key: string): string => new Bun.CryptoHasher('sha256').update(key).digest('hex')

export const openStep = async (decryptForOrg: DecryptForOrg, tx: OrgTx, tryId: string, keyHash: string, step: Uint8Array): Promise<TryStep> =>
  JSON.parse(new TextDecoder().decode(await decryptForOrg(tx, { label: STEP_LABEL, id: `${tryId}:${keyHash}` }, unpackEncrypted(new Uint8Array(step))))) as TryStep

/** One step of a try, as it was told last. Null: it has none with this key. */
export async function readStep(decryptForOrg: DecryptForOrg, tx: OrgTx, tryId: string, key: string): Promise<TryStep | null> {
  const keyHash = hashOfKey(key)
  const [row] = await tx.named('studio.tries.step')<{ step: Uint8Array }>`select step_encrypted as step from studio_try_steps where org_id = ${tx.orgId} and try_id = ${tryId} and key_hash = decode(${keyHash}, 'hex')`
  return row ? openStep(decryptForOrg, tx, tryId, keyHash, row.step) : null
}

/** The steps that were written after `after`, the oldest writing first, as many as fit into `most` bytes and at least one. */
export async function stepsAfter(tx: OrgTx, tryId: string, after: number, most: number): Promise<Array<{ keyHash: string; place: number; change: number; step: Uint8Array }>> {
  return tx.named('studio.tries.steps')<{ keyHash: string; place: number; change: number; step: Uint8Array }>`
    with next as (
      select key_hash, change, sum(octet_length(step_encrypted)) over (order by change) as bytes from studio_try_steps where org_id = ${tx.orgId} and try_id = ${tryId} and change > ${after})
    select encode(s.key_hash, 'hex') as "keyHash", s.place, s.change, s.step_encrypted as step from studio_try_steps s join next n on n.key_hash = s.key_hash
    where s.org_id = ${tx.orgId} and s.try_id = ${tryId} and (n.bytes <= ${most} or n.change = (select min(change) from next)) order by s.change`
}

export interface SaidRow {
  tryId: string
  number: number
  said: Uint8Array
  by: string | null
  byName: string | null
  at: Date
  heardAt: Date | null
  problem: Uint8Array | null
}

export function listSaid(tx: OrgTx, tries: readonly string[]): Promise<SaidRow[]> {
  return tx.named('studio.tries.said')<SaidRow>`
    select s.try_id as "tryId", s.number, s.said_encrypted as said, s.said_by as by, u.display_name as "byName", s.said_at as at, s.heard_at as "heardAt", s.problem_encrypted as problem
    from studio_try_said s left join users u on u.id = s.said_by where s.org_id = ${tx.orgId} and s.try_id = any(${textArray(tries)}::uuid[]) order by s.try_id, s.number`
}
