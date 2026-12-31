/** The jobs of the messages on phones and computers (EVR-1): sender.ts says what each does. */
import type { Db } from '@nexgile/db'
import { z } from 'zod'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { PushSender } from './sender.ts'
import { endSignedOut } from './store.ts'

const Id = z.uuid()
const Send = z.object({ org_id: Id, message_id: Id })
const Person = z.object({ org_id: Id, user_id: Id })
const Refresh = Person.extend({ group: z.string().min(1).max(300) })

const SAMPLE = '01890a5d-ac96-774b-bcce-b302099a8057'
const attempt = (ctx: JobContext) => ({ attempt: ctx.attempt, isLast: ctx.attempt >= ctx.maxAttempts })

const DAY = 86_400_000
const DELETE_BATCH = 10_000
/** How long a message is kept, what it was about, and a device that ended (the list says why it did). */
export const PUSH_KEPT_DAYS = { messages: 30, payload: 7, endedDevices: 30 } as const

export interface PushCleanup {
  messages: number
  payloads: number
  signedOut: number
  devices: number
}

/** One pass of the daily job at `now`. */
export async function runPushCleanup(db: Db, now: Date): Promise<PushCleanup> {
  const before = (days: number) => new Date(now.getTime() - days * DAY)
  const result: PushCleanup = { messages: 0, payloads: 0, signedOut: 0, devices: 0 }
  const name = 'push.cleanup'
  for (;;) {
    const rows = await db.system(
      'retention.sweep',
      (tx) => tx.named('push.cleanup_messages')`
        delete from push_messages where (org_id, id) in (select org_id, id from push_messages where created_at < ${before(PUSH_KEPT_DAYS.messages)} limit ${DELETE_BATCH}) returning 1`,
      { name },
    )
    result.messages += rows.length
    if (rows.length < DELETE_BATCH) break
  }
  await db.system(
    'retention.sweep',
    async (tx) => {
      result.payloads = (await tx.named('push.cleanup_payloads')`update push_messages set payload = null where payload is not null and created_at < ${before(PUSH_KEPT_DAYS.payload)} returning 1`).length
      result.signedOut = await endSignedOut(tx, null, now)
      result.devices = (await tx.named('push.cleanup_devices')`delete from push_devices where ended_at < ${before(PUSH_KEPT_DAYS.endedDevices)} returning 1`).length
    },
    { name },
  )
  return result
}

export function registerPushJobs(registry: JobRegistry, sender: () => PushSender): void {
  if (registry.has('push.send')) return
  registry.register('push.send', {
    samplePayload: { org_id: SAMPLE, message_id: SAMPLE },
    async handler(payload, ctx) {
      const p = Send.parse(payload)
      await sender().send(p.org_id, p.message_id, attempt(ctx))
    },
  })
  registry.register('push.answer', {
    samplePayload: { org_id: SAMPLE, message_id: SAMPLE },
    async handler(payload, ctx) {
      const p = Send.parse(payload)
      await sender().answer(p.org_id, p.message_id, attempt(ctx))
    },
  })
  registry.register('push.held', {
    samplePayload: { org_id: SAMPLE, user_id: SAMPLE },
    async handler(payload, ctx) {
      const p = Person.parse(payload)
      await sender().held(p.org_id, p.user_id, attempt(ctx))
    },
  })
  registry.register('push.refresh', {
    samplePayload: { org_id: SAMPLE, user_id: SAMPLE, group: `wait:${SAMPLE}:thread-1` },
    async handler(payload, ctx) {
      const p = Refresh.parse(payload)
      await sender().refresh(p.org_id, p.user_id, p.group, attempt(ctx))
    },
  })
  registry.register('push.cleanup', {
    samplePayload: {},
    schedule: { everySeconds: DAY / 1000 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const r = await runPushCleanup(ctx.db, ctx.now())
      ctx.log.info('Old messages and devices were deleted', { event: 'push_cleanup', messages: r.messages, payloads: r.payloads, signed_out: r.signedOut, devices: r.devices })
    },
  })
}
