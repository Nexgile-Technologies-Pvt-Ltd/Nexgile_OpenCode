/**
 * SAG-04's triggers (step 4), started by main.ts:
 *
 * - `startAutomationTriggers` registers the specs activity subscriber `automations` (in every role that records
 *   specs activity, so the change's transaction enqueues its job) and, in the worker, the code-push subscriber of the
 *   Git event bus;
 * - `registerAutomationJobs` registers the worker's jobs `automations.schedule`, `.event`, `.push` and `.debounce`
 *   (queue.ts), CWK-6's `.line` (label-starts/queue.ts) and SWI-1's `.chance` (offers/chances.ts). Their handlers take PLT-02's clock (`ctx.now()`), so tests run them at chosen times.
 */
import type { Db } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import type { Logger } from '../../observability/logger.ts'
import { onSpecsActivity } from '../../specs/activity.ts'
import type { ReleaseBranchSwitches } from '../../specs/release-fixes/watched.ts'
import { LINE_JOB } from '../label-starts/queue.ts'
import { registerChanceJob, registerChances } from '../offers/chances.ts'
import { runLineJob } from '../label-starts/service.ts'
import type { AutomationsEnv } from '../service.ts'
import { AUTOMATION_ACTIVITY_VERBS, AUTOMATIONS_ACTIVITY_SUBSCRIBER, onAutomationActivity, runDebounceJob, runEventJob } from './activity.ts'
import { registerAutomationPushes, runPushJob } from './code-push.ts'
import { DEBOUNCE_JOB, EVENT_JOB, PUSH_JOB, SCHEDULE_JOB, TRIGGER_JOB_ATTEMPTS } from './queue.ts'
import { runScheduleJob } from './schedule.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SAMPLE_ID = '01a2273d-97a2-7000-9e62-918f72541c99'

const uuidOf = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null)

/** What the trigger jobs need besides the job's own log and clock. */
export type AutomationJobsEnv = Omit<AutomationsEnv, 'log' | 'now' | 'meta'>

function envFor(base: AutomationJobsEnv, ctx: JobContext): AutomationsEnv {
  return { ...base, log: ctx.log, now: () => ctx.now().getTime() }
}

function orgOf(ctx: JobContext): string {
  if (!ctx.orgId) throw new Error(`${ctx.kind} needs the job's organisation`)
  return ctx.orgId
}

/** The worker's trigger jobs (once per registry). */
export function registerAutomationJobs(registry: JobRegistry, envOf: () => AutomationJobsEnv): void {
  if (!registry.has(SCHEDULE_JOB)) {
    registry.register(SCHEDULE_JOB, {
      samplePayload: { automationId: SAMPLE_ID, dueAt: '2026-12-07T03:30:00.000Z' },
      maxAttempts: TRIGGER_JOB_ATTEMPTS,
      async handler(payload, ctx) {
        const automationId = uuidOf(payload.automationId)
        if (!automationId || typeof payload.dueAt !== 'string') throw new Error(`${SCHEDULE_JOB} needs automationId and dueAt`)
        const out = await runScheduleJob(envFor(envOf(), ctx), ctx.db, orgOf(ctx), { automationId, dueAt: payload.dueAt })
        if (out === 'stale') ctx.log.info('A scheduled time no longer stands (the automation changed)', { event: 'automations.schedule_stale', automation_id: automationId })
      },
    })
  }
  if (!registry.has(EVENT_JOB)) {
    registry.register(EVENT_JOB, {
      samplePayload: { automationId: SAMPLE_ID, activityId: '1042' },
      maxAttempts: TRIGGER_JOB_ATTEMPTS,
      async handler(payload, ctx) {
        const automationId = uuidOf(payload.automationId)
        if (!automationId || typeof payload.activityId !== 'string') throw new Error(`${EVENT_JOB} needs automationId and activityId`)
        await runEventJob(envFor(envOf(), ctx), ctx.db, orgOf(ctx), { automationId, activityId: payload.activityId })
      },
    })
  }
  if (!registry.has(LINE_JOB)) {
    registry.register(LINE_JOB, {
      samplePayload: { automationId: SAMPLE_ID },
      maxAttempts: TRIGGER_JOB_ATTEMPTS,
      async handler(payload, ctx) {
        const automationId = uuidOf(payload.automationId)
        if (!automationId) throw new Error(`${LINE_JOB} needs automationId`)
        const env = envFor(envOf(), ctx)
        await ctx.db.withOrg(orgOf(ctx), (tx) => runLineJob(tx, env, automationId), { name: 'automations.line' })
      },
    })
  }
  registerChanceJob(registry, envOf)
  if (!registry.has(PUSH_JOB)) {
    registry.register(PUSH_JOB, {
      samplePayload: {
        automationId: SAMPLE_ID,
        deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958',
        commit: '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c',
        before: '6113728f27ae82c7b1a177c8d03f9e96e0adf246',
        linked: null,
        triggerIndex: 0,
        repositoryId: '01a2273d-97a2-7000-9e62-918f72541c98',
      },
      maxAttempts: TRIGGER_JOB_ATTEMPTS,
      async handler(payload, ctx) {
        const automationId = uuidOf(payload.automationId)
        if (!automationId || typeof payload.deliveryId !== 'string') throw new Error(`${PUSH_JOB} needs automationId and deliveryId`)
        const sha = (v: unknown) => (typeof v === 'string' && /^[0-9a-f]{40}$/.test(v) ? v : null)
        // a job queued before SYNC-1.1 has no before and no linked: it runs as it would have
        const linked = typeof payload.linked === 'boolean' ? payload.linked : null
        // a job queued before AUTO-3 has no triggerIndex and no repositoryId: its automation's first code-push trigger
        const triggerIndex = typeof payload.triggerIndex === 'number' && Number.isInteger(payload.triggerIndex) ? payload.triggerIndex : null
        await runPushJob(envFor(envOf(), ctx), ctx.db, orgOf(ctx), {
          automationId,
          deliveryId: payload.deliveryId.slice(0, 100),
          commit: sha(payload.commit),
          before: sha(payload.before),
          linked,
          compare: payload.compare === true,
          triggerIndex,
          repositoryId: uuidOf(payload.repositoryId),
          ...(typeof payload.branch === 'string' ? { branch: payload.branch.slice(0, 255), mainBranch: typeof payload.mainBranch === 'string' ? payload.mainBranch.slice(0, 255) : null } : {}),
        }, { lastAttempt: ctx.attempt >= ctx.maxAttempts })
      },
    })
  }
  if (!registry.has(DEBOUNCE_JOB)) {
    registry.register(DEBOUNCE_JOB, {
      samplePayload: { automationId: SAMPLE_ID, documentId: '01a2273d-97a2-7000-9e62-918f72541c98' },
      maxAttempts: TRIGGER_JOB_ATTEMPTS,
      async handler(payload, ctx) {
        const automationId = uuidOf(payload.automationId)
        // a document's quiet period, or TST-6's of a test case
        const documentId = uuidOf(payload.documentId)
        const caseId = uuidOf(payload.caseId)
        if (!automationId || (!documentId && !caseId)) throw new Error(`${DEBOUNCE_JOB} needs automationId and documentId or caseId`)
        const subject = documentId ? { kind: 'document' as const, id: documentId } : { kind: 'test_case' as const, id: caseId as string }
        await runDebounceJob(envFor(envOf(), ctx), ctx.db, orgOf(ctx), { automationId, subject })
      },
    })
  }
}

/**
 * The activity subscriber (every role that records specs activity) and, with a bus (the worker), the code-push
 * subscriber. Returns the function that removes both.
 */
export function startAutomationTriggers(o: { db: Db; logger: Logger; bus: GitEventBus | null; releaseBranches?: ReleaseBranchSwitches; /** SWI-1: where automations are offered at their moment. */ offers?: { on: (orgId: string) => boolean; now: () => number } }): () => void {
  const offActivity = onSpecsActivity(AUTOMATIONS_ACTIVITY_SUBSCRIBER, AUTOMATION_ACTIVITY_VERBS, async (entry) => {
    await onAutomationActivity(o.db, entry)
  })
  const offPush = o.bus ? registerAutomationPushes({ bus: o.bus, db: o.db, logger: o.logger, ...(o.releaseBranches ? { releaseBranches: o.releaseBranches } : {}) }) : () => undefined
  const offChances = o.bus && o.offers ? registerChances({ bus: o.bus, db: o.db, logger: o.logger, ...o.offers }) : () => undefined
  return () => {
    offActivity()
    offPush()
    offChances()
  }
}
