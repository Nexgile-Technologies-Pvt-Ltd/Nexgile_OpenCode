/** TIM-4: cloud runs that find all workspaces busy, against PostgreSQL and the real services of the runners. Run by `bun run test:platform handoff/__tests__/in-line`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StartWorkItemThreadRequest } from '@nexgile/shared/threads/work-items'
import { createFakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { addMember, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { JobRegistry } from '../../jobs/registry.ts'
import type { RunnerServices } from '../../modules/runners/index.ts'
import { ENGINE_WS, overRunners } from '../../modules/runners/line/__tests__/ask-world.ts'
import { lineWorld, type LineWorld, type Server } from '../../modules/runners/line/__tests__/line-world.ts'
import { connectRepository, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { createWorkItem } from '../../specs/work-items/service.ts'
import { registerHandoffJobs } from '../dispatcher.ts'
import { handoffEnvOf } from '../env.ts'
import { configureHandoff, endRun, WATCHDOG_JOB, type HandoffEnv } from '../service.ts'
import { startCloudTaskWith } from '../start-cloud-task.ts'

setDefaultTimeout(40_000)

let l: LineWorld
let env: HandoffEnv
let runners: RunnerServices
let server: Server
let app: WorldApp
let acme: { orgId: string; owner: Person }
let dana: Person
let project = ''
let other = ''
const repo = Bun.randomUUIDv7()
/** Workspaces of Cowork, each with the repository: the owner's two and Dana's. */
const ws: string[] = []
const threads: Array<{ runId: string; workspaceId: string }> = []

const status = async (id: string) => ((await l.w.t.admin`select status, error_code as error from work_item_runs where id = ${id}`)[0]) as { status: string; error: string | null }
const line = async () => ((await l.w.t.admin`select subject, state from workspace_line where kind = 'cloud' order by asked_at, id`) as Array<{ subject: string; state: string }>).map((r) => `${r.subject} ${r.state}`)
const until = (ok: () => Promise<boolean> | boolean) => server.run(ok, 15_000)
const runs = (id: string) => async () => (await status(id)).status === 'running'
const waits = (n: number) => async () => ((await l.w.t.admin`select count(*)::int as n from workspace_line where state = 'waiting'`)[0] as { n: number }).n === n
const ends = (runId: string) => endRun(env, acme.orgId, runId, { status: 'finished' })
/** A person's workspace sleeps when they stop it, or after its own time. */
async function stop(workspaceId: string) {
  const who = workspaceId === ws[2] ? dana : acme.owner
  const stopped = await app.call(who, 'POST', `/api/v1/orgs/${acme.orgId}/workspaces/${workspaceId}/stop`, {})
  if (stopped.status >= 300) throw new Error(`answered ${stopped.status} ${stopped.text}`)
}

let n = 0
async function run(workspaceId: string, o: { who?: Person; project?: string } = {}): Promise<string> {
  const who = o.who ?? acme.owner
  const actor = { userId: acme.owner.userId, source: 'person' as const }
  const key = await l.w.t.db.withOrg(acme.orgId, async (tx) => (await createWorkItem(tx, env.work, actor, o.project ?? project, { title: `Item ${++n}`, description: { purpose: 'Darker.' } })).id, { userId: acme.owner.userId, name: 'test' })
  const made = await app.call(who, 'POST', `/api/v1/orgs/${acme.orgId}/work-items/${key}/cloud-runs`, { workspaceId, repositoryId: repo })
  if (made.status !== 202) throw new Error(`answered ${made.status} ${made.text}`)
  return made.body.run.id
}

beforeAll(async () => {
  l = await lineWorld()
  acme = await l.org('Cloud')
  dana = await l.w.signIn('dana-cloud@acme.test')
  await addMember(l.w, acme.orgId, dana, 'editor')
  project = await l.project(acme, 'Shop')
  other = await l.project(acme, 'Stock')
  const at = new Date(l.w.clock.now)
  const installation = Bun.randomUUIDv7()
  await l.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${acme.orgId}, 'github', 'line-cloud', 'line-cloud', 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${acme.owner.userId}, ${at}, ${at})`
  await l.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${repo}, ${acme.orgId}, ${installation}, 'github', 'line-cloud-app', 'line-cloud/app', 'main', true, 'https://github.com/line-cloud/app', 'https://github.com/line-cloud/app.git', ${at}, ${at})`
  const ctx = { audit: l.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => l.w.clock.now }
  const actor = { userId: acme.owner.userId, source: 'person' as const }
  await l.w.t.db.withOrg(
    acme.orgId,
    async (tx) => {
      for (const id of [project, other]) {
        await putMember(tx, ctx, actor, id, dana.userId, 'editor')
        await connectRepository(tx, ctx, actor, id, { gitRepositoryId: repo })
      }
    },
    { userId: acme.owner.userId, name: 'test' },
  )
  for (const [i, who] of [acme.owner, acme.owner, dana].entries()) {
    const id = Bun.randomUUIDv7()
    await l.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${id}, ${acme.orgId}, ${`Cowork ${i}`}, ${who.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
    await l.w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${acme.orgId}, ${repo}, 0)`
    await l.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${acme.orgId}, ${who.userId}, 'owner', ${who.userId}, ${at})`
    ws.push(id)
  }
  runners = l.services()
  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('threads:startWorkItemThread', (args, call) => {
    const req = args[1] as StartWorkItemThreadRequest
    const runId = req.input?.item.runId ?? req.task!.runId
    threads.push({ runId, workspaceId: call.target.workspaceId })
    return { ok: true, projectId: 'p-1', threadId: `thread-${runId}`, branch: `nexgile/${runId}` }
  })
  runner.onCall('threads:stopThread', () => undefined)
  app = l.w.app({ deps: { runners } })
  env = { ...handoffEnvOf(app.deps), config: { defaultBudgetUsd: 5, maxBudgetUsd: 50, personRunsPerHour: 1_000, activePerOrg: 1_000, orgDailyBudgetUsd: 1_000_000 }, now: () => l.w.clock.now, startTimeoutSeconds: 120, flagEnabled: () => true, runnerCalls: overRunners(runner, runners) }
  configureHandoff(env)
  const registry = new JobRegistry()
  registerHandoffJobs(registry)
  server = l.server({ registry, runners, passMs: 200 })
}, 60_000)
afterAll(async () => {
  configureHandoff(null)
  await l?.close()
})
beforeEach(async () => {
  await l.w.t.admin`update work_item_runs set status = 'stopped', finished_at = now() where status in ('queued', 'starting', 'running', 'needs_you')`
  await l.w.t.admin`delete from workspace_line`
  await l.w.t.admin`delete from jobs`
  await l.w.t.admin`update runner_instances set stopped_at = now(), stop_reason = 'test' where stopped_at is null`
  await l.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', last_active_at = null, provider_ref = null where desired_state <> 'deleted'`
  l.provider.runners.clear()
  l.flag.on = true
  l.w.clock.now = Math.max(l.w.clock.now, Date.now())
  threads.length = 0
})

describe('a cloud run while all workspaces are busy', () => {
  test('waits, longer than a start may take, and starts by itself once a workspace stopped', async () => {
    const first = await run(ws[0]!)
    await until(runs(first))
    const second = await run(ws[1]!)
    const third = await run(ws[2]!, { who: dana })
    await until(waits(2))
    expect([await status(second), await status(third)]).toEqual([{ status: 'queued', error: null }, { status: 'queued', error: null }])
    l.w.clock.now += 60 * 60_000
    await l.w.t.admin`update jobs set run_at = now() where status = 'queued' and kind = ${WATCHDOG_JOB}`
    await until(async () => ((await l.w.t.admin`select 1 from jobs where kind = ${WATCHDOG_JOB} and status in ('queued', 'running') and run_at <= now()`) as unknown[]).length === 0)
    expect((await status(second)).status).toBe('queued')
    await ends(first)
    // nobody else's work puts a person's workspace to sleep
    await runners.line.pass()
    expect(threads).toHaveLength(1)
    await stop(ws[0]!)
    // the owner had a workspace since the two began to wait, so it is Dana's turn
    await until(runs(third))
    await ends(third)
    await stop(ws[2]!)
    await until(runs(second))
    expect(threads.map((t) => t.workspaceId)).toEqual([ws[0]!, ws[2]!, ws[1]!])
    expect(l.provider.most).toBe(1)
    await ends(second)
    expect(await line()).toEqual([`cloud:${first} ended`, `cloud:${second} ended`, `cloud:${third} ended`])
  })

  test('in a workspace that runs it starts at once, also while others wait', async () => {
    const first = await run(ws[0]!)
    await until(runs(first))
    const waiting = await run(ws[2]!, { who: dana })
    await until(waits(1))
    l.w.clock.now += 20 * 60_000
    const second = await run(ws[0]!)
    await until(runs(second))
    expect((await status(waiting)).status).toBe('queued')
    expect(await line()).toEqual([`cloud:${first} started`, `cloud:${waiting} waiting`, `cloud:${second} started`])
  })

  test('stopped while it waits, or its project deleted, it leaves the line and starts no thread', async () => {
    const first = await run(ws[0]!)
    await until(runs(first))
    const second = await run(ws[1]!)
    await until(waits(1)) // each comes to the line when its job runs, and two jobs run in any order
    const third = await run(ws[2]!, { who: dana, project: other })
    await until(waits(2))
    const stopped = await app.call(acme.owner, 'POST', `/api/v1/orgs/${acme.orgId}/cloud-runs/${second}/stop`, {})
    expect([stopped.status, (await status(second)).status]).toEqual([200, 'stopped'])
    await l.w.t.admin`update spec_projects set archived_at = now() where id = ${other}`
    try {
      await until(async () => (await status(third)).status === 'failed')
      expect(await status(third)).toEqual({ status: 'failed', error: 'repository_gone' })
      expect(await line()).toEqual([`cloud:${first} started`, `cloud:${second} ended`, `cloud:${third} ended`])
      expect(threads).toHaveLength(1)
    } finally {
      await l.w.t.admin`update spec_projects set archived_at = null where id = ${other}`
    }
  })

  test("an automation's run waits behind a person's", async () => {
    const first = await run(ws[0]!)
    await until(runs(first))
    const { runId: automatic } = await startCloudTaskWith(env, { orgId: acme.orgId, projectId: project, prompt: 'Read the log', budgetUsd: 1, runAs: acme.owner.userId, workspaceId: ws[1]! })
    await until(waits(1))
    l.w.clock.now += 1_000
    const persons = await run(ws[2]!, { who: dana })
    await until(waits(2))
    await ends(first)
    await stop(ws[0]!)
    await until(runs(persons))
    expect((await status(automatic)).status).toBe('queued')
  })

  test('with the switch off it is refused, as before', async () => {
    const first = await run(ws[0]!)
    await until(runs(first))
    l.flag.on = false
    const second = await run(ws[1]!)
    await until(async () => (await status(second)).status !== 'queued' && (await status(second)).status !== 'starting')
    expect(await status(second)).toEqual({ status: 'refused', error: 'quota_exceeded' })
    expect(await line()).toEqual([`cloud:${first} started`])
  })
})
