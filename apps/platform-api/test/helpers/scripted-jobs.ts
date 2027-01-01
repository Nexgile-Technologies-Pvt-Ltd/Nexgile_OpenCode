/**
 * The agent jobs of an `orgsWorld` with an agent that a script speaks for (`src/specs/agent-jobs`): SPC-02's live documents, the job runner
 * that a test turns by hand (`settle`), a runner that answers each prompt with what `script` says, and the kinds that `start` registers.
 * `subscribers`: names of `onSpecsActivity` whose jobs run too, for work that goes on when a job has ended. `register`: further jobs of the
 * queue, by the kinds that it answers.
 */
import { createJobQueue } from '@nexgile/db'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { createAuditSink } from '../../src/audit/sink.ts'
import type { AppDeps } from '../../src/http/deps.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../src/jobs/registry.ts'
import { createRunnerServices } from '../../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { WebSocketRouteRegistry } from '../../src/server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../src/specs/activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../src/specs/agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../src/specs/agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../../src/specs/agent-jobs/service.ts'
import { startCollab } from '../../src/specs/collab/index.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './fake-runner-calls.ts'
import type { OrgsWorld } from './two-orgs.ts'

const ENGINE_WS = 'engine-ws-scripted'

/** `request`: the whole question, with the model and the money of it. */
export type JobScript = (prompt: string, request: SpecAgentJobRequest) => string | Partial<SpecAgentJobResult> | Promise<string | Partial<SpecAgentJobResult>>

export interface ScriptedJobs {
  deps: AppDeps
  /** Every prompt that reached the agent, the oldest first. */
  requests: SpecAgentJobRequest[]
  /** What the agent answers. */
  script: JobScript
  /** The runner itself, for a test that answers a call another way. */
  runner: FakeRunnerCalls
  /** `specs.agent_drafting` is on. */
  isOn: boolean
  /** Runs the jobs until none waits. */
  settle(): Promise<void>
  /** Before each test: nothing waits, and the limits of an hour are unused. */
  reset(): Promise<void>
  close(): Promise<void>
}

export async function scriptedJobs(w: OrgsWorld, start: (deps: AppDeps) => () => void, more: { config?: Partial<AgentJobsEnv['config']>; flags?: readonly string[]; subscribers?: readonly string[]; register?: (registry: JobRegistry, deps: AppDeps) => readonly string[] } = {}): Promise<ScriptedJobs> {
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const queue = createJobQueue(w.t.db)
  const registry = new JobRegistry()
  const now = () => w.clock.now
  const collab = await startCollab({
    db: w.t.db,
    config: { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: log.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', async (args) => {
    const req = args[1] as SpecAgentJobRequest
    jobs.requests.push(req)
    const sessionId = `scripted-session-${jobs.requests.length}`
    const answer = await jobs.script(req.prompt, req)
    const result = { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: 0.25 }, ...(typeof answer === 'string' ? { reply: answer } : answer) }
    setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]), 5)
    return { sessionId }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  const runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 100, maxRunning: 100, maxRunningRunners: 100 } },
    db: w.t.db,
    logger: w.deps.logger,
    metrics: w.deps.metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now,
    provider: new FakeRunnerProvider(),
    inProcess: false,
  })
  const deps = { ...w.deps, logger: log.logger, now }
  const off = new Set(['specs.agent_job_tools', 'specs.agent_job_guesses'].filter((flag) => !more.flags?.includes(flag)))
  configureAgentJobs({
    ...agentJobsEnvOf(deps),
    config: { ...w.config.specsAgent, jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 50, personJobsPerHour: 1000, ...more.config },
    flagEnabled: (key) => (key === 'specs.agent_drafting' ? jobs.isOn : !off.has(key)),
    runnerCalls: runner.deps,
    runners,
    waitPollMs: 25,
    flagPollMs: 100,
  })
  registerAgentJobJobs(registry)
  registerSpecsActivityJobs(registry)
  const stop = start(deps)
  const kinds = [DISPATCH_JOB, ...(more.subscribers ?? []).map(specsActivityJobKind), ...(more.register?.(registry, deps) ?? [])]

  const jobs: ScriptedJobs = {
    deps,
    requests: [],
    runner,
    script: () => '',
    isOn: true,
    async settle() {
      // these said that they wait for something: they are asked again the next time
      const later: string[] = []
      for (let round = 0; round < 20; round++) {
        await w.t.admin`update jobs set run_at = now() where kind = any(${`{${kinds.join(',')}}`}::text[]) and status in ('queued', 'failed') and id <> all(${`{${later.join(',')}}`}::uuid[])`
        const claimed = await queue.claim('scripted-jobs', kinds, 100, 60)
        for (const job of claimed) {
          const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(now()) }
          try {
            await registry.get(job.kind)!.handler(job.payload, ctx)
            await queue.complete(job.id, 'scripted-jobs')
          } catch (err) {
            if (!(err instanceof RetryJobAt)) throw err
            await queue.fail(job.id, 'scripted-jobs', err, { retryAt: new Date(Date.now() + 3_600_000), isNotCounted: err.isNotCounted })
            later.push(job.id)
          }
        }
        await agentJobWaitsIdle()
        if (claimed.length === 0) return
      }
      throw new Error('the jobs never settled')
    },
    async reset() {
      jobs.isOn = true
      await w.t.admin`delete from jobs where status in ('queued', 'failed')`
      w.clock.now += 3_601_000
    },
    async close() {
      stop()
      configureAgentJobs(null)
      await agentJobWaitsIdle()
      await collab.close()
      await runners.close()
    },
  }
  return jobs
}
