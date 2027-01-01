/**
 * Who hears that a hosted Runtime is not there, and that it is there again (RDY-8): its Owners and Admins, in the app and by mail, and an address of the customer's own: a mail, a call to an https address, or both.
 * All of it is written down in the transaction in which the break is, so nobody hears of it twice and nothing is forgotten. The mails go their usual way, and `sendMessages` takes the calls to their address,
 * again and again for a day. Neither waits for the other.
 *
 * A call has the three headers of the Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`), as the calls of a Runtime have them.
 */
import { createHmac, randomBytes } from 'node:crypto'
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { Notifier } from '../../../notifications/notify.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { ProviderFetch } from '../../../modules/sso/outbound.ts'
import type { KeyEnv } from '../keys.ts'
import { openSecret, sealSecret } from '../real/keys.ts'
import { addressIn, type HostedConfig, regionOf } from '../real/settings.ts'
import { whoHears } from '../real/who.ts'
import { DAY, HOUR, MINUTE } from './rule.ts'
import type { BreakRow, Watched } from './store.ts'

export const HOSTED_MESSAGE_JOB = 'studio.hosted.message'
const LABEL = 'studio-hosted-tell'

export type HostedMessage =
  | { type: 'runtime.break.began'; data: { runtime: string; began: string } }
  | { type: 'runtime.break.ended'; data: { runtime: string; began: string; ended: string; minutes: number } }
  | { type: 'runtime.work.planned'; data: { runtime: string; from: string; until: string; note: string } }
  | { type: 'runtime.test'; data: { runtime: string } }

export interface TellEnv {
  config: Pick<HostedConfig, 'regions'>
  notifier: Notifier
  now(): number
  /** A message for the customer's own https address goes out at once. */
  hurryMessages(tx: OrgTx): Promise<unknown>
}

/** The address of ours, which never changes: the receiver knows by it which Runtime is meant. */
export const runtimeOf = (config: Pick<HostedConfig, 'regions'>, { region, label }: Pick<Watched, 'region' | 'label'>): string => {
  const at = regionOf(config, region)
  return at ? addressIn(at, label) : label
}

/** For the customer's own https address, when there is one. */
export async function putMessage(tx: OrgTx, env: Pick<TellEnv, 'now' | 'hurryMessages'>, one: Pick<Watched, 'id' | 'tellUrl'>, message: HostedMessage): Promise<void> {
  if (!one.tellUrl) return
  const at = new Date(env.now())
  await tx.named('studio.hosted.put_message')`
    insert into studio_hosted_messages (org_id, id, hosted_id, body, made_at, next_at) values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${one.id}, ${JSON.stringify({ ...message, timestamp: at.toISOString() })}::text::jsonb, ${at}, ${at})`
  await env.hurryMessages(tx)
}

export async function tellBreak(tx: OrgTx, env: TellEnv, one: Watched, { id, began, ended, minutes }: BreakRow): Promise<void> {
  const { config, notifier } = env
  const [from, until] = [began.toISOString(), ended?.toISOString() ?? null]
  const key = `studio:hosted:break:${id}:${until === null ? 'began' : `ended:${until}`}`
  const recipients = await whoHears(tx, one.orderedBy)
  const payload = { from, until, minutes }
  if (recipients.length > 0) await notifier.notify(tx, { type: 'studio.hosted.break', orgId: tx.orgId, recipients, actorId: null, dedupeKey: key, payload: { hostedId: one.id, breakId: id, ...payload } })
  const runtime = runtimeOf(config, one)
  if (one.tellEmail) await notifier.notify(tx, { type: 'studio.hosted.elsewhere', orgId: tx.orgId, recipients: { email: one.tellEmail }, actorId: null, dedupeKey: `${key}:${one.tellEmail}`, payload: { runtime, what: until === null ? 'began' : 'ended', ...payload } })
  await putMessage(tx, env, one, until === null ? { type: 'runtime.break.began', data: { runtime, began: from } } : { type: 'runtime.break.ended', data: { runtime, began: from, ended: until, minutes } })
}

// ── the customer's own https address ─────────────────────────────────────────

export const newTellSecret = (): string => `whsec_${randomBytes(32).toString('base64')}`
export const sealTellSecret = (env: KeyEnv, tx: OrgTx, hostedId: string, secret: string): Promise<Uint8Array> => sealSecret(env, tx, LABEL, hostedId, secret)
export const openTellSecret = (env: KeyEnv, tx: OrgTx, hostedId: string, sealed: Uint8Array): Promise<string> => openSecret(env, tx, LABEL, hostedId, sealed)

export function signed(secret: string, id: string, at: number, body: string): Record<string, string> {
  const timestamp = String(Math.floor(at / 1000))
  const digest = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64')
  return { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${digest}` }
}

/** After each try that nobody took. After a day it is given up. */
const AGAIN_MS = [10_000, 30_000, MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR]
const GIVE_UP_MS = DAY

export interface MessageEnv extends KeyEnv {
  db: Db
  queue: Pick<JobQueue, 'enqueue'>
  fetch: ProviderFetch
  logger: Logger
  now(): number
}

interface Due {
  orgId: string
  id: string
  body: string
  tries: number
  madeAt: Date
  url: string | null
  secret: Uint8Array | null
  hostedId: string
}

/** Every message whose time has come, once. It holds none while it sends: a program that is killed in between sends it again, with the same `webhook-id`. */
export async function sendMessages(env: MessageEnv, most = 200): Promise<number> {
  const at = new Date(env.now())
  const due = await env.db.system(
    'studio.hosted',
    (tx) => tx.named('studio.hosted.messages_due')<Due>`
      with next as materialized (select org_id, id from studio_hosted_messages where next_at <= ${at} order by next_at limit ${most} for update skip locked),
      due as (
        update studio_hosted_messages m set next_at = ${new Date(at.getTime() + MINUTE)}, tries = m.tries + 1 from next
        where m.org_id = next.org_id and m.id = next.id returning m.org_id, m.id, m.hosted_id, m.body, m.tries, m.made_at
      )
      select d.org_id as "orgId", d.id, d.body::text as body, d.tries, d.made_at as "madeAt", d.hosted_id as "hostedId", w.tell_url as url, w.tell_secret_encrypted as secret
      from due d join studio_hosted_watch w on w.org_id = d.org_id and w.hosted_id = d.hosted_id order by d.made_at, d.id`,
    { name: 'studio.hosted.messages_due' },
  )
  await Promise.all(due.map((one) => send(env, one)))
  return due.length
}

async function send(env: MessageEnv, { orgId, id, body, tries, madeAt, url, secret, hostedId }: Due): Promise<void> {
  let problem: string | null = null
  if (url && secret) {
    try {
      const key = await env.db.withOrg(orgId, (tx) => openTellSecret(env, tx, hostedId, secret), { name: 'studio.hosted.tell_secret' })
      const answer = await env.fetch(url, { method: 'POST', body, headers: signed(key, id, env.now(), body), redirect: 'manual' })
      if (answer.status < 200 || answer.status >= 300) problem = `HTTP ${answer.status}`
    } catch (err) {
      problem = err instanceof Error && err.name === 'TimeoutError' ? 'no answer in time' : 'not reached'
    }
  } else problem = 'no address'
  const now = env.now()
  const isOver = problem !== null && (!url || now - madeAt.getTime() >= GIVE_UP_MS)
  const next = problem === null || isOver ? null : new Date(now + AGAIN_MS[Math.min(tries, AGAIN_MS.length) - 1]!)
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('studio.hosted.message_sent')`update studio_hosted_messages set next_at = ${next}, taken_at = case when ${problem === null} then ${new Date(now)}::timestamptz end, problem = ${problem} where org_id = ${orgId} and id = ${id}`
      if (next) await env.queue.enqueue({ kind: HOSTED_MESSAGE_JOB, orgId, payload: {}, runAt: next }, tx)
    },
    { name: 'studio.hosted.message_sent' },
  )
  if (isOver) env.logger.warn('A message about a hosted Runtime was given up', { event: 'studio_hosted_message_lost', hosted_id: hostedId, org_id: orgId, tries, reason: problem })
}
