/**
 * The PLT-02 jobs of SAG-04's triggers (step 4), their payloads and dedupe keys. Every job is enqueued inside the
 * transaction that decides it (a change of an automation, or the handler of the event), so a rolled-back change
 * enqueues nothing and a handler that runs twice adds no second job:
 *
 * - `automations.schedule` `{ automationId, dueAt }` at `dueAt` (= `next_run_at`), key `automation-schedule:<id>:<dueAt>`;
 *   a handler whose `dueAt` is no longer the automation's `next_run_at` does nothing;
 * - `automations.event` `{ automationId, activityId }`, key `automation-event:<automationId>:<activityId>`: one run per
 *   automation and activity row (document created, work item created or status, knowledge file, feedback, and TST-6's
 *   test case created, test run completed and bug reported);
 * - `automations.push` `{ automationId, deliveryId, commit, before, linked, compare, triggerIndex, repositoryId }`, key
 *   `automation-push:<automationId>:<deliveryId>`: one run per automation and delivery, also when the host redelivers it.
 *   `before` is the commit the branch was at (null for a new branch); `linked` (SYNC-1.1, a `linkedFilesOnly` trigger)
 *   whether a document links a file the push changed, null when not asked or not known (a job queued before SYNC-1.1 has
 *   neither); `compare` (RPO-2.2) only when the job is to ask the host's comparison for it;
 * - `automations.debounce` `{ automationId, documentId }` at the end of the quiet period rounded up to the whole
 *   minute, key `automation-debounce:<automationId>:<documentId>:<minute>`: the edits whose quiet periods end within the
 *   same minute share one job, which finds all of them over. A quiet period that ends within the hour after the last
 *   run waits for that hour: key `automation-debounce:<automationId>:<documentId>:after:<last run, ms>`, one per run.
 *   TST-6: a test case's edits use the same job and keys with `{ automationId, caseId }` (the case's id in the key).
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { AutomationRow } from '../store.ts'
import type { DebounceSubject } from './store.ts'

export const SCHEDULE_JOB = 'automations.schedule'
export const EVENT_JOB = 'automations.event'
export const PUSH_JOB = 'automations.push'
export const DEBOUNCE_JOB = 'automations.debounce'
export const AUTOMATION_TRIGGER_JOBS = [SCHEDULE_JOB, EVENT_JOB, PUSH_JOB, DEBOUNCE_JOB] as const

/** Attempts of a trigger job: a run is one insert, so a job that fails five times has a lasting problem. */
export const TRIGGER_JOB_ATTEMPTS = 5

/** Jobs are enqueued only in the caller's transaction, so this queue never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('automation trigger jobs are enqueued in a transaction of the organisation only')
    },
  }),
)

export const scheduleKey = (automationId: string, dueAt: Date): string => `automation-schedule:${automationId}:${dueAt.toISOString()}`
export const eventKey = (automationId: string, activityId: string): string => `automation-event:${automationId}:${activityId}`
export const pushKey = (automationId: string, deliveryId: string): string => `automation-push:${automationId}:${deliveryId}`
export const debounceKey = (automationId: string, documentId: string, runAt: Date): string =>
  `automation-debounce:${automationId}:${documentId}:${Math.floor(runAt.getTime() / 60_000)}`
export const debounceAfterRunKey = (automationId: string, documentId: string, lastRunAt: Date): string =>
  `automation-debounce:${automationId}:${documentId}:after:${lastRunAt.getTime()}`

/** No new run of a document-edited automation for a document within an hour of its last one. */
export const DEBOUNCE_MIN_GAP_MS = 3_600_000

/** When the job of a quiet period that ends at `quietUntil` runs: that time rounded up to the whole minute. */
export const debounceDue = (quietUntil: Date): Date => new Date(Math.ceil(quietUntil.getTime() / 60_000) * 60_000)

/** Whether an automation waits for a time: on, not paused, a schedule or once trigger (AUTO-3: any of them) with a next time. */
export function waitsForTime(row: Pick<AutomationRow, 'enabled' | 'pausedReason' | 'nextRunAt' | 'triggers'>): boolean {
  return row.enabled && row.pausedReason === null && row.nextRunAt !== null && row.triggers.some((t) => t.type === 'schedule' || t.type === 'once')
}

/**
 * The `automations.schedule` job of the automation's `next_run_at` (create, edit, turn on, Take over, and each run).
 * Nothing when it waits for no time; the same time twice is one job.
 */
export async function enqueueSchedule(tx: OrgTx, row: AutomationRow): Promise<void> {
  if (!waitsForTime(row) || !row.nextRunAt) return
  await IN_TX.enqueue(
    {
      kind: SCHEDULE_JOB,
      payload: { automationId: row.id, dueAt: row.nextRunAt.toISOString() },
      runAt: row.nextRunAt,
      dedupeKey: scheduleKey(row.id, row.nextRunAt),
      maxAttempts: TRIGGER_JOB_ATTEMPTS,
    },
    tx,
  )
}

export async function enqueueEvent(tx: OrgTx, automationId: string, activityId: string): Promise<void> {
  await IN_TX.enqueue({ kind: EVENT_JOB, payload: { automationId, activityId }, dedupeKey: eventKey(automationId, activityId), maxAttempts: TRIGGER_JOB_ATTEMPTS }, tx)
}

/** What a push job knows of its push: the commits after and before it, and whether a document links a changed file. */
export interface PushFacts {
  commit: string | null
  before: string | null
  linked: boolean | null
  /** RPO-2.2: `linked` is not known from the host's message: the job asks the host to compare the commits. */
  compare?: boolean
  /** AUTO-3: the first of the automation's code-push triggers that matched, and the pushed repository. */
  triggerIndex?: number
  repositoryId?: string
  /** RPO-14: the release branch that was pushed and the default branch, for a trigger that watches release branches. */
  branch?: string
  mainBranch?: string | null
}

export async function enqueuePush(tx: OrgTx, automationId: string, deliveryId: string, push: PushFacts): Promise<void> {
  await IN_TX.enqueue(
    {
      kind: PUSH_JOB,
      payload: {
        automationId,
        deliveryId,
        commit: push.commit,
        before: push.before,
        linked: push.linked,
        ...(push.compare ? { compare: true } : {}),
        ...(push.triggerIndex !== undefined ? { triggerIndex: push.triggerIndex } : {}),
        ...(push.repositoryId !== undefined ? { repositoryId: push.repositoryId } : {}),
        ...(push.branch !== undefined ? { branch: push.branch, mainBranch: push.mainBranch ?? null } : {}),
      },
      dedupeKey: pushKey(automationId, deliveryId),
      maxAttempts: TRIGGER_JOB_ATTEMPTS,
    },
    tx,
  )
}

/** A quiet period's job payload: the automation and the document, or (TST-6) the test case, whose edits it waits for. */
export const debouncePayload = (automationId: string, subject: DebounceSubject): { automationId: string; documentId: string } | { automationId: string; caseId: string } =>
  subject.kind === 'test_case' ? { automationId, caseId: subject.id } : { automationId, documentId: subject.id }

/** The job of a quiet period that ends at `quietUntil` (an edit's time plus the trigger's `quietMinutes`). */
export async function enqueueDebounce(tx: OrgTx, automationId: string, subject: DebounceSubject, quietUntil: Date): Promise<void> {
  const runAt = debounceDue(quietUntil)
  await IN_TX.enqueue(
    { kind: DEBOUNCE_JOB, payload: debouncePayload(automationId, subject), runAt, dedupeKey: debounceKey(automationId, subject.id, runAt), maxAttempts: TRIGGER_JOB_ATTEMPTS },
    tx,
  )
}

/** The job at the end of the hour after the last run, for a quiet period that ended inside it. */
export async function enqueueDebounceAfterRun(tx: OrgTx, automationId: string, subject: DebounceSubject, lastRunAt: Date): Promise<void> {
  await IN_TX.enqueue(
    {
      kind: DEBOUNCE_JOB,
      payload: debouncePayload(automationId, subject),
      runAt: new Date(lastRunAt.getTime() + DEBOUNCE_MIN_GAP_MS),
      dedupeKey: debounceAfterRunKey(automationId, subject.id, lastRunAt),
      maxAttempts: TRIGGER_JOB_ATTEMPTS,
    },
    tx,
  )
}
