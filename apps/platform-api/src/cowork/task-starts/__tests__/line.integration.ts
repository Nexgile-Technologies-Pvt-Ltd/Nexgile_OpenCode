/**
 * AUT-1 with TIM-4 on PostgreSQL and the fake provider: what came in for workspaces that wait in line for a place. One place, three workspaces:
 * each one's messages start once and in their order, never two machines at once, and the page says that they wait in line.
 */
import { createJobQueue } from '@nexgile/db'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { JobRegistry } from '../../../jobs/registry.ts'
import { lineWorld, type LineWorld } from '../../../modules/runners/line/__tests__/line-world.ts'
import { getWorkspace } from '../../../modules/runners/store.ts'
import { forgetRunnerWorkspace } from '../../../specs/agent-jobs/runner-workspace.ts'
import { taskStartsEnvOf, type TaskStartsEnv } from '../env.ts'
import { registerTaskStartJobs } from '../jobs.ts'
import { planStart } from '../start.ts'
import { addMessages, putTasks, readTask, waitingOf } from '../store.ts'
import { FakeWorkspaces, task } from './world.ts'

setDefaultTimeout(60_000)

let l: LineWorld
beforeAll(async () => {
  l = await lineWorld()
}, 60_000)
afterAll(async () => {
  await l?.close()
})

test('three workspaces, one place: all of it starts, in its order, one machine at a time', async () => {
  const org = await l.org('Startline')
  const spaces = new FakeWorkspaces()
  const runners = l.services()
  forgetRunnerWorkspace()
  const queue = createJobQueue(l.w.t.db)
  const env: TaskStartsEnv = { ...taskStartsEnvOf(l.w.deps), queue, now: () => l.w.clock.now, line: runners.line, runnerCalls: spaces.runner.deps, flags: { isEnabled: () => true } }
  const registry = new JobRegistry()
  registerTaskStartJobs(registry, () => env)
  spaces.reach = async ({ orgId, workspaceId }) => {
    const [ws] = (await l.w.t.admin`select kind from workspaces where id = ${workspaceId}`) as Array<{ kind: string }>
    expect(ws!.kind).toBe('interactive')
    await runners.ensureRunning(orgId, workspaceId, 'platform_call')
  }
  // A person's workspace is never stopped for another one: its place is free once it went to sleep by itself, after its runs.
  const sleeps = async (workspaceId: string) => {
    await l.w.t.db.withOrg(org.orgId, async (tx) => runners.requestStop(tx, (await getWorkspace(tx, workspaceId, { forUpdate: true }))!, 'idle'))
    await runners.kick(org.orgId, workspaceId)
  }
  spaces.after = async (workspaceId) => {
    if (spaces.numbers(workspaceId).length === 3) setTimeout(() => void sleeps(workspaceId).catch(() => undefined), 20)
  }

  const all: string[] = []
  for (let i = 0; i < 3; i++) {
    const id = Bun.randomUUIDv7()
    all.push(id)
    await l.w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${id}, ${org.orgId}, ${`Cowork ${i}`}, ${org.owner.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
    await l.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${id}, ${org.orgId}, ${org.owner.userId}, 'owner', ${org.owner.userId})`
  }
  const send = (workspaceId: string, n: number) =>
    l.w.t.db.withOrg(org.orgId, async (tx) => {
      const now = new Date(l.w.clock.now)
      const key = { workspaceId, taskId: 't' }
      if (!(await readTask(tx, key))) await putTasks(tx, workspaceId, [task('t')], now)
      await readTask(tx, key, { lock: true })
      const { isNew } = await addMessages(tx, key, [{ kind: 'address', title: `${n}`, content: { kind: 'json', value: { n } }, bytes: 10, keyHash: null, inNameOf: org.owner.userId }], now)
      if (isNew) await planStart(tx, env, workspaceId, now)
    })
  for (const id of all) for (let n = 1; n <= 3; n++) await send(id, n)

  const reasons = new Set<string>()
  const look = async () => {
    l.w.clock.now = Math.max(l.w.clock.now, Date.now())
    for (const workspaceId of all) {
      const { queue } = await l.w.t.db.withOrg(org.orgId, (tx) => waitingOf(tx, { workspaceId, taskId: 't' }))
      if (queue) reasons.add(queue.reason)
    }
    return all.every((id) => spaces.numbers(id).length === 3)
  }
  await l.server({ runners, registry }).run(look, 15_000)
  for (const id of all) expect(spaces.numbers(id)).toEqual([1, 2, 3])
  expect(l.provider.most).toBe(1)
  expect(reasons.has('line')).toBe(true)
  expect((await l.w.t.admin`select 1 from cowork_task_queues where org_id = ${org.orgId}`).length).toBe(0)
  expect((await l.w.t.admin`select subject from workspace_line where org_id = ${org.orgId} and state = 'waiting'`).length).toBe(0)
})
