/**
 * What the two suites of DFT-4 add to the world of differences: live documents, the agent's jobs with a scripted answer, the rules of an
 * approved document, and what follows from the activity of a project.
 */
import { expect } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../specs/activity.ts'
import { approvalsEnv, startApprovals } from '../../specs/approvals.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../specs/agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../specs/agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../../specs/agent-jobs/service.ts'
import { startCollab, type CollabService } from '../../specs/collab/index.ts'
import { startDifferenceWork } from '../differences/index.ts'
import { DIFFERENCES_MARKS_JOB, DIFFERENCES_PUSH_JOB, DIFFERENCES_SETTLE_JOB, DIFFERENCES_WITHDRAW_JOB } from '../differences/queue.ts'
import { DIFFERENCES_WORK_SUBSCRIBER } from '../differences/settle.ts'
import { A, app, deps, org, P, registry, run, startWorld, stopWorld, w, type Scene } from './differences-world.ts'

export const WORK_JOB = specsActivityJobKind(DIFFERENCES_WORK_SUBSCRIBER)
const ENGINE_WS = 'engine-ws-differences'
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 10, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

export type Script = (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | null
export const agent: { requests: SpecAgentJobRequest[]; script: Script; config: SpecsAgentConfig } = { requests: [], script: () => null, config: cfg }
export let runner: FakeRunnerCalls
export let jobsEnv: AgentJobsEnv
let service: CollabService
let collabDb: Db
let runners: RunnerServices
const stops: Array<() => void> = []

export async function startWorkWorld(name: string): Promise<void> {
  await startWorld(name)
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  service = await startCollab({
    db: collabDb,
    config: { ...deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: deps.logger,
    authenticator: deps.authenticator,
    audit: deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: deps.flags,
  })
  await shareAiConnection(app, P.owner, A)
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    agent.requests.push(req)
    const sessionId = `session-${agent.requests.length}`
    const out = agent.script(req)
    if (out) setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: 0.001 }, ...out }]), 5)
    return { sessionId }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  jobsEnv = { ...agentJobsEnvOf(deps), config: agent.config, flagEnabled: (key) => key !== 'specs.agent_job_tools', runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(jobsEnv)
  registerAgentJobJobs(registry)
  stops.push(startApprovals(approvalsEnv(deps)), startDifferenceWork(deps))
  registerSpecsActivityJobs(registry)
}

export async function stopWorkWorld(): Promise<void> {
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  stops.forEach((stop) => stop())
  await service?.close()
  await collabDb?.close()
  await runners?.close()
  await stopWorld()
}

const ok = (all: Array<Error | null>) => expect(all.filter(Boolean)).toEqual([])
/** What follows at once from everything that happened: until nothing is queued any more. The later looks (`settled`) stay. */
export async function follows(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    let n = 0
    for (const kind of [WORK_JOB, DIFFERENCES_WITHDRAW_JOB, DIFFERENCES_PUSH_JOB, DIFFERENCES_MARKS_JOB]) {
      const ran = await run(kind)
      ok(ran)
      n += ran.length
    }
    const now = await run(DIFFERENCES_SETTLE_JOB, w.clock.now)
    ok(now)
    if (n + now.length === 0) return
  }
}
/** `ms` later, with what was to be looked at by then. */
export async function later(ms = 11 * 60_000): Promise<void> {
  w.clock.now += ms
  ok(await run(DIFFERENCES_SETTLE_JOB, w.clock.now))
  await follows()
}
/** The agent works through what was asked of it. */
export async function agentWorks(script: Script): Promise<void> {
  agent.script = script
  // every project here has an agent of its own; the plan lets a few run at a time, and has room for so many workspaces
  await w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped' where org_id = ${A} and state <> 'deleted'`
  await w.t.admin`
    update workspaces x set desired_state = 'deleted', state = 'deleted', deleted_at = now() where x.org_id = ${A} and x.state <> 'deleted'
      and not exists (select 1 from spec_projects p join agent_jobs j on j.project_id = p.id where p.agent_workspace_id = x.id and j.finished_at is null)`
  ok(await run(DISPATCH_JOB))
  await agentJobWaitsIdle()
  agent.script = () => null
  await follows()
}

/** The number of the place in a prompt whose text has these words. */
export function placeIn(prompt: string, words: string): number {
  const at = placesIn(prompt).find((p) => p.text.includes(words))
  if (!at) throw new Error(`no place of the prompt has “${words}”`)
  return at.place
}
/** The numbered places of a prompt with their texts. */
export const placesIn = (prompt: string): Array<{ place: number; text: string }> => [...prompt.matchAll(/\[place (\d+)\][^\n]*\n([\s\S]*?)\n\[end of place \1\]/g)].map((m) => ({ place: Number(m[1]), text: m[2]! }))
export const answered = (value: unknown): Partial<SpecAgentJobResult> => ({ reply: `Done.\n\n\`\`\`\`difference-changes\n${JSON.stringify(value)}\n\`\`\`\`\n` })

export interface SuggestionRow {
  id: string
  documentId: string
  status: string
  before: string
  after: string
  source: string
}
export const suggestions = async (s: Scene) =>
  (await w.t.admin`select id::text as id, document_id::text as "documentId", status, before_text as before, after_text as after, source from spec_suggestions where project_id = ${s.projectId} order by created_at, id`) as unknown as SuggestionRow[]
export const textOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
export const settleSuggestion = async (who: Person, id: string, how: 'accept' | 'reject') => {
  const res = await app.call(who, 'POST', `${org()}/suggestions/${id}/${how}`, how === 'reject' ? {} : undefined)
  expect([res.status, res.body?.error?.code ?? null]).toEqual([200, null])
}
/** The texts are stored a moment after a decision. */
export const stored = () => Bun.sleep(300)
export const notified = async (type: string) => {
  const rows = (await w.t.admin`delete from notifications where org_id = ${A} and type = ${type} returning user_id, payload`) as Array<{ user_id: string; payload: Record<string, unknown> }>
  const name = (id: string) => Object.entries(P).find(([, p]) => p.userId === id)?.[0] ?? id
  return rows.map((r) => ({ who: name(r.user_id), payload: r.payload })).sort((a, b) => a.who.localeCompare(b.who))
}
