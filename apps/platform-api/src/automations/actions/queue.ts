/**
 * The PLT-02 jobs of SAG-04's actions and kill switch (steps 5 and 6), their payloads and dedupe keys. Each is enqueued
 * in the transaction that decides it, so a rolled-back change enqueues nothing:
 *
 * - `automations.run` `{ runId }`, key `automation-run:<runId>`: a queued run does its action (startRun enqueues it);
 * - `automations.run_watchdog` `{ runId }` every 30 seconds while a run waits for its agent job, cloud run or a
 *   webhook retry, key `automation-watchdog:<runId>:<due, ms>`: it ends the run when its work ended, cancels it when
 *   the organisation paused or the kill switch is off, and ends it `lost` when its work cannot be found;
 * - `automations.stop` `{ runId, automationId, agentJobId }`, key `automation-stop:<runId>`: a canceled run's agent job is
 *   canceled through SAG-01 and its cloud run stopped through HND-02 (Pause all, the kill switch, a deleted automation);
 * - `automations.webhook_retry` `{ runId, attempt }` at 5, 30 and 60 minutes after a failed send (the desktop's schedule,
 *   not PLT-02's backoff), key `automation-webhook:<runId>:<attempt>`;
 * - `automations.retention` daily (registered with a schedule): runs older than 90 days are deleted.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const RUN_JOB = 'automations.run'
export const WATCHDOG_JOB = 'automations.run_watchdog'
export const STOP_JOB = 'automations.stop'
export const WEBHOOK_RETRY_JOB = 'automations.webhook_retry'
export const RETENTION_JOB = 'automations.retention'

/** Attempts of a run job: the last failed one ends the run `failed` with `run_error`. */
export const RUN_JOB_ATTEMPTS = 5
/** How often the watchdog looks at a run that waits (the kill switch reaches it within a minute). */
export const WATCHDOG_EVERY_MS = 30_000

/** Jobs are enqueued only in the caller's transaction, so this queue never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('automation action jobs are enqueued in a transaction of the organisation only')
    },
  }),
)

export async function enqueueRun(tx: OrgTx, runId: string): Promise<void> {
  await IN_TX.enqueue({ kind: RUN_JOB, payload: { runId }, dedupeKey: `automation-run:${runId}`, maxAttempts: RUN_JOB_ATTEMPTS }, tx)
}

/** The watchdog's next look at a run, `WATCHDOG_EVERY_MS` after `nowMs`. */
export async function enqueueWatchdog(tx: OrgTx, runId: string, nowMs: number): Promise<void> {
  const runAt = new Date(nowMs + WATCHDOG_EVERY_MS)
  await IN_TX.enqueue({ kind: WATCHDOG_JOB, payload: { runId }, runAt, dedupeKey: `automation-watchdog:${runId}:${runAt.getTime()}`, maxAttempts: 3 }, tx)
}

/**
 * Stops the work of a run that was canceled while it was going (its agent job or cloud run). `again` names a later stop
 * of the same run (a cloud run that started after the first stop looked), since a key is never used twice.
 */
export async function enqueueStop(tx: OrgTx, run: { id: string; automationId: string; agentJobId: string | null }, again?: 'started' | 'error'): Promise<void> {
  await IN_TX.enqueue(
    {
      kind: STOP_JOB,
      payload: { runId: run.id, automationId: run.automationId, agentJobId: run.agentJobId },
      dedupeKey: `automation-stop:${run.id}${again ? `:${again}` : ''}`,
      maxAttempts: 5,
    },
    tx,
  )
}

export async function enqueueWebhookRetry(tx: OrgTx, runId: string, attempt: number, runAt: Date): Promise<void> {
  await IN_TX.enqueue({ kind: WEBHOOK_RETRY_JOB, payload: { runId, attempt }, runAt, dedupeKey: `automation-webhook:${runId}:${attempt}`, maxAttempts: 3 }, tx)
}
