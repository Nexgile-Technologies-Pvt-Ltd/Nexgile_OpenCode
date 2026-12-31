/**
 * SAG-04's action jobs (steps 5 and 6), started by main.ts:
 *
 * - `registerAutomationActionJobs` registers the worker's `automations.run`, `.run_watchdog`, `.stop`,
 *   `.webhook_retry` and the daily `.retention` (queue.ts). Their handlers take PLT-02's clock (`ctx.now()`).
 * - `startAutomationRunWatch` registers the specs activity subscriber `automations.runs` (every role that records
 *   specs activity): SAG-01's `specs.agent_job.finished` of an automation's job ends its run at once.
 */
import type { Db } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { onSpecsActivity } from '../../specs/activity.ts'
import type { AutomationsEnv } from '../service.ts'
import type { AutomationActionsEnv, AutomationRunEnv } from './env.ts'
import { RETENTION_JOB, RUN_JOB, RUN_JOB_ATTEMPTS, STOP_JOB, WATCHDOG_JOB, WEBHOOK_RETRY_JOB } from './queue.ts'
import { sweepChances } from '../offers/chances.ts'
import { sweepAutomationRuns, sweepLabelStarts } from './retention.ts'
import { failRun, onAgentJobFinished, runRunJob, runStopJob, runWatchdogJob, runWebhookRetryJob } from './run.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SAMPLE_RUN = '01a2273d-97a2-7000-9e62-918f72541ca1'
const SAMPLE_AUTOMATION = '01a2273d-97a2-7000-9e62-918f72541c99'

const uuidOf = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null)

export const AUTOMATION_RUNS_SUBSCRIBER = 'automations.runs'

/** What the action jobs need besides the job's own database, log and clock. */
export type AutomationActionJobsEnv = Omit<AutomationsEnv, 'log' | 'now' | 'meta'> & { actions: AutomationActionsEnv }

function envFor(base: AutomationActionJobsEnv, ctx: JobContext): AutomationRunEnv {
  return { ...base, db: ctx.db, log: ctx.log, now: () => ctx.now().getTime() }
}

function orgOf(ctx: JobContext): string {
  if (!ctx.orgId) throw new Error(`${ctx.kind} needs the job's organisation`)
  return ctx.orgId
}

function runIdOf(kind: string, payload: Record<string, unknown>): string {
  const runId = uuidOf(payload.runId)
  if (!runId) throw new Error(`${kind} needs runId`)
  return runId
}

/** The worker's action jobs (once per registry). */
export function registerAutomationActionJobs(registry: JobRegistry, envOf: () => AutomationActionJobsEnv): void {
  if (!registry.has(RUN_JOB)) {
    registry.register(RUN_JOB, {
      samplePayload: { runId: SAMPLE_RUN },
      maxAttempts: RUN_JOB_ATTEMPTS,
      async handler(payload, ctx) {
        const runId = runIdOf(RUN_JOB, payload)
        const env = envFor(envOf(), ctx)
        try {
          await runRunJob(env, orgOf(ctx), runId, ctx.attempt)
        } catch (err) {
          if (ctx.attempt >= ctx.maxAttempts) await failRun(env, orgOf(ctx), runId)
          throw err
        }
      },
    })
  }
  if (!registry.has(WATCHDOG_JOB)) {
    registry.register(WATCHDOG_JOB, {
      samplePayload: { runId: SAMPLE_RUN },
      maxAttempts: 3,
      async handler(payload, ctx) {
        await runWatchdogJob(envFor(envOf(), ctx), orgOf(ctx), runIdOf(WATCHDOG_JOB, payload))
      },
    })
  }
  if (!registry.has(STOP_JOB)) {
    registry.register(STOP_JOB, {
      samplePayload: { runId: SAMPLE_RUN, automationId: SAMPLE_AUTOMATION, agentJobId: '01a2273d-97a2-7000-9e62-918f72541cb2' },
      maxAttempts: 5,
      async handler(payload, ctx) {
        const automationId = uuidOf(payload.automationId)
        if (!automationId) throw new Error(`${STOP_JOB} needs automationId`)
        const stopped = await runStopJob(envFor(envOf(), ctx), orgOf(ctx), {
          runId: runIdOf(STOP_JOB, payload),
          automationId,
          agentJobId: uuidOf(payload.agentJobId),
          agentChatMessageId: uuidOf(payload.agentChatMessageId),
        })
        ctx.log.info('Automation run work stopped', { event: 'automations.run_stopped', run_id: payload.runId, agent_job: stopped.agentJob, cloud_run: stopped.cloudRun, agent_turn: stopped.agentTurn })
      },
    })
  }
  if (!registry.has(WEBHOOK_RETRY_JOB)) {
    registry.register(WEBHOOK_RETRY_JOB, {
      samplePayload: { runId: SAMPLE_RUN, attempt: 1 },
      maxAttempts: 3,
      async handler(payload, ctx) {
        const attempt = typeof payload.attempt === 'number' && Number.isInteger(payload.attempt) && payload.attempt >= 1 && payload.attempt <= 3 ? payload.attempt : null
        if (!attempt) throw new Error(`${WEBHOOK_RETRY_JOB} needs attempt 1 to 3`)
        await runWebhookRetryJob(envFor(envOf(), ctx), orgOf(ctx), runIdOf(WEBHOOK_RETRY_JOB, payload), attempt)
      },
    })
  }
  if (!registry.has(RETENTION_JOB)) {
    registry.register(RETENTION_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const deleted = await sweepAutomationRuns(ctx.db, ctx.now().getTime())
        const labels = await sweepLabelStarts(ctx.db, ctx.now().getTime())
        const chances = await sweepChances(ctx.db, ctx.now().getTime())
        ctx.log.info('Automation run retention done', { event: 'automations.retention', deleted, labels, chances })
      },
    })
  }
}

/** The subscriber that ends an agent job's run when the job ends. Returns the function that removes it. */
export function startAutomationRunWatch(o: { db: Db; logger: Logger; env: () => Omit<AutomationsEnv, 'log'> }): () => void {
  return onSpecsActivity(AUTOMATION_RUNS_SUBSCRIBER, ['specs.agent_job.finished'], async (entry) => {
    await onAgentJobFinished({ ...o.env(), log: o.logger, db: o.db }, entry)
  })
}
