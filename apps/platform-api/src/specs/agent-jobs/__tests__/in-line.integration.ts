/** TIM-4: agent jobs that find all workspaces busy (../in-line.ts), against PostgreSQL and the real services of the runners. Run by `bun run test:platform agent-jobs/__tests__/in-line`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { SpecAgentJobRequest } from '@nexgile/spec-model'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { askWorld, ENGINE_WS, overRunners, type AskWorld } from '../../../modules/runners/line/__tests__/ask-world.ts'
import { lineWorld, type LineWorld, type Server } from '../../../modules/runners/line/__tests__/line-world.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { createSpec, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { agentJobsEnvOf } from '../env.ts'
import { agentJobWaitsIdle, registerAgentJobJobs, WATCHDOG_GRACE_MS } from '../dispatcher.ts'
import { configureAgentJobs, WATCHDOG_JOB, type AgentJobsEnv } from '../service.ts'

setDefaultTimeout(40_000)

let l: LineWorld
let ask: AskWorld
let server: Server
let acme: { orgId: string; owner: Person }
let env: AgentJobsEnv
let collab: CollabService | null = null
let shop = ''
const projects: string[] = []
/** What reached a runner, in order. */
const drafts: Array<{ req: SpecAgentJobRequest; workspaceId: string }> = []
let answers = true

const REPLY = '````markdown\n# Requirements Document\n\n## Requirements\n\n### Requirement 1\n\n#### Acceptance Criteria\n\n1. WHEN an export is asked for, THE Service SHALL send it.\n````\n'
const say = async (d: (typeof drafts)[number]) => {
  ask.runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId: d.req.jobId, sessionId: 's', ok: true, reply: REPLY, usage: { model: 'scripted', inputTokens: 1, outputTokens: 1, costUsd: 0.01 } }])
  const until = performance.now() + 5_000
  while ((await job(d.req.jobId)).finished === null && performance.now() < until) await Bun.sleep(10)
  await l.saysIdle(acme.orgId, d.workspaceId)
}

beforeAll(async () => {
  l = await lineWorld()
  acme = await l.org('Drafting')
  ask = await askWorld(l, acme)
  shop = await l.project(acme, 'Shop')
  for (const name of ['Stock', 'Billing']) projects.push(await l.project(acme, name))
  ask.runner.onCall('specs:runAgentJob', (args, call) => {
    const made = { req: args[1] as SpecAgentJobRequest, workspaceId: call.target.workspaceId }
    drafts.push(made)
    if (answers) setTimeout(() => void say(made).catch(() => undefined), 5)
    return { sessionId: `job-${drafts.length}` }
  })
  ask.runner.onCall('specs:cancelAgentJob', () => null)
  const base = agentJobsEnvOf(l.w.deps)
  collab = await startCollab({
    db: l.w.t.db, config: l.w.deps.config.specsCollab, logger: l.w.deps.logger, authenticator: l.w.deps.authenticator, audit: l.w.deps.auditSink, now: () => l.w.clock.now,
    webSockets: new WebSocketRouteRegistry(), flags: l.w.deps.flags,
  })
  env = { ...base, now: () => l.w.clock.now, flagEnabled: () => true, mcpUrl: undefined, runnerCalls: overRunners(ask.runner, ask.runners), runners: ask.runners, waitPollMs: 25, flagPollMs: 100 } as AgentJobsEnv
  configureAgentJobs(env)
  registerAgentJobJobs(ask.registry)
  server = l.server({ registry: ask.registry, runners: ask.runners, passMs: 200 })
}, 60_000)
afterAll(async () => {
  for (const d of drafts) await say(d).catch(() => undefined)
  await agentJobWaitsIdle()
  configureAgentJobs(null)
  await collab?.close()
  await ask?.close()
  await l?.close()
})
beforeEach(async () => {
  for (const t of ask.turns.splice(0)) await t.answers().catch(() => undefined)
  await l.w.t.admin`update agent_jobs set status = 'failed', finished_at = now() where finished_at is null`
  await agentJobWaitsIdle()
  drafts.length = 0
  await l.w.t.admin`delete from workspace_line`
  await l.w.t.admin`delete from jobs`
  await l.w.t.admin`update runner_instances set stopped_at = now(), stop_reason = 'test' where stopped_at is null`
  await l.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', last_active_at = null, provider_ref = null where desired_state <> 'deleted'`
  l.provider.runners.clear()
  l.provider.most = 0
  l.flag.on = true
  l.w.clock.now = Date.now()
  ask.script.atOnce = true
  answers = true
})

const jobPath = (id: string) => `/api/v1/orgs/${acme.orgId}/agent-jobs/${id}`
const job = async (id: string) => ((await l.w.t.admin`select status, error_code as error, error_detail as detail, finished_at as finished, started_at as started from agent_jobs where id = ${id}`)[0] ?? { status: 'gone', error: null, detail: null, finished: null, started: null }) as { status: string; error: string | null; detail: string | null; finished: Date | null; started: Date | null }
const line = async () => ((await l.w.t.admin`select kind, state, rank from workspace_line where kind <> 'chat' order by asked_at, id`) as Array<{ kind: string; state: string; rank: number }>).map((r) => `${r.kind} ${r.rank} ${r.state}`)
const waits = async (n: number) => ((await l.w.t.admin`select count(*)::int as n from workspace_line where state = 'waiting'`)[0] as { n: number }).n === n
const until = (ok: () => Promise<boolean> | boolean) => server.run(ok, 15_000)
let specs = 0
async function draft(projectId: string): Promise<string> {
  const ctx = { audit: l.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => l.w.clock.now }
  const actor = { userId: acme.owner.userId, source: 'person' as const }
  const made = await l.w.t.db.withOrg(acme.orgId, (tx) => createSpec(tx, ctx, actor, projectId, { name: `Export ${++specs}`, type: 'feature', markdown: { requirements: 'The export.\n' } }), { userId: acme.owner.userId })
  const sent = await l.w.app().call(acme.owner, 'POST', `/api/v1/orgs/${acme.orgId}/spec-projects/${projectId}/agent-jobs`, { kind: 'draft', target: 'requirements', specId: made.spec.id })
  if (sent.status !== 202) throw new Error(`answered ${sent.status} ${sent.text}`)
  return sent.body.job.id as string
}
/** A question of another project has the only workspace. */
async function busy() {
  ask.script.atOnce = false
  const q = await ask.ask(acme.owner, shop, 'How long does the export take?')
  await until(() => ask.turns.some((t) => t.req.messageId === q.messageId))
  return ask.turns[0]!
}

describe('agent jobs while all workspaces are busy', () => {
  test('wait in line as queued, and are done by themselves, one after the other', async () => {
    const question = await busy()
    const one = await draft(projects[0]!)
    l.w.clock.now += 1_000
    const two = await draft(projects[1]!)
    await until(() => waits(2))
    expect(await line()).toEqual(['draft 2 waiting', 'draft 2 waiting'])
    await until(async () => (await job(one)).status === 'queued' && (await job(two)).status === 'queued')
    expect(drafts).toHaveLength(0)
    await question.answers()
    await until(async () => (await job(one)).finished !== null && (await job(two)).finished !== null)
    expect([await job(one), await job(two)]).toMatchObject([{ status: 'succeeded', error: null }, { status: 'succeeded', error: null }])
    expect(drafts.map((d) => d.req.jobId)).toEqual([one, two])
    expect(l.provider.most).toBe(1)
    expect(await line()).toEqual(['draft 2 ended', 'draft 2 ended'])
  })

  test('longer than five tries of before: twenty minutes in line are no failure', async () => {
    const question = await busy()
    const one = await draft(projects[0]!)
    await until(() => waits(1))
    for (let i = 0; i < 4; i++) {
      l.w.clock.now += 5 * 60_000
      await l.saysIdle(acme.orgId, question.workspaceId, true)
      await l.w.t.admin`update jobs set run_at = now() where status = 'queued' and kind = ${WATCHDOG_JOB}`
      await until(async () => ((await l.w.t.admin`select 1 from jobs where status in ('queued', 'running') and run_at <= now()`) as unknown[]).length === 0)
    }
    expect(await job(one)).toMatchObject({ status: 'queued', error: null })
    l.w.clock.now += 1_000
    // the watchdog of its first dispatch comes while its workspace starts
    answers = false
    await question.answers()
    await until(() => drafts.length === 1)
    await l.w.t.admin`update agent_jobs set status = 'dispatched', started_at = null where id = ${one}`
    await l.w.t.admin`insert into jobs (id, org_id, kind, payload, run_at, max_attempts) values (${Bun.randomUUIDv7()}, ${acme.orgId}, ${WATCHDOG_JOB}, ${{ jobId: one, deadline: l.w.clock.now - 1 }}::jsonb, now(), 3)`
    await until(async () => ((await l.w.t.admin`select 1 from jobs where kind = ${WATCHDOG_JOB} and status in ('queued', 'running') and run_at <= now()`) as unknown[]).length === 0)
    expect((await job(one)).status).toBe('dispatched')
    // ... and the one of its place ends it, when no answer comes
    l.w.clock.now += env.config.jobTimeoutMs + WATCHDOG_GRACE_MS + 1_000
    await l.w.t.admin`update jobs set run_at = now() where status = 'queued' and kind = ${WATCHDOG_JOB}`
    await until(async () => (await job(one)).finished !== null)
    expect(await job(one)).toMatchObject({ status: 'failed', error: 'lost' })
    expect(await line()).toEqual(['draft 2 ended'])
  })

  test('canceled while it waits, it leaves the line, and no runner hears of it', async () => {
    const question = await busy()
    const one = await draft(projects[0]!)
    const two = await draft(projects[1]!)
    await until(() => waits(2))
    expect((await l.w.app().call(acme.owner, 'POST', `${jobPath(one)}/cancel`, {})).status).toBe(200)
    expect(await job(one)).toMatchObject({ status: 'canceled' })
    expect(await waits(1)).toBe(true)
    await question.answers()
    await until(async () => (await job(two)).finished !== null)
    expect(drafts.map((d) => d.req.jobId)).toEqual([two])
  })

  test('a question that comes later goes first', async () => {
    const question = await busy()
    const one = await draft(projects[0]!)
    await until(() => waits(1))
    const later = await ask.ask(acme.owner, projects[1]!, 'Quickly?')
    await until(() => waits(2))
    ask.script.atOnce = true
    await question.answers()
    await until(async () => (await job(one)).finished !== null)
    const at = (await l.w.t.admin`select finished_at as at from spec_agent_chat_messages where id = ${later.messageId}`)[0] as { at: Date }
    expect(at.at.getTime()).toBeLessThanOrEqual((await job(one)).finished!.getTime())
    expect(ask.turns[1]!.req.messageId).toBe(later.messageId)
  })

  test('the project is deleted meanwhile: it ends, and nobody waits any more', async () => {
    const question = await busy()
    const gone = await l.project(acme, 'Gone')
    const one = await draft(gone)
    await until(() => waits(1))
    expect((await l.w.app().call(acme.owner, 'DELETE', `/api/v1/orgs/${acme.orgId}/spec-projects/${gone}`)).status).toBe(202)
    await question.answers()
    await until(async () => (await job(one)).finished !== null)
    expect(await job(one)).toMatchObject({ status: 'failed', error: 'target_gone', detail: 'project_deleted' })
    expect(drafts).toHaveLength(0)
    expect(await line()).toEqual(['draft 2 ended'])
  })

  test('with the switch off it is tried again and fails, as before', async () => {
    await busy()
    l.flag.on = false
    const one = await draft(projects[0]!)
    await until(async () => (await job(one)).finished !== null)
    expect(await job(one)).toMatchObject({ status: 'failed', error: 'running_limit' })
    expect(await line()).toEqual([])
  })
})
