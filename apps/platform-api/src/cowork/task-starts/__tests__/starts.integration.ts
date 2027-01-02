/**
 * AUT-1 (#2348) on PostgreSQL: what came in starts its runs, once each and in its order: a workspace that sleeps, that cannot run, that dies in
 * the middle, two servers at once, 30 ends at random places, the rights of a run, a task that goes away or off, a day of waiting, how the runs
 * stand, the sweep and the cleanup. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { createJobQueue } from '@nexgile/db'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TaskOverview } from '@nexgile/platform-client'
import { RunnerTasksResponse } from '@nexgile/platform-client/internal'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../../modules/runners/errors.ts'
import { BUDGET_ENDED } from '../../../modules/usage/runner-spending.ts'
import { ApiError } from '../../../http/errors.ts'
import { cleanUpTaskMessages, CLEANUP_JOB, SWEEP_JOB, sweepTaskStarts } from '../jobs.ts'
import { HOLD_MS, START_JOB, waitMs, whyNot } from '../start.ts'
import { addMessages, readTask } from '../store.ts'
import type { TaskStart } from '@nexgile/shared/threads/task-starts'
import { FakeWorkspaces, HOUR, MINUTE, startsWorld, task, type StartsWorld } from './world.ts'

setDefaultTimeout(60_000)

let s: StartsWorld
beforeAll(async () => {
  s = await startsWorld('aut1s')
}, 120_000)
afterAll(async () => {
  await s?.close()
})

const overview = async (ws: string, id: string) => TaskOverview.parse((await s.call(s.P.owner, 'GET', s.path(ws, id))).body)
async function fresh(ids = ['t1'], more: Parameters<typeof task>[1] = {}) {
  const ws = await s.workspace()
  await s.tell(ws, ids.map((id) => task(id, more)))
  const urls = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await s.address(ws, id)] as const)))
  return { ws, id: ids[0]!, url: urls[ids[0]!]!, urls }
}
/** The next try of the workspace is due. */
const later = (ms: number) => {
  s.w.clock.now += ms
}
const refuse = (reason: ConstructorParameters<typeof RunnerCallError>[0], detail?: string) => {
  throw new RunnerCallError(reason, `made up: ${reason}`, detail)
}
async function withSpaces<T>(change: Partial<Pick<FakeWorkspaces, 'before' | 'after' | 'answer'>>, fn: () => Promise<T>): Promise<T> {
  const { before, after, answer } = s.spaces
  Object.assign(s.spaces, change)
  try {
    return await fn()
  } finally {
    Object.assign(s.spaces, { before, after, answer })
  }
}

describe('from a message to its run', () => {
  // first in this file: the plans of the connections are made while the table is empty, as on the first day of an installation
  test('with thousands that wait in another workspace a start is as quick as before', async () => {
    await s.w.t.admin`alter table cowork_task_messages set (autovacuum_enabled = false)`
    const { ws, url } = await fresh()
    for (let i = 0; i < 12; i++) {
      await s.send(url, { title: `Alarm ${i}` })
      await s.jobs()
    }
    const other = await fresh()
    await s.send(other.url, { title: 'Many' })
    await s.w.t.admin`
      insert into cowork_task_messages (id, org_id, workspace_id, task_id, kind, number, received_at, title, content, bytes, state, taken_at, ended_at)
      select gen_random_uuid(), org_id, workspace_id, task_id, kind, number + n, received_at, title, case when n % 3 = 0 then content end, bytes,
        case when n % 3 = 0 then 'waiting' else 'finished' end, case when n % 3 > 0 then received_at end, case when n % 3 > 0 then received_at end
      from cowork_task_messages, generate_series(1, 9000) n where workspace_id = ${other.ws}`
    const at = performance.now()
    await s.send(url, { title: 'One more' })
    await s.send(other.url, { title: 'One more of many' })
    await withSpaces({ before: (id) => { if (id === other.ws) refuse('timeout') } }, () => s.jobs())
    expect(performance.now() - at).toBeLessThan(1_500)
    expect(s.spaces.runs.get(ws)).toHaveLength(13)
    await s.w.t.admin`delete from cowork_task_messages where workspace_id = ${other.ws}`
    await s.w.t.admin`alter table cowork_task_messages reset (autovacuum_enabled)`
    later(waitMs(1))
    await s.jobs()
  })
  test('in the order in which they came, with their fields, in the name of who made the address, and written down', async () => {
    const { ws, id, url } = await fresh(['t1'], { uses: ['title', 'who'] })
    for (let i = 1; i <= 3; i++) {
      later(1_000)
      await s.send(url, { title: `Alarm ${i}`, more: { service: 'shop' } })
    }
    expect((await overview(ws, id)).waiting).toMatchObject({ count: 3, reason: 'waking', nextTryAt: null })
    expect(await s.jobs()).toBe(1)
    const runs = s.spaces.runs.get(ws)!
    expect(runs.map((r) => r.number)).toEqual([1, 2, 3])
    expect(runs[0]).toMatchObject({ taskId: id, kind: 'address', title: 'Alarm 1', fields: [{ name: 'title', value: 'Alarm 1' }, { name: 'more.service', value: 'shop' }], missing: ['who'] })
    const { waiting, messages } = await overview(ws, id)
    expect(waiting).toBeNull()
    expect(messages.map((m) => [m.number, m.state, m.run])).toEqual([3, 2, 1].map((n) => [n, 'working', { projectSlug: 'shop', threadId: `th-${runs[n - 1]!.id}`, sessionId: null }]))
    expect(await s.queue(ws)).toBeNull()
    const audited = (await auditRows(s.w.t.admin, s.A, 'workspace.task_started')).filter((r) => r.target_id === ws)
    expect(audited.map((r) => [r.actor_type, r.actor_id, r.details])).toEqual(runs.map((r) => ['system', 'platform:task-starts', { task_id: id, message_id: r.id, number: r.number, for_user_id: s.P.owner.userId, thread_id: `th-${r.id}` }]))
    expect(s.spaces.runner.calls.filter((c) => c.target.workspaceId === ws).every((c) => c.service === 'task-starts' && c.wake)).toBe(true)
  })
  test('only the fields that were picked, and the ones that the instructions ask for', async () => {
    const { ws, id, url } = await fresh(['t1'], { uses: ['title'] })
    await s.call(s.P.owner, 'PATCH', s.path(ws, id, '/address'), { version: 1, fields: ['level'] })
    await s.send(url, { title: 'A', level: 'high', noise: 'much' })
    await s.jobs()
    expect(s.spaces.runs.get(ws)![0]!.fields.map((f) => f.name)).toEqual(['title', 'level'])
  })
  test('more than one call holds: 45 messages of three tasks, each task in its order', async () => {
    const { ws, urls } = await fresh(['a', 'b', 'c'])
    for (let i = 0; i < 45; i++) await s.send(urls['abc'[i % 3]!]!, { i })
    await s.jobs()
    for (const id of ['a', 'b', 'c']) expect(s.spaces.numbers(ws, id)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1))
    expect(s.spaces.runner.calls.filter((c) => c.target.workspaceId === ws && c.channel === 'automations:startTasks').map((c) => (c.args[1] as unknown[]).length)).toEqual([20, 20, 5])
  })
  test('what the workspace says of one that it did not start', async () => {
    const { ws, id, url } = await fresh()
    for (let i = 1; i <= 4; i++) await s.send(url, { i })
    await withSpaces(
      {
        answer: (start) =>
          start.number === 1 ? { id: start.id, state: 'skipped', reason: 'One run a day is the limit of this workstream.' }
          : start.number === 2 ? { id: start.id, state: 'refused', code: 'task_off', message: 'The task is off.' }
          : start.number === 3 ? { id: start.id, state: 'refused', code: 'failed', message: 'x'.repeat(500) }
          : null,
      },
      () => s.jobs(),
    )
    expect((await s.messages(ws, id)).map((m) => [m.state, m.reason, m.detail?.slice(0, 40) ?? null])).toEqual([
      ['skipped', 'other', 'One run a day is the limit of this works'],
      ['skipped', 'task_off', null],
      ['refused', 'other', 'x'.repeat(40)],
      ['working', null, null],
    ])
  })
})

describe('a workspace that cannot take them', () => {
  test('why, in the words of the page', () => {
    const ws = (reason: ConstructorParameters<typeof WorkspaceUnavailableError>[0]) => new WorkspaceUnavailableError(reason, 'made up')
    const call = (reason: string) => new RunnerCallError('workspace_unavailable', 'made up', reason)
    expect(['quota', 'capacity', 'owner_left', 'feature_disabled', 'suspended', 'no_provider', 'deleted', 'not_found', 'failed'].map((r) => [r, whyNot(ws(r as never)), whyNot(call(r))])).toEqual([
      ['quota', 'quota', 'quota'], ['capacity', 'line', 'line'], ['owner_left', 'owner_left', 'owner_left'], ['feature_disabled', 'off', 'off'], ['suspended', 'off', 'off'], ['no_provider', 'off', 'off'],
      ['deleted', 'gone', 'gone'], ['not_found', 'gone', 'gone'], ['failed', 'unreachable', 'unreachable'],
    ])
    expect(whyNot(new RunnerCallError('refused', 'made up', 'CHANNEL_NOT_FOUND'))).toBe('old_version')
    expect(whyNot(new RunnerCallError('refused', 'made up', BUDGET_ENDED))).toBe('budget')
    expect(whyNot(new RunnerCallError('refused', 'made up', 'AUTH_FAILED'))).toBe('unreachable')
    expect(whyNot(new ApiError('capacity_full'))).toBe('line')
    expect([0, 1, 2, 3, 4, 5, 6, 50].map((n) => waitMs(n) / 1000)).toEqual([30, 60, 120, 240, 480, 900, 900, 900])
  })
  test('they wait with the reason, later and later, and go when it is back', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, { n: 1 })
    await withSpaces({ before: () => refuse('disconnected') }, async () => {
      await s.jobs()
      const { waiting } = await overview(ws, id)
      expect(waiting).toMatchObject({ count: 1, reason: 'unreachable' })
      expect(new Date(waiting!.nextTryAt!).getTime() - s.w.clock.now).toBe(30_000)
      // a new message does not have it tried earlier
      await s.send(url, { n: 2 })
      expect(await s.jobs()).toBe(0)
      later(30_000)
      expect(await s.jobs()).toBe(1)
      expect((await s.queue(ws))!.tries).toBe(2)
    })
    later(MINUTE)
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1, 2])
    expect(await s.queue(ws)).toBeNull()
  })
  test('a runner that comes up by itself takes them at once', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, {})
    await withSpaces({ before: () => refuse('workspace_unavailable', 'quota') }, () => s.jobs())
    expect((await overview(ws, id)).waiting!.reason).toBe('quota')
    expect(await s.jobs()).toBe(0)
    await s.tell(ws, [task(id)])
    expect(await s.jobs()).toBe(1)
    expect(s.spaces.numbers(ws)).toEqual([1])
  })
  test('a runner that comes up while a call to it fails is asked again a second later, and once only', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, {})
    const early = async (isUp: boolean) => {
      later(5)
      if (isUp) await s.tell(ws, [task(id)])
      later(5)
      refuse('disconnected', 'starting')
    }
    await withSpaces({ before: () => early(true) }, () => s.jobs())
    const next = async () => (await s.queue(ws))!.next_at!.getTime() - s.w.clock.now
    expect(await s.queue(ws)).toMatchObject({ reason: 'unreachable', tries: 1, held_by: null })
    expect(await next()).toBe(1_000)
    expect(await s.jobs()).toBe(0)
    later(1_000)
    // it said nothing new: the usual wait
    await withSpaces({ before: () => early(false) }, () => s.jobs())
    expect(await next()).toBe(waitMs(1))
    later(waitMs(1))
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1])
  })
  test('the switches: off for the organisation or for agent work, they wait and go on afterwards', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, {})
    await s.flag(false)
    await s.jobs()
    expect((await s.queue(ws))!.reason).toBe('off')
    await s.flag(true)
    later(30_000)
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1])
    expect((await overview(ws, id)).waiting).toBeNull()
  })
  test('after a day they are over, and the page says so', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, { title: 'old' })
    await withSpaces({ before: () => refuse('timeout') }, async () => {
      await s.jobs()
      later(23 * HOUR)
      await s.signInAgain()
      await s.send(url, { title: 'new' })
      later(HOUR + MINUTE)
      await s.jobs()
    })
    expect((await s.messages(ws, id)).map((m) => [m.number, m.state, m.reason])).toEqual([[1, 'expired', 'waited_too_long'], [2, 'waiting', null]])
    later(15 * MINUTE)
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([2])
  })
  test('the workspace was deleted: none of them starts', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, {})
    await s.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${ws}`
    await s.jobs()
    expect((await s.messages(ws, id)).map((m) => [m.state, m.reason])).toEqual([['refused', 'task_gone']])
    expect(s.spaces.runs.has(ws)).toBe(false)
    expect(await s.queue(ws)).toBeNull()
  })
  test('a task that went away or off while they waited; the others go', async () => {
    const { ws, urls } = await fresh(['a', 'b', 'c'])
    for (const id of ['a', 'b', 'c']) await s.send(urls[id]!, {})
    await s.tell(ws, [task('b', { enabled: false }), task('c')])
    await s.jobs()
    expect([(await s.messages(ws, 'a'))[0], (await s.messages(ws, 'b'))[0], (await s.messages(ws, 'c'))[0]].map((m) => [m!.state, m!.reason])).toEqual([['refused', 'task_gone'], ['skipped', 'task_off'], ['working', null]])
  })
})

describe('the rights of a run', () => {
  test('whoever made the address may not any more: its messages wait, the others go, and a new address takes them over', async () => {
    const { ws, urls } = await fresh(['mine', 'theirs'])
    // the workspace gets a second owner of an address, as after it was handed over
    await s.w.t.admin`update cowork_task_starts set made_by = ${s.P.editor.userId} where workspace_id = ${ws} and task_id = 'theirs'`
    await s.w.t.admin`update workspace_access set role = 'viewer' where workspace_id = ${ws} and user_id = ${s.P.editor.userId}`
    await s.send(urls.theirs!, { n: 1 })
    await s.send(urls.mine!, { n: 1 })
    await s.jobs()
    expect([s.spaces.numbers(ws, 'mine'), s.spaces.numbers(ws, 'theirs')]).toEqual([[1], []])
    expect((await overview(ws, 'theirs')).waiting).toMatchObject({ count: 1, reason: 'rights' })
    expect((await overview(ws, 'mine')).waiting).toBeNull()
    await s.address(ws, 'theirs')
    await s.jobs()
    expect(s.spaces.numbers(ws, 'theirs')).toEqual([1])
    expect((await s.messages(ws, 'theirs'))[0]!.in_name_of).toBe(s.P.owner.userId)
  })
  test('the company goes by what each person may read at the Git host: a message in the next second waits, before the look of each minute closed their place', async () => {
    const { ws, url } = await fresh()
    const [installation, repository, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(s.w.clock.now)]
    const db = s.w.t.admin
    await db`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${installation}, ${s.A}, 'github', ${installation}, 'shop-vault', 'organization', 'selected', ${now}, ${now})`
    await db`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repository}, ${s.A}, ${installation}, 'github', ${repository}, 'shop-vault/prices', 'main', true, 'https://github.com/shop-vault/prices', 'https://github.com/shop-vault/prices.git', ${now})`
    await db`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${ws}, ${s.A}, ${repository}, 0)`
    // in the database alone: the page that sets the rule asks the hosts for everybody, and may be slower than a message
    const goesBy = (by: string) => db`insert into org_git_settings (org_id, repositories_by, updated_by, updated_at) values (${s.A}, ${by}, ${s.P.owner.userId}, now()) on conflict (org_id) do update set repositories_by = excluded.repositories_by`
    await s.flag(true, 'cloud.repository_rights')
    try {
      await s.send(url, { n: 1 })
      await s.jobs()
      expect(s.spaces.numbers(ws)).toEqual([1])
      await goesBy('person')
      await s.send(url, { n: 2 })
      await s.jobs()
      expect(s.spaces.numbers(ws)).toEqual([1])
      expect([(await s.messages(ws, 't1')).map((m) => m.state), (await s.queue(ws))?.reason]).toEqual([['working', 'waiting'], 'rights'])
      await goesBy('list')
      await s.app.deps.rights.settle(s.A)
      later(15 * MINUTE)
      await s.jobs()
      expect(s.spaces.numbers(ws)).toEqual([1, 2])
    } finally {
      await goesBy('list')
      await s.flag(false, 'cloud.repository_rights')
    }
  })
  test('a budget in money that is used up: its messages wait and wake nobody, the others go, and they go when it is raised', async () => {
    const { ws, urls } = await fresh(['mine', 'theirs'])
    await s.w.t.admin`update cowork_task_starts set made_by = ${s.P.editor.userId} where workspace_id = ${ws} and task_id = 'theirs'`
    const budget = Bun.randomUUIDv7()
    await s.flag(true, 'cloud.person_budgets')
    await s.w.t.admin`insert into spend_budgets (org_id, id, scope, user_id, work, period, amount_microusd, created_at) values (${s.A}, ${budget}, 'person', ${s.P.editor.userId}, 'automation', 'day', 0, ${new Date(s.w.clock.now)})`
    await s.send(urls.theirs!, { n: 1 })
    await s.send(urls.mine!, { n: 1 })
    await s.jobs()
    expect([s.spaces.numbers(ws, 'mine'), s.spaces.numbers(ws, 'theirs')]).toEqual([[1], []])
    expect((await overview(ws, 'theirs')).waiting).toMatchObject({ count: 1, reason: 'budget' })
    await s.w.t.admin`update spend_budgets set amount_microusd = 5000000 where id = ${budget}`
    later(30_000)
    await s.jobs()
    expect(s.spaces.numbers(ws, 'theirs')).toEqual([1])
    expect((await s.messages(ws, 'theirs'))[0]!.in_name_of).toBe(s.P.editor.userId)
    await s.w.t.admin`delete from spend_budgets where id = ${budget}`
    await s.flag(false, 'cloud.person_budgets')
  })
  test('"Start again" keeps the person who pressed it: nobody takes it over, and it holds up nothing that comes in', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, { n: 1 })
    await s.jobs()
    const [first] = await s.messages(ws, id)
    const again = async () => expect((await s.call(s.P.editor, 'POST', s.path(ws, id, `/messages/${first!.id}/again`), {})).status).toBe(202)
    // their budget is used up: it waits, and the message after it does not
    const budget = Bun.randomUUIDv7()
    await s.flag(true, 'cloud.person_budgets')
    await s.w.t.admin`insert into spend_budgets (org_id, id, scope, user_id, work, period, amount_microusd, created_at) values (${s.A}, ${budget}, 'person', ${s.P.editor.userId}, 'automation', 'day', 0, ${new Date(s.w.clock.now)})`
    await again()
    await s.send(url, { n: 3 })
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1, 3])
    expect((await s.queue(ws))!.reason).toBe('budget')
    await s.w.t.admin`delete from spend_budgets where id = ${budget}`
    await s.flag(false, 'cloud.person_budgets')
    // both persons at once: each run in its own name
    await s.send(url, { n: 4 })
    later(30_000)
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1, 3, 2, 4])
    expect((await s.messages(ws, id)).map((m) => m.in_name_of)).toEqual([s.P.owner.userId, s.P.editor.userId, s.P.owner.userId, s.P.owner.userId])
    // they may not any more: it is refused, and the next one starts
    await again()
    await s.w.t.admin`delete from workspace_access where workspace_id = ${ws} and user_id = ${s.P.editor.userId}`
    await s.send(url, { n: 6 })
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1, 3, 2, 4, 6])
    expect((await s.messages(ws, id)).filter((m) => m.state === 'refused').map((m) => [m.number, m.reason, m.in_name_of])).toEqual([[5, 'rights', s.P.editor.userId]])
    expect(await s.queue(ws)).toBeNull()
  })
  test('a message that has to wait keeps the ones after it back, so that the order stays', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, { n: 1 })
    await s.send(url, { n: 2 })
    // the first one is of somebody whose budget is used up, the second one of the owner: as after a new address was made in between
    const budget = Bun.randomUUIDv7()
    await s.flag(true, 'cloud.person_budgets')
    await s.w.t.admin`insert into spend_budgets (org_id, id, scope, user_id, work, period, amount_microusd, created_at) values (${s.A}, ${budget}, 'person', ${s.P.editor.userId}, 'automation', 'day', 0, ${new Date(s.w.clock.now)})`
    await s.w.t.admin`update cowork_task_messages set in_name_of = ${s.P.editor.userId} where workspace_id = ${ws} and number = 1`
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([])
    await s.w.t.admin`delete from spend_budgets where id = ${budget}`
    await s.flag(false, 'cloud.person_budgets')
    later(30_000)
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1, 2])
    expect((await s.messages(ws, id)).map((m) => m.in_name_of)).toEqual([s.P.editor.userId, s.P.owner.userId])
  })
})

describe('nothing is lost and nothing comes twice', () => {
  test('the answer of the workspace is lost: it is asked again and has them already', async () => {
    const { ws, id, url } = await fresh()
    for (let i = 0; i < 3; i++) await s.send(url, { i })
    await withSpaces({ after: () => refuse('disconnected') }, () => s.jobs())
    expect(s.spaces.numbers(ws)).toEqual([1, 2, 3])
    expect((await s.messages(ws, id)).map((m) => m.state)).toEqual(['waiting', 'waiting', 'waiting'])
    later(30_000)
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1, 2, 3])
    expect((await s.messages(ws, id)).map((m) => m.state)).toEqual(['working', 'working', 'working'])
  })
  test('the runner told how the run stands before the answer came', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, {})
    await withSpaces(
      {
        after: async (workspaceId, starts) => {
          expect((await s.event(workspaceId, { startId: starts[0]!.id, taskId: id, threadId: 'th-early', projectId: 'p1', state: 'finished', spentUsd: 0.25 })).status).toBe(200)
        },
      },
      () => s.jobs(),
    )
    expect((await s.messages(ws, id)).map((m) => [m.state, m.thread_id, m.spent_usd])).toEqual([['finished', 'th-early', 0.25]])
    expect((await auditRows(s.w.t.admin, s.A, 'workspace.task_started')).filter((r) => r.target_id === ws).map((r) => r.details)).toEqual([{ task_id: id, message_id: s.spaces.runs.get(ws)![0]!.id, number: 1, for_user_id: s.P.owner.userId, thread_id: 'th-early' }])
  })
  test('the answer is lost and the runs are over before the next try: of the older ones nothing is kept but the ten latest', async () => {
    const { ws, id, url } = await fresh()
    for (let i = 0; i < 13; i++) await s.send(url, { i })
    await withSpaces(
      {
        after: async (workspaceId, starts) => {
          expect((await s.events(workspaceId, starts.map((start) => ({ startId: start.id, taskId: id, threadId: `th-${start.id}`, projectId: 'p1', state: 'finished' })))).status).toBe(200)
          refuse('disconnected')
        },
      },
      () => s.jobs(),
    )
    expect((await s.messages(ws, id)).map((m) => [m.state, m.content !== null])).toEqual(Array.from({ length: 13 }, (_, i) => ['finished', i >= 3]))
  })
  test('two servers at the same moment: one of them does the work', async () => {
    const { ws, id, url } = await fresh()
    for (let i = 0; i < 30; i++) await s.send(url, { i })
    const queue = createJobQueue(s.w.t.db)
    const handler = s.registry.get(START_JOB)!.handler
    const ctx = () => ({ jobId: 'j', kind: START_JOB, orgId: s.A, attempt: 1, maxAttempts: 5, log: s.app.deps.logger, signal: new AbortController().signal, db: s.w.t.db, queue, now: () => new Date(s.w.clock.now) })
    let most = 0
    let now = 0
    await withSpaces(
      {
        before: async () => {
          most = Math.max(most, ++now)
          await Bun.sleep(20)
          now--
        },
      },
      () => Promise.all(Array.from({ length: 6 }, () => handler({ workspaceId: ws }, ctx()))),
    )
    expect(most).toBe(1)
    expect(s.spaces.numbers(ws)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1))
    expect((await s.messages(ws, id)).every((m) => m.state === 'working')).toBe(true)
  })
  test('a message that comes while the last one is handed over is not forgotten', async () => {
    const { ws, url } = await fresh()
    await s.send(url, { n: 1 })
    let more = 4
    await withSpaces({ after: async () => void (more-- > 0 && (await s.send(url, { more }))) }, () => s.jobs())
    expect(s.spaces.numbers(ws)).toEqual([1, 2, 3, 4, 5])
    expect(await s.queue(ws)).toBeNull()
  })
  test('a message that is being written when the last one is done with is not forgotten either', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, { n: 1 })
    let written: Promise<unknown> = Promise.resolve()
    await withSpaces(
      {
        // written, and seen by nobody before a moment after the job looked for the next one
        after: async () => {
          const isIn = Promise.withResolvers<void>()
          written = s.w.t.db.withOrg(s.A, async (tx) => {
            await readTask(tx, { workspaceId: ws, taskId: id }, { lock: true })
            const { isNew } = await addMessages(tx, { workspaceId: ws, taskId: id }, [{ kind: 'address', title: 'Late', content: { kind: 'empty', value: null }, bytes: 0, keyHash: null, inNameOf: s.P.owner.userId }], new Date(s.w.clock.now))
            expect(isNew).toBe(false)
            isIn.resolve()
            await Bun.sleep(400)
          })
          await isIn.promise
        },
      },
      async () => {
        const once = s.spaces.after
        s.spaces.after = async (workspaceId, starts) => {
          s.spaces.after = () => {}
          await once(workspaceId, starts)
        }
        await s.jobs()
      },
    )
    await written
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1, 2])
    expect(await s.queue(ws)).toBeNull()
  })
  test('30 ends at random places, with messages coming in: every one once and in its order', async () => {
    const { ws, id, urls } = await fresh(['a', 'b'])
    expect(id).toBe('a')
    const sent = { a: 0, b: 0 }
    let ends = 0
    /** A server or a workspace dies here: before the work, after it, or as the database answers. */
    const maybe = (place: string) => {
      if (ends < 30 && Math.random() < 0.6) {
        ends++
        throw Math.random() < 0.5 ? new RunnerCallError('disconnected', `made up at ${place}`) : new Error(`made up end at ${place}`)
      }
    }
    await withSpaces({ before: () => maybe('before'), after: () => maybe('after') }, async () => {
      for (let round = 0; round < 200 && (ends < 30 || round < 40); round++) {
        for (const t of ['a', 'b'] as const) if (Math.random() < 0.5) {
          const key = `${t}${sent[t] + 1}`
          const answers = await Promise.all([1, 2].map(() => s.send(urls[t]!, { key }, { 'idempotency-key': key })))
          expect(answers.map((r) => r.status)).toEqual([202, 202])
          expect(new Set(answers.map((r) => r.body.number))).toEqual(new Set([++sent[t]]))
        }
        await s.jobs().catch(() => undefined)
        later(16 * MINUTE)
        await sweepTaskStarts(s.env)
      }
    })
    later(16 * MINUTE)
    await s.jobs()
    expect(ends).toBe(30)
    expect(sent.a + sent.b).toBeGreaterThan(10)
    for (const t of ['a', 'b'] as const) expect(s.spaces.numbers(ws, t)).toEqual(Array.from({ length: sent[t] }, (_, i) => i + 1))
    expect((await s.w.t.admin`select 1 from cowork_task_messages where workspace_id = ${ws} and state = 'waiting'`).length).toBe(0)
  })
  test('messages, their repeats, the answers of the workspace and what it tells of its runs, all at the same moment: none is refused, none waits for ever', async () => {
    const { ws, urls } = await fresh(['a', 'b'], { runs: 'continue' })
    const thread = (taskId: string) => `one-${taskId}-${ws}`
    const wrong: unknown[] = []
    let toTell: TaskStart[] = []
    /** What a runner tells while its answers are still on the way, the newest first. */
    const tell = async () => {
      const starts = toTell.reverse()
      toTell = []
      for (const state of starts.length > 0 ? ['working', 'finished'] : []) {
        const answer = await s.events(ws, starts.map((start) => ({ startId: start.id, taskId: start.taskId, threadId: thread(start.taskId), projectId: 'p1', state })))
        if (answer.status !== 200 || (answer.body.rejected as unknown[]).length > 0) wrong.push(answer.text)
      }
    }
    await withSpaces(
      {
        answer: (start) => ({ id: start.id, state: 'started', projectId: 'p1', threadId: thread(start.taskId) }),
        after: async (_, starts) => {
          toTell.push(...starts)
          await Bun.sleep(5)
        },
      },
      async () => {
        let works = true
        const work = Promise.all([
          (async () => {
            while (works) if ((await s.jobs()) === 0) await Bun.sleep(1)
          })(),
          (async () => {
            for (; works; await Bun.sleep(40)) await tell()
          })(),
        ])
        for (let i = 1; i <= 60; i++) {
          // each with some that came before, in another order
          const round = (['a', 'b'] as const).flatMap((t) => [i, i - 7, i - 2, i - 11].filter((n) => n > 0).map((n) => s.send(urls[t]!, { n }, { 'idempotency-key': `${n}` })))
          wrong.push(...(await Promise.all(round)).filter((r) => r.status !== 202).map((r) => r.text))
        }
        works = false
        await work
        await s.jobs()
        await tell()
      },
    )
    expect(wrong).toEqual([])
    for (const t of ['a', 'b']) {
      expect(s.spaces.numbers(ws, t)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1))
      const messages = await s.messages(ws, t)
      expect([...new Set(messages.map((m) => m.state))]).toEqual(['finished'])
      expect(messages.filter((m) => m.content !== null).length).toBeLessThanOrEqual(12)
    }
  })
  test('a server that died holds its workspace a minute at most, and the sweep finds what nobody looks after', async () => {
    const { ws, url } = await fresh()
    await s.send(url, {})
    await s.w.t.admin`update cowork_task_queues set held_by = gen_random_uuid(), held_until = ${new Date(s.w.clock.now + HOLD_MS)} where workspace_id = ${ws}`
    expect(await s.jobs()).toBe(1)
    expect(s.spaces.runs.has(ws)).toBe(false)
    later(HOLD_MS + 1_000)
    expect(await s.jobs()).toBe(1)
    expect(s.spaces.numbers(ws)).toEqual([1])

    const other = await fresh()
    await s.send(other.url, {})
    await s.w.t.admin`delete from jobs where kind = ${START_JOB} and status = 'queued'`
    expect(await sweepTaskStarts(s.env)).toBe(0)
    later(2 * MINUTE)
    expect(await sweepTaskStarts(s.env)).toBe(1)
    expect(await sweepTaskStarts(s.env)).toBe(0)
    await s.jobs()
    expect(s.spaces.numbers(other.ws)).toEqual([1])
    expect([SWEEP_JOB, CLEANUP_JOB].map((kind) => s.registry.get(kind)?.schedule?.everySeconds)).toEqual([60, 86_400])
  })
})

describe('how the runs stand', () => {
  test('as the workspace says it, of its own messages only', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, {})
    await s.jobs()
    const [m] = await s.messages(ws, id)
    const say = (data: Record<string, unknown>, workspace = ws) => s.event(workspace, { startId: m!.id, taskId: id, threadId: m!.thread_id, projectId: 'p1', ...data })
    await say({ state: 'needs_you', spentUsd: 0.1 })
    expect((await overview(ws, id)).messages[0]).toMatchObject({ state: 'needs_you', spentUsd: 0.1 })
    const elsewhere = await s.workspace()
    await say({ state: 'failed' }, elsewhere)
    expect((await overview(ws, id)).messages[0]!.state).toBe('needs_you')
    await say({ state: 'finished', nothingNew: true, spentUsd: 0.4 })
    expect((await overview(ws, id)).messages[0]).toMatchObject({ state: 'finished', nothingNew: true, spentUsd: 0.4 })
    // a person woke its thread again
    await say({ state: 'working', spentUsd: 0.4 })
    expect((await overview(ws, id)).messages[0]).toMatchObject({ state: 'working', nothingNew: false })
  })
  test('one thread for all: the messages before it end with it, and each has what was spent for it', async () => {
    const { ws, id, url } = await fresh(['t1'], { runs: 'continue' })
    await withSpaces({ answer: (start) => ({ id: start.id, state: 'started', projectId: 'p1', threadId: `one-${ws}` }) }, async () => {
      await s.send(url, { n: 1 })
      await s.jobs()
      const [first] = await s.messages(ws, id)
      await s.event(ws, { startId: first!.id, taskId: id, threadId: `one-${ws}`, state: 'finished', spentUsd: 0.2 })
      await s.send(url, { n: 2 })
      await s.send(url, { n: 3 })
      await s.jobs()
    })
    const third = (await s.messages(ws, id))[2]!
    await s.event(ws, { startId: third.id, taskId: id, threadId: `one-${ws}`, state: 'working', spentUsd: 0.3 })
    expect((await s.messages(ws, id)).map((m) => m.state)).toEqual(['finished', 'working', 'working'])
    await s.event(ws, { startId: third.id, taskId: id, threadId: `one-${ws}`, state: 'finished', spentUsd: 0.5 })
    expect((await s.messages(ws, id)).map((m) => [m.state, m.spent_usd])).toEqual([['finished', 0.2], ['finished', null], ['finished', 0.3]])
  })
  test('a run that nothing was heard of is asked for, until it says something', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, {})
    await s.jobs()
    const [m] = await s.messages(ws, id)
    const open = async () => RunnerTasksResponse.parse((await s.tell(ws, [task(id)])).body).open
    expect(await open()).toEqual([])
    later(3 * MINUTE)
    expect(await open()).toEqual([{ startId: m!.id, taskId: id, projectId: 'p1', threadId: `th-${m!.id}` }])
    await s.event(ws, { startId: m!.id, taskId: id, state: 'stopped' })
    later(3 * MINUTE)
    expect(await open()).toEqual([])
  })
})

describe('what a runner tells', () => {
  test('is refused when it is wrong, and takes two thousand tasks', async () => {
    const ws = await s.workspace()
    expect((await s.tell(ws, [{ ...task('a'), name: '' }])).status).toBe(400)
    expect((await s.tell(ws, [task('a'), task('a', { name: 'twice' })])).status).toBe(200)
    expect((await s.w.t.admin`select name from cowork_tasks where workspace_id = ${ws}`).map((r: { name: string }) => r.name)).toEqual(['Task a'])
    const many = Array.from({ length: 2_000 }, (_, i) => task(`t${i}`))
    expect((await s.tell(ws, many)).status).toBe(200)
    const [count] = (await s.w.t.admin`select count(*)::int as n from cowork_tasks where workspace_id = ${ws} and gone_at is null`) as Array<{ n: number }>
    expect(count!.n).toBe(2_000)
    expect((await s.tell(ws, [...many, task('one more')])).status).toBe(400)
    const none = await s.app.request('/internal/v1/runner/tasks', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"tasks":[]}' })
    expect(none.status).toBe(401)
  })
})

describe('after a while', () => {
  test('messages go after thirty days, a task that is gone after one, with its address', async () => {
    const { ws, urls } = await fresh(['old', 'gone'])
    await s.send(urls.old!, {})
    await s.send(urls.gone!, {})
    await s.jobs()
    await s.tell(ws, [task('old')])
    await cleanUpTaskMessages(s.w.t.db, s.w.clock.now)
    expect((await s.messages(ws, 'gone')).length).toBe(1)
    await cleanUpTaskMessages(s.w.t.db, s.w.clock.now + 25 * HOUR)
    expect([(await s.messages(ws, 'gone')).length, (await s.messages(ws, 'old')).length]).toEqual([0, 1])
    expect((await s.w.t.admin`select 1 from cowork_task_starts where workspace_id = ${ws}`).length).toBe(1)
    await cleanUpTaskMessages(s.w.t.db, s.w.clock.now + 31 * 24 * HOUR)
    expect((await s.messages(ws, 'old')).length).toBe(0)
  })
  test('nothing stays of a workspace that is deleted for good', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, {})
    await s.w.t.admin`delete from runner_instances where workspace_id = ${ws}`
    await s.w.t.admin`delete from workspace_access where workspace_id = ${ws}`
    await s.w.t.admin`delete from workspaces where id = ${ws}`
    expect((await s.messages(ws, id)).length).toBe(0)
    for (const table of ['cowork_tasks', 'cowork_task_starts', 'cowork_task_queues']) expect((await s.w.t.admin.unsafe(`select 1 from ${table} where workspace_id = '${ws}'`)).length).toBe(0)
  })
})
