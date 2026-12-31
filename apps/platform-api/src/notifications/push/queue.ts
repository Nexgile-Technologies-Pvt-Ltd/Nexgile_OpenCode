/**
 * How a notification becomes a message on the person's devices (EVR-1, docs/cloud/on-the-phone.md). `notify` puts it here in the
 * transaction of its event, for those who have a device and want this kind there; the job `push.send` (sender.ts) sends it a
 * moment later, so that somebody who has it in front of them has read it by then. `over` and `read` tell that what was sent is
 * over: the job `push.refresh` takes it back, or says what is left of it.
 */
import type { JobQueue, OrgTx, Tx } from '@nexgile/db'
import type { NotificationType } from '../catalogue.ts'
import type { RunnerEventSink } from '../../modules/runners/event-sinks.ts'
import { notificationTypeSpec } from '../catalogue.ts'
import { uuidArray } from '../preferences.ts'
import { groupOf, waitGroup } from './groups.ts'

export const PUSH_FLAG = 'cloud.push'
/** An open page of the app marks as read what is on it: one that the person looks at is not sent. */
export const PUSH_WAIT_MS = 1_500
/** How many of what the person read at once are looked for on their devices: the newest. */
const READ_LOOK = 1_000

export interface NewPush {
  type: NotificationType
  payload: Record<string, unknown>
  at: Date
  dedupeKey?: string | undefined
  /** Without `notificationId`: they do not want it in the app. */
  people: ReadonlyArray<{ userId: string; notificationId: string | null }>
}

export interface PushQueueOptions {
  jobs: Pick<JobQueue, 'enqueue'>
  /** The switch `cloud.push`. */
  isOn(orgId: string, userId?: string): boolean
  now?: () => number
}

export class PushQueue {
  constructor(private readonly o: PushQueueOptions) {}

  async add(tx: OrgTx, n: NewPush): Promise<void> {
    const kind = notificationTypeSpec(n.type).push
    // the agent did what it was asked: nothing waits in the thread any more, whatever became of the question
    if ((n.type === 'thread.finished' || n.type === 'thread.failed') && typeof n.payload.threadId === 'string') await this.over(tx, waitGroup(String(n.payload.workspaceId), n.payload.threadId))
    if (!kind) return
    const people = n.people.filter((p) => this.o.isOn(tx.orgId, p.userId))
    if (people.length === 0) return
    const reached = await tx.named('push.people')<{ user_id: string }>`select user_id from push_people(${uuidArray(people.map((p) => p.userId))}::uuid[]) as t(user_id)`
    const sendAfter = new Date(n.at.getTime() + PUSH_WAIT_MS)
    for (const { userId, notificationId } of people) {
      // with a notification, the same key again has ended there already, and one that says it anew is another message
      if (!reached.some((r) => r.user_id === userId)) continue
      const id = Bun.randomUUIDv7()
      const rows = await tx.named('push.queue')`
        insert into push_messages (org_id, id, user_id, notification_id, type, kind, group_key, dedupe_key, payload, send_after, created_at)
        values (${tx.orgId}, ${id}, ${userId}, ${notificationId}, ${n.type}, ${kind}, ${groupOf(n.type, n.payload, id)}, ${notificationId ? null : (n.dedupeKey ?? null)}, ${n.payload}::jsonb, ${sendAfter}, ${n.at})
        on conflict (org_id, user_id, dedupe_key) where dedupe_key is not null do nothing returning id`
      if (rows.length > 0) await this.o.jobs.enqueue({ kind: 'push.send', payload: { org_id: tx.orgId, message_id: id }, runAt: sendAfter, maxAttempts: PUSH_ATTEMPTS }, tx)
    }
  }

  /** What a group says is over, for everybody: a thread does not wait any more. */
  async over(tx: OrgTx, group: string): Promise<void> {
    const at = new Date(this.o.now?.() ?? Date.now())
    const rows = await tx.named('push.over')<{ userId: string; wasSent: boolean }>`
      update push_messages set status = 'closed', why = 'over', closed_at = ${at} where org_id = ${tx.orgId} and group_key = ${group} and status in ('pending', 'held', 'sent')
      returning user_id::text as "userId", sent_at is not null as "wasSent"`
    for (const userId of new Set(rows.filter((r) => r.wasSent).map((r) => r.userId))) await this.refresh(tx, { orgId: tx.orgId, userId, group })
  }

  /** The person read or archived these in the app, or a newer one says it. In a transaction of the organisation, or of the person. */
  async read(tx: Tx, notificationIds: readonly string[]): Promise<void> {
    if (notificationIds.length === 0) return
    const ids = notificationIds.toSorted().slice(-READ_LOOK)
    const rows = await tx.named('push.read')<{ orgId: string; userId: string; group: string }>`
      select distinct org_id::text as "orgId", user_id::text as "userId", group_key as "group" from push_messages where notification_id = any(${uuidArray(ids)}::uuid[]) and status = 'sent'`
    for (const r of rows) await this.refresh(tx, r)
  }

  /** The person chose other quiet hours: what they held back is looked at now. In a transaction of the person. */
  async quietChanged(tx: Tx, userId: string): Promise<void> {
    const rows = await tx.named('push.held_of')<{ orgId: string }>`select distinct org_id::text as "orgId" from push_messages where user_id = ${userId} and status = 'held'`
    for (const { orgId } of rows) await this.o.jobs.enqueue({ kind: 'push.held', payload: { org_id: orgId, user_id: userId } }, tx)
  }

  private async refresh(tx: Tx, g: { orgId: string; userId: string; group: string }): Promise<void> {
    await this.o.jobs.enqueue({ kind: 'push.refresh', payload: { org_id: g.orgId, user_id: g.userId, group: g.group }, maxAttempts: 3 }, tx)
  }
}

/** The runner's event that a thread waits for nobody any more. */
export const PUSH_RUNNER_EVENT_TYPES = ['thread.wait_over'] as const
export const pushRunnerSink =
  (push: Pick<PushQueue, 'over'>): RunnerEventSink =>
  async (event, ctx) => {
    if (event.threadId) await push.over(ctx.tx, waitGroup(ctx.workspaceId, event.threadId))
  }

/** A push service that is away is asked again for about a day. */
export const PUSH_ATTEMPTS = 14
