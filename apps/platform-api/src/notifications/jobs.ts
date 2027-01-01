/**
 * The notification jobs of the worker role (PLT-12):
 * - `email.send`, every 5 seconds: sends the due outbox rows (email/sender.ts);
 * - `notifications.retention`, daily (step 14): deletes notifications older than 90 days and sent, failed, cancelled
 *   and suppressed outbox rows older than 30 days, and clears the data of rows left unsent for 7 days (a row still
 *   pending then ends `cancelled`, `expired`). Suppressions are kept until an operator or the person removes them.
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import { createEmailSender, type EmailSenderOptions } from './email/sender.ts'

export const EMAIL_SEND_EVERY_SECONDS = 5
export const NOTIFICATION_RETENTION_EVERY_SECONDS = 86_400
export const NOTIFICATION_RETENTION_DAYS = 90
export const OUTBOX_RETENTION_DAYS = 30
export const OUTBOX_DATA_DAYS = 7
const DELETE_BATCH = 10_000
const DAY = 86_400_000

export interface RetentionResult {
  notifications: number
  outboxRows: number
  dataCleared: number
  expired: number
}

/** One retention pass at `now` (the daily job; tests call it with a fake clock). */
export async function runNotificationRetention(db: Db, now: Date): Promise<RetentionResult> {
  const before = (days: number) => new Date(now.getTime() - days * DAY)
  const result: RetentionResult = { notifications: 0, outboxRows: 0, dataCleared: 0, expired: 0 }
  for (;;) {
    const rows = await db.system('retention.sweep', (tx) =>
      tx.named('notifications.retention_delete')`
        delete from notifications where id in (select id from notifications where created_at < ${before(NOTIFICATION_RETENTION_DAYS)} limit ${DELETE_BATCH}) returning 1`,
    )
    result.notifications += rows.length
    if (rows.length < DELETE_BATCH) break
  }
  for (;;) {
    const rows = await db.system('retention.sweep', (tx) =>
      tx.named('email.retention_delete')`
        delete from email_outbox where id in (
          select id from email_outbox where status in ('sent', 'failed', 'suppressed', 'cancelled') and created_at < ${before(OUTBOX_RETENTION_DAYS)} limit ${DELETE_BATCH}
        ) returning 1`,
    )
    result.outboxRows += rows.length
    if (rows.length < DELETE_BATCH) break
  }
  await db.system('retention.sweep', async (tx) => {
    // Unsent for 7 days: it will not be sent any more, and its data (an invitation's link) goes.
    const expired = await tx.named('email.retention_expire')`
      update email_outbox set status = 'cancelled', last_error = 'expired', locked_until = null, data = null, data_encrypted = null
      where status in ('pending', 'sending') and created_at < ${before(OUTBOX_DATA_DAYS)} returning 1`
    const cleared = await tx.named('email.retention_clear_data')`
      update email_outbox set data = null, data_encrypted = null
      where (data is not null or data_encrypted is not null) and created_at < ${before(OUTBOX_DATA_DAYS)} returning 1`
    result.expired = expired.length
    result.dataCleared = cleared.length + expired.length
  })
  return result
}

export function registerNotificationJobs(registry: JobRegistry, sender: Omit<EmailSenderOptions, 'db' | 'now' | 'log'>): void {
  if (!registry.has('email.send')) {
    registry.register('email.send', {
      samplePayload: {},
      schedule: { everySeconds: EMAIL_SEND_EVERY_SECONDS },
      // A run that fails is followed by the next one five seconds later; rows keep their own attempts.
      maxAttempts: 1,
      // A new run begins every five seconds, also while a mail server that says nothing holds the ones before: they never take all places of a worker.
      places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)), isInTurn: true },
      async handler(_payload, ctx) {
        const summary = await createEmailSender({ ...sender, db: ctx.db, log: ctx.log, now: () => ctx.now() }).run()
        if (summary.claimed > 0) ctx.log.debug('Email outbox run done', { event: 'email_send_run', ...summary })
      },
    })
  }
  if (!registry.has('notifications.retention')) {
    registry.register('notifications.retention', {
      samplePayload: {},
      schedule: { everySeconds: NOTIFICATION_RETENTION_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const r = await runNotificationRetention(ctx.db, ctx.now())
        ctx.log.info('Notification retention done', {
          event: 'notifications_retention',
          notifications_deleted: r.notifications,
          outbox_rows_deleted: r.outboxRows,
          outbox_data_cleared: r.dataCleared,
          outbox_expired: r.expired,
        })
      },
    })
  }
}
