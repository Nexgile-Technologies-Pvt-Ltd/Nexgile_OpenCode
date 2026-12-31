/**
 * The jobs of Studio's assistant (STU-3): an answer whose server went away is ended (`studio.assistant.watchdog`, one for each answer), and
 * chats go for good (`studio.assistant.purge`, daily): a deleted one a day later, and one that nobody used for as long as a chat of Specs
 * may lie (`SPECS_AGENT_CHAT_RETENTION_DAYS`). A document that no message took goes after a day too. What a person accepted is in the versions of the project and stays.
 */
import type { Db } from '@nexgile/db'
import { STUDIO_ASSISTANT_LIMITS as L } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import { purgeDocuments } from './documents.ts'
import { dueOfWaiting, registerStudioLineJob } from './in-line.ts'
import { finish, STUDIO_WATCHDOG_JOB, WATCHDOG_AFTER_MS, type AssistantEnv } from './service.ts'
import { purgeChats } from './store.ts'
import { isAnswerHere } from './turns.ts'

export const STUDIO_CHAT_PURGE_JOB = 'studio.assistant.purge'
const BATCH = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function purgeAssistantChats(db: Db, nowMs: number, retentionDays: number): Promise<number> {
  const due = { deletedBefore: new Date(nowMs - L.deletedHours * 3_600_000), unusedBefore: new Date(nowMs - retentionDays * 86_400_000) }
  let gone = 0
  for (;;) {
    const orgs = await db.system(
      'retention.sweep',
      (tx) => tx.named('studio.assistant.purge_due')<{ orgId: string }>`
        select distinct org_id as "orgId" from studio_chats where deleted_at < ${due.deletedBefore} or updated_at < ${due.unusedBefore}
        union select org_id from studio_chat_documents where chat_id is null and created_at < ${due.deletedBefore} limit ${BATCH}`,
      { name: 'studio.assistant.purge_due' },
    )
    let round = 0
    for (const { orgId } of orgs) {
      for (let some = BATCH; some === BATCH; round += some) some = await db.withOrg(orgId, (tx) => purgeChats(tx, due, BATCH), { name: 'studio.assistant.purge' })
      for (let some = BATCH; some === BATCH; round += some) some = await db.withOrg(orgId, (tx) => purgeDocuments(tx, due.deletedBefore, BATCH), { name: 'studio.assistant.purge' })
    }
    gone += round
    if (orgs.length < BATCH || round === 0) return gone
  }
}

export function registerStudioAssistantJobs(registry: JobRegistry, retentionDays: number, env: () => AssistantEnv): void {
  if (registry.has(STUDIO_WATCHDOG_JOB)) return
  registerStudioLineJob(registry, env, isAnswerHere)
  registry.register(STUDIO_WATCHDOG_JOB, {
    samplePayload: { messageId: '01a2273d-97a2-7000-9e62-918f72541c99' },
    maxAttempts: 3,
    async handler(payload, ctx) {
      const messageId = String(payload.messageId ?? '')
      if (!ctx.orgId || !UUID.test(messageId)) return
      const waits = await ctx.db.withOrg(
        ctx.orgId,
        async (tx) => {
          const due = await dueOfWaiting(tx, messageId, ctx.now(), env().config.chatWorkflowTimeoutMs + WATCHDOG_AFTER_MS)
          if (!due || due <= ctx.now()) return false
          await ctx.queue.enqueue({ kind: STUDIO_WATCHDOG_JOB, payload: { messageId }, dedupeKey: `${STUDIO_WATCHDOG_JOB}:${messageId}:${due.getTime()}`, maxAttempts: 3, runAt: due }, tx)
          return true
        },
        { name: 'studio.assistant.watchdog' },
      )
      if (waits) return
      const ended = await finish(env(), ctx.orgId, messageId, { status: 'failed', errorCode: 'lost' })
      if (ended) ctx.log.warn('Studio assistant: an answer was ended because the instance that wrote it went away', { event: 'studio.assistant.lost', org_id: ctx.orgId, chat_id: ended.chatId, message_id: messageId })
    },
  })
  registry.register(STUDIO_CHAT_PURGE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await purgeAssistantChats(ctx.db, ctx.now().getTime(), retentionDays)
      ctx.log.info("Old chats with Studio's assistant are gone", { event: STUDIO_CHAT_PURGE_JOB, deleted })
    },
  })
}
