/**
 * What is new about findings, once a day or once a week in one message (EVA-8, docs/agents/improve.md#messages): the job `studio.findings.tell`, once a minute. A
 * person gets one message for each organisation, however many agents they look after, at the hour of their own time zone. A day on which nothing is new is
 * quiet, and what waits is said again after a week. The same for chats. It also sends what waits for chats, and adds up what looks have cost that a person began.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../../jobs/registry.ts'
import type { NotificationPayload } from '../../../notifications/catalogue.ts'
import type { Notifier } from '../../../notifications/notify.ts'
import type { Logger } from '../../../observability/logger.ts'
import { dueWhereOn } from '../../../jobs/whose-turn.ts'
import { titleIn } from '../findings-store.ts'
import { type ChatMessage, } from './chat-words.ts'
import { sendToChats, type SendEnv } from './chats.ts'
import { dropSends, insertDigestSend } from './chats-store.ts'
import { countByHand } from './costs.ts'
import * as db from './digest-store.ts'

export const FINDINGS_TELL_JOB = 'studio.findings.tell'
const EVERY_SECONDS = 60
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
/** In one minute. The others are due in the next one. */
const IN_A_ROUND = 500
/** What happens while the message is made may not be seen by it yet, so it says what was so a moment ago, and the next one says the rest. */
const MOMENT_MS = 2 * MINUTE_MS
/** What waits is said again after so long, when nothing else is new. */
const AGAIN_MS = 7 * DAY_MS
const NAMED = 10
/** Messages for chats that are over are kept for so long. */
const KEPT_MS = 30 * DAY_MS

export interface DigestEnv extends SendEnv {
  notifier: Pick<Notifier, 'notify'>
  /** `studio.enabled` and `studio.gaps.qua` for the organisation. */
  enabled: (orgId: string) => boolean
  logger: Pick<Logger, 'warn'>
  signal?: AbortSignal
}

type Digest = NotificationPayload<'studio.findings.digest'>
/** Null: there is nothing to say. */
export function digestOf(news: readonly db.AgentNews[], { every, ofAll, sentAt }: Pick<db.HeldDigest, 'every' | 'ofAll' | 'sentAt'>, now: Date): Digest | null {
  const sum = (of: (one: db.AgentNews) => number): number => news.reduce((n, one) => n + of(one), 0)
  const [fresh, back, proposals, needs, late] = [sum((one) => one.fresh), sum((one) => one.back), sum((one) => one.proposals), sum((one) => one.needs), sum((one) => one.late)]
  const isNew = fresh + back + sum((one) => one.newer) > 0
  const waits = proposals + needs + late > 0 && (!sentAt || now.getTime() - sentAt.getTime() >= AGAIN_MS)
  if (!isNew && !waits) return null
  const cut = (text: string): string => text.slice(0, 200)
  return {
    every, ofAll, fresh, back, proposals, needs, late,
    agents: news.slice(0, NAMED).map(({ project, agent, title, open, worst }) => ({ name: cut(project), agent: (titleIn(title) ?? agent) && cut((titleIn(title) ?? agent)!), open, worst })),
    moreAgents: Math.max(0, news.length - NAMED), moreOpen: news.slice(NAMED).reduce((n, { open }) => n + open, 0),
  }
}

async function tellPerson(env: DigestEnv, tx: OrgTx, userId: string): Promise<number> {
  const now = new Date(env.now())
  const held = await db.holdPerson(tx, userId, now)
  if (!held) return 0
  const until = new Date(now.getTime() - MOMENT_MS)
  // the transaction is theirs: what they may not see is in no number
  const digest = digestOf(await db.newsFor(tx, { reader: userId, ofAll: held.ofAll }, held, until), held, now)
  const { queuedEmails, created } = digest
    ? await env.notifier.notify(tx, { type: 'studio.findings.digest', orgId: tx.orgId, recipients: [userId], actorId: null, dedupeKey: `studio:findings:digest:${held.on}`, payload: digest })
    : { queuedEmails: 0, created: 0 }
  await db.putPersonTold(tx, userId, held, until, digest ? now : null)
  return queuedEmails + created > 0 ? 1 : 0
}
async function tellChat(env: DigestEnv, tx: OrgTx, id: string): Promise<number> {
  const now = new Date(env.now())
  const held = await db.holdChat(tx, id, now)
  if (!held) return 0
  const until = new Date(now.getTime() - MOMENT_MS)
  const digest = digestOf(await db.newsFor(tx, { chatId: id }, held, until), held, now)
  if (digest) await insertDigestSend(tx, id, `digest:${held.on}`, { what: 'digest', ...digest } satisfies ChatMessage, now)
  await db.putChatTold(tx, id, held, until)
  return digest ? 1 : 0
}

export interface Told {
  people: number
  chats: number
  sent: number
  failed: number
}
/** Everything that is due now, once. */
export async function tellOfFindings(env: DigestEnv): Promise<Told> {
  const out: Told = { people: 0, chats: 0, sent: 0, failed: 0 }
  const now = new Date(env.now())
  const find = (of: typeof db.duePeople) => dueWhereOn(IN_A_ROUND, env.enabled, (without, limit) => env.db.system('studio.improve', (tx) => of(tx, now, limit, without), { name: 'studio.findings.digests_due' }))
  const due = { people: await find(db.duePeople), chats: await find(db.dueChats) }
  const each = async (those: readonly db.DueDigest[], tell: (one: db.DueDigest) => Promise<void>): Promise<void> => {
    for (const one of those) {
      if (env.signal?.aborted) return
      try {
        await tell(one)
      } catch (err) {
        // one person never keeps the others from their message; the next minute tries it again
        out.failed++
        env.logger.warn('A message about the findings of the day failed', { event: 'studio.findings.digest_failed', org_id: one.orgId, to: one.id, err })
      }
    }
  }
  await each(due.people, async ({ orgId, id }) => void (out.people += await env.db.withOrg(orgId, (tx) => tellPerson(env, tx, id), { userId: id, name: 'studio.findings.digest' })))
  await each(due.chats, async ({ orgId, id }) => void (out.chats += await env.db.withOrg(orgId, (tx) => tellChat(env, tx, id), { name: 'studio.findings.chat_digest' })))
  const { sent, failed } = await sendToChats(env)
  await env.db.system('studio.improve', async (tx) => {
    await countByHand(tx)
    await dropSends(tx, new Date(now.getTime() - KEPT_MS))
  }, { name: 'studio.findings.costs' })
  return { ...out, sent, failed: out.failed + failed }
}

export function registerFindingsTell(registry: JobRegistry, envOf: () => Omit<DigestEnv, 'signal'>): void {
  if (registry.has(FINDINGS_TELL_JOB)) return
  registry.register(FINDINGS_TELL_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { people, chats, sent, failed } = await tellOfFindings({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime(), signal: ctx.signal })
      if (people + chats + sent + failed > 0) ctx.log.info('People and chats were told of the findings of agents', { event: FINDINGS_TELL_JOB, people, chats, sent, failed })
    },
  })
}
