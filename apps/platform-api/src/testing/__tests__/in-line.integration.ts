/** TIM-4: the test agent finds all workspaces busy: a run of test cases, and a walk through a program (specs/lost-programs). PostgreSQL and the real services of the runners. Run by `bun run test:platform testing/__tests__/in-line`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { SpecTestExecutionRequest } from '@nexgile/shared/specs/test-execution-runner'
import { BASE, type Person } from '../../../test/helpers/two-orgs.ts'
import { askWorld, ENGINE_WS, overRunners, type AskWorld } from '../../modules/runners/line/__tests__/ask-world.ts'
import { lineWorld, type LineWorld, type Server } from '../../modules/runners/line/__tests__/line-world.ts'
import { registerLostProgramJobs } from '../../specs/lost-programs/session.ts'
import { configureTestAgent, registerTestAgentJobs, testAgentWaitsIdle, WATCHDOG_JOB, type TestAgentEnv } from '../agent-run.ts'
import { testsJobEnv } from '../routes.ts'

setDefaultTimeout(40_000)

const HOST = 'qa.acme.test'
let l: LineWorld
let ask: AskWorld
let server: Server
let acme: { orgId: string; owner: Person }
let env: TestAgentEnv
let shop = ''
let stock = ''
/** What reached a runner, in order. */
const turns: Array<{ req: SpecTestExecutionRequest; workspaceId: string; over: boolean }> = []
let answers = true

const ends = async (t: (typeof turns)[number]) => {
  if (t.over) return
  t.over = true
  ask.runner.push('specs:testExecutionFinished', [ENGINE_WS, { runId: t.req.runId, executionId: t.req.executionId, sessionId: 's', kind: 'done', recorded: false, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.01, toolCalls: 0 }, evidence: [] }])
  await Bun.sleep(150)
  await l.saysIdle(acme.orgId, t.workspaceId)
}
const call = async (method: string, path: string, body?: unknown) => {
  const a = await l.w.app().call(acme.owner, method, `/api/v1/orgs/${acme.orgId}${path}`, body)
  if (a.status >= 300) throw new Error(`${method} ${path} answered ${a.status} ${a.text}`)
  return a.body
}

beforeAll(async () => {
  l = await lineWorld()
  acme = await l.org('Testing')
  ask = await askWorld(l, acme)
  shop = await l.project(acme, 'Shop')
  stock = await l.project(acme, 'Stock')
  await l.w.t.admin`update organizations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{egress}', jsonb_build_object('allowedHosts', jsonb_build_array(${HOST}::text))) where id = ${acme.orgId}`
  ask.runner.onCall('specs:runTestExecution', (args, at) => {
    const t = { req: args[1] as SpecTestExecutionRequest, workspaceId: at.target.workspaceId, over: false }
    turns.push(t)
    if (answers) setTimeout(() => void ends(t).catch(() => undefined), 5)
    return { sessionId: `session-${turns.length}`, continued: false, toolsReachable: true }
  })
  ask.runner.onCall('specs:cancelTestExecution', () => ({ stopped: true }))
  ask.runner.onCall('specs:releaseTestExecutionEvidence', () => ({ released: true }))
  ask.runner.onCall('specs:closeTestRun', () => ({ closed: true }))
  env = {
    db: l.w.t.db, config: l.w.config.specsTestAgent, orgDailyCostUsd: 100, now: () => l.w.clock.now, logger: l.w.deps.logger, flagEnabled: (key) => key !== 'specs.open_repository',
    runnerCalls: overRunners(ask.runner, ask.runners), runners: ask.runners, objects: l.w.deps.objects, tests: () => testsJobEnv(l.w.deps), mcpUrl: `${BASE}/mcp`, waitPollMs: 25, flagPollMs: 1_000, keys: l.w.deps.keys,
  }
  configureTestAgent(env)
  registerTestAgentJobs(ask.registry)
  registerLostProgramJobs(ask.registry)
  server = l.server({ registry: ask.registry, runners: ask.runners, passMs: 200 })
}, 60_000)
afterAll(async () => {
  for (const t of turns) await ends(t).catch(() => undefined)
  configureTestAgent(null)
  await testAgentWaitsIdle()
  await ask?.close()
  await l?.close()
})
beforeEach(async () => {
  for (const t of ask.turns.splice(0)) await t.answers().catch(() => undefined)
  await l.w.t.admin`update test_agent_runs set status = 'stopped', error_code = 'stopped', finished_at = now() where finished_at is null`
  await l.w.t.admin`update lost_program_sessions set status = 'stopped', error_code = 'stopped', finished_at = now() where finished_at is null`
  await testAgentWaitsIdle()
  turns.length = 0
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

/** The agent works on a started test run with `n` cases. */
async function agentRun(n: number): Promise<{ runId: string; id: string }> {
  const caseIds: string[] = []
  for (let i = 0; i < n; i++) caseIds.push((await call('POST', `/spec-projects/${stock}/test-cases`, { title: `Case ${i + 1}`, preconditions: 'Signed out.', steps: [{ action: 'Open the page', expected: 'It opens' }], status: 'active' })).testCase.id)
  const runId = (await call('POST', `/spec-projects/${stock}/test-runs`, { name: 'Release 2.4', caseIds })).run.id as string
  await call('POST', `/test-runs/${runId}/start`)
  return { runId, id: (await call('POST', `/test-runs/${runId}/agent-run`, { environmentUrl: `https://${HOST}/login`, testSystem: true })).agentRun.id }
}
const row = async (id: string) =>
  ((await l.w.t.admin`select status, error_code as error, position, current_execution_id as current, started_at as started, finished_at as finished from test_agent_runs where id = ${id}`)[0]) as { status: string; error: string | null; position: number; current: string | null; started: Date | null; finished: Date | null }
const line = async () => ((await l.w.t.admin`select kind, state from workspace_line where kind <> 'chat' order by asked_at, id`) as Array<{ kind: string; state: string }>).map((r) => `${r.kind} ${r.state}`)
const waits = async (n: number) => ((await l.w.t.admin`select count(*)::int as n from workspace_line where state = 'waiting'`)[0] as { n: number }).n === n
const until = (ok: () => Promise<boolean> | boolean) => server.run(ok, 15_000)
/** A question of another project has the only workspace. */
async function busy(project = shop) {
  ask.script.atOnce = false
  const q = await ask.ask(acme.owner, project, 'How long does the export take?')
  await until(() => ask.turns.some((t) => t.req.messageId === q.messageId))
  return ask.turns.find((t) => t.req.messageId === q.messageId)!
}

describe('a run of the test agent while all workspaces are busy', () => {
  test('waits in line as one that has not begun, and does its cases by itself', async () => {
    const question = await busy()
    const run = await agentRun(2)
    await until(async () => (await waits(1)) && (await row(run.id)).status === 'queued')
    expect(await row(run.id)).toMatchObject({ status: 'queued', position: 0, current: null, started: null })
    // the watchdog of its first look finds nothing lost
    l.w.clock.now += 20 * 60_000
    await l.saysIdle(acme.orgId, question.workspaceId, true)
    await l.w.t.admin`update jobs set run_at = now() where status = 'queued' and kind = ${WATCHDOG_JOB}`
    await until(async () => ((await l.w.t.admin`select 1 from jobs where kind = ${WATCHDOG_JOB} and status in ('queued', 'running')`) as unknown[]).length === 0)
    expect((await row(run.id)).status).toBe('queued')
    l.w.clock.now += 1_000
    await question.answers()
    await until(async () => (await row(run.id)).finished !== null)
    expect(await row(run.id)).toMatchObject({ status: 'finished', error: null, position: 2 })
    expect(turns).toHaveLength(2)
    expect(await line()).toEqual(['test ended', 'test ended'])
    expect(l.provider.most).toBe(1)
  })

  test('a question goes before its next case; then it goes on where it was', async () => {
    answers = false
    const run = await agentRun(2)
    await until(() => turns.length === 1)
    ask.script.atOnce = false
    const q = await ask.ask(acme.owner, shop, 'Quickly?')
    await until(() => waits(1))
    await ends(turns[0]!)
    await until(() => ask.turns.some((t) => t.req.messageId === q.messageId))
    expect(turns).toHaveLength(1)
    expect(await row(run.id)).toMatchObject({ status: 'running', position: 1, current: null })
    // between two cases nobody has lost its turn
    await l.w.t.admin`update jobs set run_at = now() where status = 'queued' and kind = ${WATCHDOG_JOB}`
    await until(async () => ((await l.w.t.admin`select 1 from jobs where kind = ${WATCHDOG_JOB} and status in ('queued', 'running')`) as unknown[]).length === 0)
    expect(turns).toHaveLength(1)
    answers = true
    await ask.turns[0]!.answers()
    await until(async () => (await row(run.id)).finished !== null)
    expect(await row(run.id)).toMatchObject({ status: 'finished', position: 2 })
    expect(turns).toHaveLength(2)
  })

  test('stopped while it waits, it leaves the line, and no case is run', async () => {
    const question = await busy()
    const run = await agentRun(1)
    await until(() => waits(1))
    await call('POST', `/test-runs/${run.runId}/agent-run/stop`)
    expect(await row(run.id)).toMatchObject({ status: 'stopped', error: 'stopped' })
    expect(await line()).toEqual(['test ended'])
    await question.answers()
    expect(turns).toHaveLength(0)
  })

  test('with the switch off it is tried again and fails, as before', async () => {
    await busy()
    l.flag.on = false
    const run = await agentRun(1)
    await until(async () => (await row(run.id)).finished !== null)
    expect(await row(run.id)).toMatchObject({ status: 'failed', error: 'running_limit' })
    expect(await line()).toEqual([])
  })
})

describe('a walk through a program while all workspaces are busy', () => {
  const session = async (programId: string) =>
    ((await l.w.t.admin`select status, error_code as error, started_at as started from lost_program_sessions where program_id = ${programId}`)[0]) as { status: string; error: string | null; started: Date | null }
  async function walk(): Promise<string> {
    const at = `/spec-projects/${stock}/lost-programs`
    const program = await call('POST', at, { name: `Invoices ${crypto.randomUUID().slice(0, 8)}`, about: 'Prints the invoices.', testAddress: `https://${HOST}/`, isTest: true })
    await call('POST', `${at}/${program.id}/session`, {})
    return program.id as string
  }

  test('waits in line as one that has not begun, longer than a walk may take, and is done by itself', async () => {
    const question = await busy()
    const program = await walk()
    await until(async () => (await waits(1)) && (await session(program)).status === 'queued')
    l.w.clock.now += 40 * 60_000
    await l.saysIdle(acme.orgId, question.workspaceId, true)
    await l.w.t.admin`update jobs set run_at = now() where status = 'queued' and kind like '%watchdog%'`
    await until(async () => ((await l.w.t.admin`select 1 from jobs where kind like 'specs.lost%' and status in ('queued', 'running') and run_at <= now()`) as unknown[]).length === 0)
    expect(await session(program)).toEqual({ status: 'queued', error: null, started: null })
    l.w.clock.now += 1_000
    await question.answers()
    await until(async () => (await session(program)).status === 'done')
    expect(turns).toHaveLength(1)
    expect(await line()).toEqual(['session ended'])
  })

  test('stopped while it waits, it leaves the line', async () => {
    await busy()
    const program = await walk()
    await until(() => waits(1))
    await call('POST', `/spec-projects/${stock}/lost-programs/${program}/session/stop`, {})
    expect((await session(program)).status).toBe('stopped')
    expect(await line()).toEqual(['session ended'])
    expect(turns).toHaveLength(0)
  })
})
