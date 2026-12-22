/**
 * The worker's `specs.approvals.remind` job (SGN-1), every 6 hours: the people whose approval step is open are reminded
 * after the days the spec's policy says (`remindAfterDays`), again and again while it stays their turn.
 *
 * The specs whose policy has a reminder are found across organisations with the system role (`specs.approvals.remind`,
 * read only: ids and organisation ids, in batches); each is then read and its people told inside its own organisation
 * (`remindOpenSteps` of approvals.ts), where the policy, the phase and the dates are checked.
 */
import type { JobRegistry } from '../jobs/registry.ts'
import { remindOpenSteps, type ApprovalsEnv } from './approvals.ts'

export const APPROVAL_REMINDERS_JOB = 'specs.approvals.remind'
export const APPROVAL_REMINDERS_EVERY_SECONDS = 6 * 3600
const BATCH = 500

/** Every spec with a reminder in its policy, once; returns how many were read and how many people it was the turn of. */
export async function remindApprovals(env: ApprovalsEnv, opts: { batch?: number } = {}): Promise<{ specs: number; people: number; failed: number }> {
  const batch = opts.batch ?? BATCH
  const out = { specs: 0, people: 0, failed: 0 }
  let after: { orgId: string; id: string } | null = null
  for (;;) {
    const from: { orgId: string; id: string } | null = after
    const rows: { orgId: string; id: string }[] = await env.db.system(
      'specs.approvals.remind',
      (tx) => tx.named('specs.approvals.remind_due')<{ orgId: string; id: string }>`
        select org_id::text as "orgId", id::text as id from specs
        where jsonb_exists(approval_steps, 'remindAfterDays') and deleted_at is null
          and (${from?.orgId ?? null}::uuid is null or (org_id, id) > (${from?.orgId ?? null}::uuid, ${from?.id ?? null}::uuid))
        order by org_id, id limit ${batch}`,
      { name: 'specs.approvals.remind_due' },
    )
    for (const row of rows) {
      out.specs++
      try {
        out.people += await remindOpenSteps(env, row.orgId, row.id)
      } catch (err) {
        // one spec never keeps the others from their reminders; the next run reads it again
        out.failed++
        env.logger.warn('The reminders of a spec failed', { event: 'specs.approvals.remind_failed', org_id: row.orgId, spec_id: row.id, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

/** main.ts: the job of the worker role. */
export function registerApprovalReminderJob(registry: JobRegistry, env: () => ApprovalsEnv): void {
  if (registry.has(APPROVAL_REMINDERS_JOB)) return
  registry.register(APPROVAL_REMINDERS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: APPROVAL_REMINDERS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await remindApprovals({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Approval steps reminded', { event: 'specs.approvals.reminded', specs: done.specs, people: done.people, failed: done.failed })
    },
  })
}
