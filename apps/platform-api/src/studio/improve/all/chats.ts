/**
 * Chats and addresses of an organisation's own that hear of findings (EVA-8, docs/agents/improve.md#chats). An address is a secret: whoever has it can write
 * there, so it is encrypted and never shown again, and only its host stands on the page. What goes there is written down in the transaction in which it is so, and
 * `sendToChats` sends it, again and again for some hours when nobody takes it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  STUDIO_ALL_FINDINGS_LIMITS as L, type StudioChatAdd, type StudioChatAdded, type StudioChatChange, type StudioChatNews, type StudioChatProblem, type StudioChatTried, type StudioFindingChat, type StudioFindingChatKind,
} from '@nexgile/platform-client'
import type { AuditSink } from '../../../audit/sink.ts'
import { ApiError } from '../../../http/errors.ts'
import { safeFetch, SafeFetchError, type SafeFetchOptions } from '../../../http/safe-fetch.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../../notifications/email-data.ts'
import type { Logger } from '../../../observability/logger.ts'
import { newTellSecret, signed } from '../../hosted/watch/tell.ts'
import type { StudioActor } from '../../projects/service.ts'
import { namesOf } from '../../units/store.ts'
import { dueWhereOn } from '../../../jobs/whose-turn.ts'
import { isTimeZone, wrongZone } from '../days.ts'
import { open, seal } from '../sealed.ts'
import { bodyFor, type ChatMessage, type ChatPlace } from './chat-words.ts'
import * as db from './chats-store.ts'

/** What is encrypted, each with its own word, so that one cannot take the place of the other. */
export const ADDRESS_LABEL = 'studio-finding-chat'
export const SECRET_LABEL = 'studio-finding-chat-secret'

export interface ChatsEnv {
  now(): number
  audit: AuditSink
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}
type Person = StudioActor & { userId: string }

export const chatJson = (row: db.ChatRow): StudioFindingChat => ({
  id: row.id, kind: row.kind, name: row.name, unit: row.unitId === null ? null : { id: row.unitId, name: row.unitName! }, host: row.host, tells: row.tells, atHour: row.atHour, timeZone: row.timeZone, isOn: row.isOn, version: row.version,
  workedAt: row.workedAt?.toISOString() ?? null, problem: row.problem === null ? null : { why: row.problem, at: row.problemAt!.toISOString() },
})

const missing = () => new ApiError('not_found', 'There is no such chat.')
const record = (env: ChatsEnv, tx: OrgTx, by: StudioActor, action: 'studio.finding_chat.added' | 'studio.finding_chat.changed' | 'studio.finding_chat.deleted', { id, kind, name, host, tells, isOn }: Pick<db.ChatRow, 'id' | 'kind' | 'name' | 'host' | 'tells' | 'isOn'>) =>
  env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_finding_chat', id }, outcome: 'success', ...by.meta, details: { kind, title: name, host, tells, isOn } }, tx)

async function checkPlace(tx: OrgTx, { unitId, timeZone }: { unitId?: string | null | undefined; timeZone?: string | undefined }): Promise<void> {
  if (timeZone !== undefined && !isTimeZone(timeZone)) throw wrongZone('body.timeZone')
  if (unitId && (await namesOf(tx, [unitId])).length === 0) throw new ApiError('validation_failed', 'There is no such unit.', { details: [{ path: 'body.unitId', message: 'is no unit of this organisation' }] })
}

/** For so long the same chat again is a second press, because the answer to the first one never came. */
const SAME_PRESS_MS = 10 * 60_000
/** The chat that the same person has just added with the same words. Its secret was shown to nobody else, and it is the same one again. */
async function justAdded(env: ChatsEnv, tx: OrgTx, { kind, address, name, unitId, tells, atHour, timeZone, isOn }: StudioChatAdd, by: string): Promise<StudioChatAdded | null> {
  const said = (one: Pick<StudioChatAdd, 'unitId' | 'tells' | 'atHour' | 'timeZone' | 'isOn'>) => JSON.stringify([one.unitId, [...one.tells].sort(), one.atHour, one.timeZone, one.isOn])
  for (const row of await db.chatsAddedSince(tx, { kind, name, host: new URL(address).host }, by, new Date(env.now() - SAME_PRESS_MS))) {
    if (said(row) !== said({ unitId, tells, atHour, timeZone, isOn }) || (await open(env, tx, ADDRESS_LABEL, row.id, row.address)) !== address) continue
    return { chat: chatJson(row), secret: row.secret && (await open<string>(env, tx, SECRET_LABEL, row.id, row.secret)) }
  }
  return null
}

export async function addChat(env: ChatsEnv, tx: OrgTx, actor: Person, chat: StudioChatAdd): Promise<StudioChatAdded> {
  const { kind, address, ...fields } = chat
  await checkPlace(tx, fields)
  const there = await db.lockChats(tx)
  const same = await justAdded(env, tx, chat, actor.userId)
  if (same) return same
  if (there >= L.chats) throw new ApiError('conflict', `An organisation has at most ${L.chats} chats and addresses for findings. Delete one that nobody reads.`, { details: { reason: 'limit' } })
  const id = Bun.randomUUIDv7()
  const secret = kind === 'webhook' ? newTellSecret() : null
  await db.insertChat(tx, {
    ...fields, id, kind, host: new URL(address).host, address: await seal(env, tx, ADDRESS_LABEL, id, address), secret: secret === null ? null : await seal(env, tx, SECRET_LABEL, id, secret),
  }, actor.userId, new Date(env.now()))
  const row = (await db.findChat(tx, id))!
  await record(env, tx, actor, 'studio.finding_chat.added', row)
  return { chat: chatJson(row), secret }
}

export async function changeChat(env: ChatsEnv, tx: OrgTx, actor: Person, id: string, { version, address, ...change }: StudioChatChange): Promise<StudioFindingChat> {
  await checkPlace(tx, change)
  const before = await db.findChat(tx, id)
  if (!before) throw missing()
  const set = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as Partial<Pick<db.ChatRow, 'name' | 'unitId' | 'tells' | 'atHour' | 'timeZone' | 'isOn'>>
  const next = { ...before, ...set, host: address === undefined ? before.host : new URL(address).host }
  const isDone = await db.updateChat(tx, id, { ...next, address: address === undefined ? null : await seal(env, tx, ADDRESS_LABEL, id, address) }, version, actor.userId, new Date(env.now()))
  if (!isDone) throw new ApiError('conflict', 'Somebody else has changed this chat in the meantime. Look at it again.', { details: { reason: 'changed', version: before.version } })
  const row = (await db.findChat(tx, id))!
  await record(env, tx, actor, 'studio.finding_chat.changed', row)
  return chatJson(row)
}

export async function deleteChat(env: ChatsEnv, tx: OrgTx, actor: Person, id: string): Promise<void> {
  const row = await db.findChat(tx, id)
  if (!row) throw missing()
  await db.deleteChat(tx, id)
  await record(env, tx, actor, 'studio.finding_chat.deleted', row)
}

/** Writes down what the chats of the unit of this project hear. */
export async function tellChats(tx: OrgTx, { what, projectId, key, payload, at }: { what: Exclude<StudioChatNews, 'digest'>; projectId: string; key: string; payload: ChatMessage; at: Date }): Promise<void> {
  await db.insertSends(tx, { what, projectId, key: `${what}:${key}`, payload, at })
}

// ── the way out ──────────────────────────────────────────────────────────────

export type ChatRules = Pick<SafeFetchOptions, 'resolve' | 'fetch' | 'timeoutMs' | 'allowAddresses'>
let rules: ChatRules = {}
export const chatRules = (): ChatRules => rules
/** For tests: a network in memory. NODE_ENV=test only. */
export function setChatRulesForTests(own: ChatRules | null): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('setChatRulesForTests is only for NODE_ENV=test')
  rules = own ?? {}
}

const ANSWERS_WITHIN_MS = 10_000
interface Way {
  kind: StudioFindingChatKind
  address: string
  secret: string | null
}
/** Null: it was taken. */
async function send({ kind, address, secret }: Way, id: string, body: string, now: number, own: ChatRules): Promise<StudioChatProblem | null> {
  try {
    const { status } = await safeFetch(address, {
      out: 'chat',
      method: 'POST', body, timeoutMs: ANSWERS_WITHIN_MS, readBody: false, headers: secret === null || kind !== 'webhook' ? { 'content-type': 'application/json' } : signed(secret, id, now, body), ...own,
    })
    if (status >= 200 && status < 300) return null
    return status === 404 || status === 410 ? 'gone' : status === 429 || status >= 500 ? 'failed' : 'refused'
  } catch (error) {
    if (!(error instanceof SafeFetchError)) throw error
    return error.reason === 'redirect' ? 'moved' : error.reason === 'dns_failed' || error.reason === 'timeout' || error.reason === 'network' || error.reason === 'too_large' ? 'not_reached' : 'not_allowed'
  }
}

async function wayTo(env: Pick<ChatsEnv, 'decryptForOrg'>, tx: OrgTx, id: string): Promise<Way | null> {
  const row = await db.secretsOf(tx, id)
  return row && { kind: row.kind, address: await open<string>(env, tx, ADDRESS_LABEL, id, row.address), secret: row.secret && (await open<string>(env, tx, SECRET_LABEL, id, row.secret)) }
}
async function placeOf(tx: OrgTx, publicUrl: string): Promise<ChatPlace> {
  const [org] = await tx.named('studio.findings.org')<{ name: string; slug: string; detail: string | null }>`select name, slug, settings->'notifications'->>'emailDetail' as detail from organizations where id = ${tx.orgId}`
  return { publicUrl, orgSlug: org!.slug, orgName: org!.name, detail: org!.detail === 'minimal' ? 'minimal' : 'full' }
}

export interface SendEnv extends Pick<ChatsEnv, 'now' | 'decryptForOrg'> {
  db: Db
  publicUrl: string
}
/** A message that says that nothing is wrong, now. */
export async function tryChat(env: SendEnv, orgId: string, userId: string, id: string): Promise<StudioChatTried> {
  const found = await env.db.withOrg(orgId, async (tx) => ((await db.findChat(tx, id)) ? { way: (await wayTo(env, tx, id))!, place: await placeOf(tx, env.publicUrl) } : null), { userId, name: 'studio.findings.try_chat' })
  if (!found) throw missing()
  const now = env.now()
  const problem = await send(found.way, Bun.randomUUIDv7(), bodyFor(found.way.kind, { what: 'test' }, found.place, new Date(now)), now, chatRules())
  await env.db.withOrg(orgId, (tx) => db.putAnswer(tx, id, problem, new Date(env.now())), { userId, name: 'studio.findings.chat_tried' })
  return { problem }
}

const MINUTE_MS = 60_000
/** After each try that nobody took. After the last one it is given up: the next message says what waits then. */
const AGAIN_MS = [MINUTE_MS, 5 * MINUTE_MS, 30 * MINUTE_MS, 120 * MINUTE_MS, 360 * MINUTE_MS]
/** Another try changes nothing, until somebody changes the address. */
const FOR_GOOD: ReadonlySet<StudioChatProblem> = new Set(['not_allowed', 'moved', 'gone'])
/** One send holds its message for so long. */
const HELD_MS = 2 * MINUTE_MS
const SIDE_BY_SIDE = 8

/** Everything whose time has come. No transaction waits for another company. */
export async function sendToChats(env: SendEnv & { enabled: (orgId: string) => boolean; logger: Pick<Logger, 'warn'>; signal?: AbortSignal | undefined }, most = 200): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 }
  const due = await dueWhereOn(most, env.enabled, (without, limit) => env.db.system('studio.improve', (tx) => db.dueSends(tx, new Date(env.now()), limit, without), { name: 'studio.findings.sends_due' }))
  const next = async (): Promise<void> => {
    for (let one = due.shift(); one && !env.signal?.aborted; one = due.shift()) {
      try {
        const isSent = await sendOne(env, one)
        if (isSent !== null) out[isSent ? 'sent' : 'failed']++
      } catch (err) {
        // one message never keeps the others back; it is due again when its time is over
        out.failed++
        env.logger.warn('A message about findings failed', { event: 'studio.findings.send_failed', org_id: one.orgId, send_id: one.id, err })
      }
    }
  }
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, next))
  return out
}
async function sendOne(env: SendEnv, { orgId, id }: db.DueSend): Promise<boolean | null> {
  const now = new Date(env.now())
  const held = await env.db.withOrg(orgId, async (tx) => {
    const mine = await db.holdSend(tx, id, now, new Date(now.getTime() + HELD_MS))
    if (!mine) return null
    if (mine.isStale) {
      await db.putSent(tx, mine, { problem: null, nextAt: null, isStale: true }, now)
      return null
    }
    return { ...mine, way: (await wayTo(env, tx, mine.chatId))!, place: await placeOf(tx, env.publicUrl) }
  }, { name: 'studio.findings.send_hold' })
  if (!held) return null
  const problem = await send(held.way, held.id, bodyFor(held.way.kind, held.payload as unknown as ChatMessage, held.place, held.madeAt), env.now(), chatRules())
  const at = new Date(env.now())
  const wait = problem === null || FOR_GOOD.has(problem) ? undefined : AGAIN_MS[held.tries - 1]
  await env.db.withOrg(orgId, (tx) => db.putSent(tx, held, { problem, nextAt: wait === undefined ? null : new Date(at.getTime() + wait) }, at), { name: 'studio.findings.send_put' })
  return problem === null
}
