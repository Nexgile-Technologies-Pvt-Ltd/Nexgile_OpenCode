/** Searches that begin by themselves (SCN-2): each night what changed, each month all of it, and before a version. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { PARTS_KEPT_DAYS, RETENTION_JOB, SEARCHES_KEPT_DAYS } from '../retention.ts'
import { beginDueSearches, followPush } from '../schedule.ts'
import { page, SearchWorld } from './search-world.ts'

setDefaultTimeout(60_000)
const DAY = 86_400_000
const s = new SearchWorld()
beforeAll(async () => void (await s.start('schedule')))
afterAll(() => s.close())
beforeEach(async () => {
  await s.anew({ 'src/a/routes.ts': page('a', 'WEAK sql_injection A hole'), 'src/b/routes.ts': page('b', 'LOOKS sql_injection None') })
  await s.w.t.admin`delete from code_search_settings`
})

const SETTINGS = { atNight: true, eachMonth: true, beforeVersion: false, versionBranches: 'release/*, v?', timeZone: 'UTC', limitUsd: 20, nightLimitUsd: 5, notes: '', version: 0 }
const plan = async (more: object = {}) => {
  const { status, text } = await s.call('PUT', `/repositories/${s.repositoryId}/weaknesses`, { ...SETTINGS, ...more })
  if (status !== 200) throw new Error(text)
}
const settings = async () => (await s.w.t.admin`select next_at as "nextAt", version_due_at as "versionDueAt", version_due_branch as branch from code_search_settings where repository_id = ${s.repositoryId}`)[0]
const searches = async () => [...(await s.w.t.admin`select trigger, scope, status, reason, branch, limit_usd::float8 as "limitUsd", requested_by as "requestedBy" from code_searches where repository_id = ${s.repositoryId} order by created_at`)]
/** The next night comes, and what it begins comes to its end. */
async function night(): Promise<void> {
  const { nextAt } = await settings()
  s.skew += Math.max(0, nextAt.getTime() - s.now()) + 1_000
  await s.due()
  await s.settle()
}

describe('at night', () => {
  test('the first one reads all of it, the others what changed, and none begins when nothing changed', async () => {
    await plan()
    expect(await beginDueSearches(s.env)).toBe(0)
    await night()
    expect(await searches()).toEqual([{ trigger: 'month', scope: 'all', status: 'completed', reason: null, branch: 'main', limitUsd: 20, requestedBy: null }])
    expect((await settings()).nextAt.getTime()).toBeGreaterThan(s.now())
    await night()
    expect(await searches()).toHaveLength(1)
    s.git.push('main', { 'src/c/routes.ts': page('c', 'WEAK path_traversal Another hole') })
    await night()
    expect((await searches()).slice(1)).toEqual([{ trigger: 'night', scope: 'changed', status: 'completed', reason: null, branch: 'main', limitUsd: 5, requestedBy: null }])
    expect(await s.titles()).toEqual(['A hole', 'Another hole'])
  })
  test('after a month all of it is read once more', async () => {
    await plan()
    await night()
    s.git.push('main', { 'src/c/routes.ts': page('c') })
    s.skew += 31 * DAY
    await s.due()
    await s.settle()
    expect((await searches()).map((row) => [row.trigger, row.scope])).toEqual([['month', 'all'], ['month', 'all']])
  })
  test('only each month: the other nights read nothing', async () => {
    await plan({ atNight: false })
    await night()
    s.git.push('main', { 'src/c/routes.ts': page('c') })
    await night()
    expect(await searches()).toHaveLength(1)
  })
  test('two copies that look at the same moment begin one', async () => {
    await plan()
    const { nextAt } = await settings()
    s.skew += nextAt.getTime() - s.now() + 1_000
    await Promise.all([beginDueSearches(s.env), beginDueSearches(s.env), beginDueSearches(s.env)])
    expect(await searches()).toHaveLength(1)
    await s.settle()
  })
  test('switched off while the Git host is asked: nothing begins', async () => {
    await plan()
    const { nextAt } = await settings()
    s.skew += nextAt.getTime() - s.now() + 1_000
    const head = s.git.getBranchHead
    s.git.getBranchHead = async (...asked) => {
      s.git.getBranchHead = head
      const { body } = await s.call('GET', `/repositories/${s.repositoryId}`)
      await plan({ atNight: false, eachMonth: false, version: body.searches[0].settings.version })
      return head.apply(s.git, asked)
    }
    await s.due()
    await s.settle()
    expect(s.git.getBranchHead).toBe(head)
    expect(await searches()).toEqual([])
  })
  test('a Git host that is away is asked again the same night; after it, the next night is waited for', async () => {
    await plan()
    await s.begin()
    await s.settle()
    const { nextAt } = await settings()
    s.skew += nextAt.getTime() - s.now() + 1_000
    const isHostOn = s.env.source.isHostOn
    s.env.source.isHostOn = () => false
    try {
      await s.due()
      const again = (await settings()).nextAt.getTime() - s.now()
      expect(again).toBeGreaterThan(13 * 60_000)
      expect(again).toBeLessThan(16 * 60_000)
    } finally {
      s.env.source.isHostOn = isHostOn
    }
    s.git.push('main', { 'src/c/routes.ts': page('c') })
    s.skew += 16 * 60_000
    await s.due()
    await s.settle()
    expect((await searches()).map((row) => row.trigger)).toEqual(['person', 'night'])
  })
  test('one that a limit of the organisation ended goes on in the next night, and does not begin anew', async () => {
    await plan()
    s.script = () => ({ ok: false, error: 'turn_failed', reply: undefined })
    s.env.limits = { ...s.env.limits, againMs: 1 }
    await night()
    expect((await searches())[0]).toMatchObject({ status: 'stopped', reason: 'model_unavailable' })
    s.script = () => undefined
    await night()
    expect(await searches()).toMatchObject([{ status: 'completed', scope: 'all' }])
  })
  test('one that a person stopped does not go on by itself', async () => {
    await plan()
    const id = await s.begin()
    await s.call('POST', `/${id}/stop`)
    await night()
    expect((await searches()).map((row) => [row.trigger, row.status])).toEqual([['person', 'stopped'], ['month', 'completed']])
  })
  test('while the switch is off nothing begins, and the nights go on', async () => {
    await plan()
    const enabled = s.env.enabled
    s.env.enabled = () => false
    await night()
    s.env.enabled = enabled
    expect(await searches()).toEqual([])
    await night()
    expect(await searches()).toHaveLength(1)
  })
})

describe('before a version', () => {
  const pushed = (branch: string, after: string): GitEvent => ({ provider: 'github', event: 'push', orgId: s.A, repositoryId: s.repositoryId, deliveryId: crypto.randomUUID(), payload: { ref: `refs/heads/${branch}`, before: '0'.repeat(40), after, created: true, deleted: false, commits: [], repository: { default_branch: 'main' } } }) as unknown as GitEvent
  test('a push to a branch of a version is searched some minutes later: what changed since the last search', async () => {
    await plan({ beforeVersion: true, atNight: false, eachMonth: false })
    await s.begin()
    await s.settle()
    s.git.branches.set('release/2.0', s.git.branches.get('main')!)
    const head = s.git.push('release/2.0', { 'src/c/routes.ts': page('c', 'WEAK sql_injection In the version') })
    await followPush(s.env, pushed('feature/x', head))
    expect((await settings()).versionDueAt).toBeNull()
    await followPush(s.env, pushed('release/2.0', head))
    await followPush(s.env, pushed('release/2.0', head))
    expect(await settings()).toMatchObject({ branch: 'release/2.0' })
    await s.due()
    expect(await searches()).toHaveLength(1)
    s.skew += 6 * 60_000
    await s.due()
    await s.settle()
    expect((await searches()).slice(1)).toEqual([{ trigger: 'version', scope: 'changed', status: 'completed', reason: null, branch: 'release/2.0', limitUsd: 5, requestedBy: null }])
    expect((await settings()).versionDueAt).toBeNull()
    expect(await s.titles()).toEqual(['A hole', 'In the version'])
  })
  test('while another search works, the version waits for its end', async () => {
    await plan({ beforeVersion: true, atNight: false, eachMonth: false })
    const id = await s.begin()
    const head = s.git.push('v3', { 'src/c/routes.ts': page('c') })
    await followPush(s.env, pushed('v3', head))
    s.skew += 6 * 60_000
    await s.due()
    expect(await searches()).toHaveLength(1)
    await s.settle()
    expect((await s.row(id)).status).toBe('completed')
    s.skew += 16 * 60_000
    await s.due()
    await s.settle()
    expect((await searches()).map((row) => row.trigger)).toEqual(['person', 'version'])
  })
  test('not asked for, or with the switch off: a push means nothing', async () => {
    await plan()
    await followPush(s.env, pushed('release/2.0', 'a'.repeat(40)))
    expect((await settings()).versionDueAt).toBeNull()
    await plan({ beforeVersion: true, version: 1 })
    const enabled = s.env.enabled
    s.env.enabled = () => false
    await followPush(s.env, pushed('release/2.0', 'a'.repeat(40)))
    s.env.enabled = enabled
    expect((await settings()).versionDueAt).toBeNull()
    await followPush(s.env, pushed('release/2.0', 'a'.repeat(40)))
    expect((await settings()).versionDueAt).not.toBeNull()
  })
})

test('a month after its end the parts go, after a year the search, but not the last one that came to its end', async () => {
  const first = await s.begin()
  await s.settle()
  const stopped = await s.begin()
  await s.settle()
  expect(await s.parts(first)).toEqual([])
  expect((await s.parts(stopped)).length).toBeGreaterThan(0)
  /** What is done each day, so many days after the searches. */
  const from = s.skew
  const daily = async (days: number) => {
    s.skew = from + days * DAY
    await s.queue.enqueue({ kind: RETENTION_JOB, payload: {} })
    expect(await s.run(RETENTION_JOB)).toEqual([null])
  }
  await daily(PARTS_KEPT_DAYS + 1)
  expect(await s.parts(stopped)).toEqual([])
  expect((await s.call('GET', `/${stopped}`)).body).toMatchObject({ status: 'completed', counts: { suspicions: 1 }, stages: [{}, {}, { state: 'done' }, { done: 1, total: 1 }, { done: 0 }] })
  await daily(SEARCHES_KEPT_DAYS + 1)
  expect((await s.call('GET', '')).body.items.map((row: any) => row.id)).toEqual([stopped])
})
