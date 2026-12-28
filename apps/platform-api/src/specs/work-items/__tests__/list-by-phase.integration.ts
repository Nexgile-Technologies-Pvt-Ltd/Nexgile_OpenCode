/**
 * What the list by phase reads (WRK-4) on PostgreSQL through HTTP: how much of a phase is done and when it was finished, the groups
 * of a project by the spec of its items with the items that belong to none, and the runs of an agent that are not over. Who may
 * call these routes is in src/specs/__tests__/api.integration.ts.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { WorkItemGroups, WorkItemPhase, WorkItemQueryPage, type CreateWorkItemBody } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let A = ''
let owner: Person
let viewer: Person
let sctx: SpecsContext
let project: { id: string; key: string }

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'lbp')
  A = c.orgA.id
  owner = c.members.A.owner
  viewer = await w.signIn(`lbp-viewer-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, viewer, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  project = await inA(async (tx) => {
    const made = await createProject(tx, sctx, { userId: owner.userId, source: 'person' }, { name: 'Shop', key: 'LBP', visibility: 'private' })
    await putMember(tx, sctx, { userId: owner.userId, source: 'person' }, made.id, viewer.userId, 'viewer')
    return { id: made.id, key: 'LBP' }
  })
}, 120_000)

afterAll(() => w?.close())

const org = () => `/api/v1/orgs/${A}`
const inA = <T>(run: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, run, { userId: owner.userId })
const items = () => `${org()}/spec-projects/${project.id}/work-items`

async function call(who: Person, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await w.call(who, method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const phase = async (name: string) => (await call(owner, 'POST', `${org()}/spec-projects/${project.id}/phases`, { name })).id as string
const item = (body: Partial<CreateWorkItemBody>) => call(owner, 'POST', items(), { title: 'Keep the basket', ...body }) as Promise<{ id: string; key: string; version: number }>
const set = async (id: string, body: Record<string, unknown>) => call(owner, 'PATCH', `${org()}/work-items/${id}`, { version: (await call(owner, 'GET', `${org()}/work-items/${id}`)).version, ...body })

async function counts(id: string) {
  const { items: all } = await call(viewer, 'GET', `${org()}/spec-projects/${project.id}/phases`)
  const { itemCount, doneCount, openCount, finishedAt } = WorkItemPhase.array().parse(all).find((one) => one.id === id)!
  return { itemCount, doneCount, openCount, finishedAt }
}

test('a phase tells how much of it is done, and when the last of its items was; opened again it is not finished', async () => {
  const id = await phase('Saved baskets')
  expect(await counts(id)).toEqual({ itemCount: 0, doneCount: 0, openCount: 0, finishedAt: null })
  const [a, b, c] = [await item({ phaseId: id }), await item({ phaseId: id, status: 'in_progress' }), await item({ phaseId: id })]
  // An item of no phase counts nowhere
  await item({})
  expect(await counts(id)).toEqual({ itemCount: 3, doneCount: 0, openCount: 3, finishedAt: null })

  await set(a.id, { status: 'done' })
  await set(c.id, { status: 'canceled' })
  expect(await counts(id)).toEqual({ itemCount: 3, doneCount: 1, openCount: 1, finishedAt: null })
  w.clock.now += 3_600_000
  const last = new Date(w.clock.now).toISOString()
  await set(b.id, { status: 'done' })
  expect(await counts(id)).toEqual({ itemCount: 3, doneCount: 2, openCount: 0, finishedAt: last })
  // Another change of an item that is done does not finish the phase a second time
  w.clock.now += 3_600_000
  await set(a.id, { priority: 'high' })
  expect((await counts(id)).finishedAt).toBe(last)

  await set(b.id, { status: 'in_review' })
  expect(await counts(id)).toEqual({ itemCount: 3, doneCount: 1, openCount: 1, finishedAt: null })
})

test('a phase whose items were made done is finished when the last one was made; one with canceled items only is not', async () => {
  const [made, dropped] = [await phase('Foundation'), await phase('Never built')]
  w.clock.now += 60_000
  await item({ phaseId: made, status: 'done' })
  expect(await counts(made)).toEqual({ itemCount: 1, doneCount: 1, openCount: 0, finishedAt: new Date(w.clock.now).toISOString() })
  await set((await item({ phaseId: dropped })).id, { status: 'canceled' })
  expect(await counts(dropped)).toEqual({ itemCount: 1, doneCount: 0, openCount: 0, finishedAt: null })
})

test('items are grouped by their spec, by name with those of none last; `none` reads these, alone and with others', async () => {
  const all = (await call(viewer, 'GET', `${items()}?limit=200`)).items.length as number
  const [stock, basket] = await inA(async (tx) => {
    const spec = async (name: string) => (await createSpec(tx, sctx, { userId: owner.userId, source: 'person' }, project.id, { name, type: 'feature' })).spec.id
    return [await spec('Stock'), await spec('Basket')]
  })
  const made = [await item({ specId: stock }), await item({ specId: basket, priority: 'high' }), await item({ specId: basket })]
  const groups = async (filters = '') => WorkItemGroups.parse(await call(viewer, 'GET', `${items()}/groups?groupBy=spec${filters}`)).groups
  expect(await groups()).toEqual([
    { value: basket!, name: 'Basket', count: 2 },
    { value: stock!, name: 'Stock', count: 1 },
    { value: null, name: null, count: all },
  ])
  expect(await groups('&priority=high')).toMatchObject([{ value: basket, count: 1 }, { value: null, count: 1 }])
  const keys = async (query: string) => (await call(viewer, 'GET', `${items()}?limit=200&${query}`)).items.map((one: { key: string }) => one.key)
  expect(await keys(`specId=${basket}`)).toEqual([made[1]!.key, made[2]!.key])
  expect(await keys('specId=none')).toHaveLength(all)
  expect(await keys(`specId=none,${stock}`)).toHaveLength(all + 1)
  expect(await keys('specId=none')).not.toContain(made[0]!.key)
})

test('the list names the run of an agent that is not over, also for the other items it does; without `fields` it says nothing of it', async () => {
  const [first, second, other, done] = [await item({}), await item({}), await item({}), await item({})]
  const [installation, repository, workspace] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
    values (${installation}, ${A}, 'github', 'lbp-1', 'lbp-org', 'organization', 'selected', '{}'::jsonb, now(), now())`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${A}, ${installation}, 'github', 'lbp-2', 'lbp-org/shop', 'main', true, 'https://github.com/lbp-org/shop', 'https://github.com/lbp-org/shop.git', now())`
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${workspace}, ${A}, 'lbp', ${owner.userId}, 'interactive', 'running', 'running', now(), 'fake', now())`
  const run = async (of: string, status: string) => {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, created_at, updated_at, finished_at)
      values (${id}, ${A}, ${project.id}, ${of}, ${workspace}, ${repository}, ${owner.userId}, 5, ${status}, now(), now(), ${status === 'failed' ? new Date() : null})`
    return id
  }
  const active = await run(first.id, 'running')
  await w.t.admin`insert into work_item_run_items (org_id, run_id, item_id, position) values (${A}, ${active}, ${second.id}, 1)`
  await run(done.id, 'failed')
  await run(done.id, 'needs_you')
  await run(other.id, 'failed')
  const listed = async (query: string) => new Map(WorkItemQueryPage.parse(await call(viewer, 'GET', `${items()}?limit=200${query}`)).items.map((one) => [one.key, one]))
  const named = await listed('&fields=title,agentRun')
  expect(named.get(first.key)!.agentRun).toEqual({ status: 'running' })
  expect(named.get(second.key)!.agentRun).toEqual({ status: 'running' })
  expect(named.get(done.key)!.agentRun).toEqual({ status: 'needs_you' })
  expect(Object.keys(named.get(other.key)!)).not.toContain('agentRun')
  expect(Object.keys((await listed('')).get(first.key)!)).not.toContain('agentRun')
})
