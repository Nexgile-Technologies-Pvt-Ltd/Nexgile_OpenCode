/**
 * LST (#2305) on PostgreSQL: the main branch of a repository got another name, and what named the earlier one goes on: the starts of Cowork's tasks, the automations of Specs,
 * the reviews and the searches. What asks the host is tested in test/main-branch.integration.ts, the security findings in security/findings/__tests__/follow.integration.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { followInAutomations } from '../../../automations/triggers/main-branch.ts'
import type { FollowsMainBranch } from '../../../modules/git/main-branch.ts'
import { followInReviews } from '../../../review/main-branch.ts'
import { followInSearches } from '../../../security/search/main-branch.ts'
import { followInTaskStarts } from '../main-branch.ts'
import { triggersWorld, type TriggersWorld } from './triggers-world.ts'

setDefaultTimeout(60_000)

let t: TriggersWorld
beforeAll(async () => {
  t = await triggersWorld('lstbranch')
}, 120_000)
afterAll(async () => {
  await t?.close()
})

type Repo = { id: string }
const follow = (part: FollowsMainBranch, repo: Repo, from = 'master', to = 'main') => t.w.t.db.withOrg(t.A, (tx) => part(tx, { repositoryId: repo.id, from, to, now: new Date(t.w.clock.now) }))
/** The default branch has the other name at the host and here. */
const renamed = (repo: Repo) => t.w.t.admin`update repositories set default_branch = 'main' where id = ${repo.id}`
const branchesOf = async (ws: string, taskId = 't1') =>
  ((await t.w.t.admin`select settings->'trigger' as trigger, version from cowork_task_starts where workspace_id = ${ws} and task_id = ${taskId} and kind = 'trigger' order by created_at, id`) as unknown as Array<{ trigger: Record<string, unknown>; version: number }>)
    .map(({ trigger, version }) => [trigger.branches ?? trigger.filters, version])

describe('the starts of tasks', () => {
  test('a push to the branch of the new name starts what named the earlier one, and somebody else\'s repository keeps its name', async () => {
    const ws = await t.tasks(['t1', 't2', 't3'])
    const [repo, other] = [await t.repository({ defaultBranch: 'master' }), await t.repository({ defaultBranch: 'master' })]
    await t.add(ws, 't1', { type: 'code_push', repositoryId: repo.id, branches: ['release/*', 'master'] })
    await t.add(ws, 't2', { type: 'code_push', repositoryId: other.id, branches: ['master'] })
    await t.add(ws, 't3', { type: 'pr_opened', repositoryId: repo.id, filters: [{ field: 'base', op: 'equals', value: 'master' }, { field: 'title', op: 'contains', value: 'master' }], requireWriteAccess: false })
    await renamed(repo)
    await t.push(repo, 'main')
    await t.settle()
    // as it was before: nothing starts any more, and nobody hears why
    expect(t.runs(ws)).toHaveLength(0)
    expect(await follow(followInTaskStarts, repo)).toBe(2)
    expect([await branchesOf(ws), await branchesOf(ws, 't2')]).toEqual([[[['release/*', 'main'], 2]], [[['master'], 1]]])
    expect(await branchesOf(ws, 't3')).toEqual([[[{ field: 'base', op: 'equals', value: 'main' }, { field: 'title', op: 'contains', value: 'master' }], 2]])
    await t.push(repo, 'main', { after: 'c'.repeat(40) })
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
    // once more changes nothing
    expect(await follow(followInTaskStarts, repo)).toBe(0)
    expect(await branchesOf(ws)).toEqual([[['release/*', 'main'], 2]])
  })

  test('a start that a later release wrote keeps what it has', async () => {
    const ws = await t.tasks()
    const repo = await t.repository({ defaultBranch: 'master' })
    await t.add(ws, 't1', { type: 'code_push', repositoryId: repo.id, branches: ['master'] })
    await t.w.t.admin`update cowork_task_starts set settings = jsonb_set(settings, '{trigger,type}', '"from_tomorrow"') where workspace_id = ${ws}`
    expect(await follow(followInTaskStarts, repo)).toBe(0)
    expect(await branchesOf(ws)).toEqual([[['master'], 1]])
  })
})

describe('the automations of Specs', () => {
  test('every one that names the branch, also one that is off; its other triggers and its rights stay', async () => {
    const p = await t.project()
    const repo = await t.repository({ projects: [p], defaultBranch: 'master' })
    const second = await t.repository({ projects: [p], defaultBranch: 'master' })
    const action = { type: 'agent_job', kind: 'refine', target: 'steering-tech' }
    const make = async (name: string, triggers: unknown[]) => {
      const made = await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/automations`, { name, triggers, action })
      return t.must(made, 201).automation as { id: string; updatedAt: string }
    }
    const one = await make('One', [{ type: 'code_push', repositoryId: repo.id, branches: ['master'] }, { type: 'code_push', repositoryId: second.id, branches: ['master'] }])
    const off = await make('Off', [{ type: 'document_created' }, { type: 'code_push', repositoryId: repo.id, branches: ['master', 'main'] }])
    const none = await make('None', [{ type: 'code_push', repositoryId: repo.id, branches: ['mast*'] }])
    await t.w.t.admin`update automations set enabled = false where id = ${off.id}`
    await renamed(repo)
    t.later(60_000)
    expect(await follow(followInAutomations, repo)).toBe(2)
    const now = async (id: string) => t.must(await t.specs(t.P.editor, 'GET', `/automations/${id}`)).automation
    const was = await now(one.id)
    expect([was.triggers.map((x: { branches: string[] }) => x.branches), was.updatedAt === one.updatedAt]).toEqual([[['main'], ['master']], false])
    expect((await now(off.id)).triggers).toMatchObject([{ type: 'document_created' }, { type: 'code_push', branches: ['main'] }])
    expect([(await now(none.id)).triggers[0].branches, (await now(none.id)).updatedAt]).toEqual([['mast*'], none.updatedAt])
    expect(await follow(followInAutomations, repo)).toBe(0)
  })
})

describe('reviews and searches', () => {
  test('a review only into the main branch goes on into it; a page that is open does not bring the earlier name back', async () => {
    const [repo, both, all] = [await t.repository({ defaultBranch: 'master' }), await t.repository({ defaultBranch: 'master' }), await t.repository({ defaultBranch: 'master' })]
    for (const [r, branches] of [[repo, '{release/*,master}'], [both, '{main,master}'], [all, '{}']] as const) {
      await t.w.t.admin`insert into review_repositories (org_id, repository_id, is_on, branches, version, changed_at) values (${t.A}, ${r.id}, true, ${branches}::text[], 3, now())`
    }
    expect([await follow(followInReviews, repo), await follow(followInReviews, both), await follow(followInReviews, all)]).toEqual([1, 1, 0])
    const rows = await t.w.t.admin<Array<{ id: string; branches: string[]; version: number }>>`select repository_id as id, branches, version from review_repositories where org_id = ${t.A}`
    expect([repo, both, all].map(({ id }) => rows.filter((r) => r.id === id).map((r) => [r.branches, r.version])[0])).toEqual([[['release/*', 'main'], 4], [['main'], 4], [[], 3]])
    expect(await follow(followInReviews, repo)).toBe(0)
  })

  test('the next search of the branch counts from the last one', async () => {
    const repo = await t.repository({ defaultBranch: 'master' })
    const at = new Date(t.w.clock.now)
    for (const [id, branch] of [[Bun.randomUUIDv7(), 'master'], [Bun.randomUUIDv7(), 'feature/x']] as const) {
      await t.w.t.admin`insert into code_searches (org_id, id, repository_id, search, scope, trigger, branch, status, limit_usd, created_at, updated_at, finished_at, commit_sha)
        values (${t.A}, ${id}, ${repo.id}, 'weaknesses', 'all', 'night', ${branch}, 'completed', 20, ${at}, ${at}, ${at}, ${'a'.repeat(40)})`
    }
    await t.w.t.admin`insert into code_search_settings (org_id, repository_id, search, before_version, version_branches, version_due_at, version_due_branch, time_zone, limit_usd, night_limit_usd, notes, version, changed_at)
      values (${t.A}, ${repo.id}, 'weaknesses', true, 'release/*, master', ${at}, 'master', 'UTC', 20, 5, null, 1, ${at})`
    expect(await follow(followInSearches, repo)).toBe(1)
    expect((await t.w.t.admin<Array<{ branch: string }>>`select branch from code_searches where repository_id = ${repo.id} order by branch`).map((r) => r.branch)).toEqual(['feature/x', 'main'])
    expect([...(await t.w.t.admin`select version_branches as names, version_due_branch as due, version from code_search_settings where repository_id = ${repo.id}`)]).toEqual([{ names: 'release/*, main', due: 'main', version: 2 }])
    expect(await follow(followInSearches, repo)).toBe(0)
  })
})
