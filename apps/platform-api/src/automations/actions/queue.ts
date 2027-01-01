/**
 * The PLT-02 jobs of SAG-04's actions and kill switch (steps 5 and 6), their payloads and dedupe keys. Each is enqueued
 * in the transaction that decides it, so a rolled-back change enqueues nothing:
 *
 * - `automations.run` `{ runId }`, key `automation-run:<runId>`: a queued run does its action (startRun enqueues it); a minute later once
 *   more, key `automation-run:<runId>:held:<due, ms>`, while other work of the agent holds the rest of the day's cost;
 * - `automations.run_watchdog` `{ runId }` every 30 seconds while a run waits for its agent job, cloud run, chat answer
 *   or a webhook retry, key `automation-watchdog:<runId>:<due, ms>`: it ends the run when its work ended, cancels it
 *   when the organisation paused or the kill switch is off, and ends it `lost` when its work cannot be found; an
 *   `agent_prompt` run's answer that ends enqueues one more at once (key `automation-watchdog:<runId>:answer:<answer id>`);
 *   AUTO-1.2: a run `waiting` for a person is looked at hourly and when its first call expires, and at once when its
 *   last call was decided (key `automation-watchdog:<runId>:decided:<call id>`);
 * - `automations.stop` `{ runId, automationId, agentJobId, agentChatMessageId? }`, key `automation-stop:<runId>`: a
 *   canceled run's agent job is canceled through SAG-01, its cloud run stopped through HND-02 and its chat's answer
 *   canceled through SAG-09 (Pause all, the kill switch, a deleted automation);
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

/** How often a run tries to begin while other work of the agent holds the rest of the day's cost, and for how long. */
export const HELD_LOOK_EVERY_MS = 60_000
export const HELD_MAX_MS = 30 * 60_000

/** SWI-2: how soon the run that sorts the next message looks whether the one before it is through. */
export const IN_TURN_LOOK_EVERY_MS = 10_000

/** The run stays queued and does its action a minute (or `delayMs`) from `nowMs`. */
export async function enqueueRunLater(tx: OrgTx, runId: string, nowMs: number, delayMs: number = HELD_LOOK_EVERY_MS): Promise<void> {
  const runAt = new Date(nowMs + delayMs)
  await IN_TX.enqueue({ kind: RUN_JOB, payload: { runId }, runAt, dedupeKey: `automation-run:${runId}:held:${runAt.getTime()}`, maxAttempts: RUN_JOB_ATTEMPTS }, tx)
}

/** AUTO-1.2: how often the watchdog looks at a run that waits for a person (the kill switch reaches it within the hour). */
export const WAITING_LOOK_EVERY_MS = 60 * 60_000

/** The watchdog's next look at a run, `WATCHDOG_EVERY_MS` (or `delayMs`) after `nowMs`. */
export async function enqueueWatchdog(tx: OrgTx, runId: string, nowMs: number, delayMs: number = WATCHDOG_EVERY_MS): Promise<void> {
  const runAt = new Date(nowMs + delayMs)
  await IN_TX.enqueue({ kind: WATCHDOG_JOB, payload: { runId }, runAt, dedupeKey: `automation-watchdog:${runId}:${runAt.getTime()}`, maxAttempts: 3 }, tx)
}

/**
 * AUTO-1: the watchdog's look at a run now (its chat's answer just ended, in this transaction), so the run ends with the
 * answer rather than up to 30 seconds later. Once per answer: a later look is the 30-second one.
 */
export async function enqueueRunEndCheck(tx: OrgTx, runId: string, messageId: string): Promise<void> {
  await IN_TX.enqueue({ kind: WATCHDOG_JOB, payload: { runId }, dedupeKey: `automation-watchdog:${runId}:answer:${messageId}`, maxAttempts: 3 }, tx)
}

/** AUTO-1.2: the watchdog's look at a run now (`key` names why: the last call decided, its run in the cloud ended), in this transaction. */
export async function enqueueLookNow(tx: OrgTx, runId: string, key: string): Promise<void> {
  await IN_TX.enqueue({ kind: WATCHDOG_JOB, payload: { runId }, dedupeKey: `automation-watchdog:${runId}:${key}`, maxAttempts: 3 }, tx)
}

/**
 * Stops the work of a run that was canceled while it was going (its agent job or cloud run). `again` names a later stop
 * of the same run (a cloud run that started after the first stop looked), since a key is never used twice.
 */
export async function enqueueStop(
  tx: OrgTx,
  run: { id: string; automationId: string; agentJobId: string | null; threadRef?: Record<string, string | number | null> | null },
  again?: 'started' | 'error',
): Promise<void> {
  // AUTO-1: an agent_prompt run's answer, in the payload: the run row may be gone when the job runs (a deleted automation)
  const agentChatMessageId = typeof run.threadRef?.agentChatMessageId === 'string' ? run.threadRef.agentChatMessageId : null
  await IN_TX.enqueue(
    {
      kind: STOP_JOB,
      payload: { runId: run.id, automationId: run.automationId, agentJobId: run.agentJobId, ...(agentChatMessageId ? { agentChatMessageId } : {}) },
      dedupeKey: `automation-stop:${run.id}${again ? `:${again}` : ''}`,
      maxAttempts: 5,
    },
    tx,
  )
}

export async function enqueueWebhookRetry(tx: OrgTx, runId: string, attempt: number, runAt: Date): Promise<void> {
  await IN_TX.enqueue({ kind: WEBHOOK_RETRY_JOB, payload: { runId, attempt }, runAt, dedupeKey: `automation-webhook:${runId}:${attempt}`, maxAttempts: 3 }, tx)
}
