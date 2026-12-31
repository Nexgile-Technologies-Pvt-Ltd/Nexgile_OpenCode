/** The workspace in which a repository is searched (SCN-2), as platform-api makes it: what is in it, where it can go, who gets into it, and when it goes away. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SearchWorld, page } from '../../../security/search/__tests__/search-world.ts'
import { registerSearchHosts, searchHosts } from '../search-workspace.ts'
import { workspaceRoleFor } from '../access.ts'
import { getWorkspace } from '../store.ts'
import { runnerEnvContext, runnerEnv } from '../env.ts'

setDefaultTimeout(60_000)
const s = new SearchWorld()
let workspaceId = ''
const drop: Array<() => void> = []
beforeAll(async () => {
  await s.start('search-workspace')
  await s.anew({ 'src/a.ts': page('a') })
  workspaceId = (await s.runners.createSearchWorkspace(s.A, s.repositoryId)).id
})
afterAll(async () => {
  for (const one of drop) one()
  await s.close()
})
const base = () => `/api/v1/orgs/${s.A}/workspaces/${workspaceId}`

describe('the workspace of a search', () => {
  test('it holds the one repository, no secret and no source, and is made once', async () => {
    expect((await s.runners.createSearchWorkspace(s.A, s.repositoryId)).id).toBe(workspaceId)
    const [row] = await s.w.t.admin`
      select kind, name, resource_class as size, idle_stop_minutes as idle, (select array_agg(r.repository_id::text) from workspace_repositories r where r.workspace_id = w.id) as repositories,
        (select count(*)::int from secrets x where x.workspace_id = w.id) as secrets, (select count(*)::int from workspace_access a where a.workspace_id = w.id) as people from workspaces w where id = ${workspaceId}`
    expect(row).toEqual({ kind: 'search_agent', name: 'Search: shop-demo', size: 'small', idle: 10, repositories: [s.repositoryId], secrets: 0, people: 0 })
  })

  test('two at the same moment make one', async () => {
    await s.anew({ 'src/a.ts': page('a') })
    const made = await Promise.all(Array.from({ length: 5 }, () => s.runners.createSearchWorkspace(s.A, s.repositoryId)))
    expect(new Set(made.map((ws) => ws.id)).size).toBe(1)
    workspaceId = made[0]!.id
  })

  test('it reaches the model and the Git host, and nothing that the organisation added for its people', async () => {
    drop.push(registerSearchHosts(s.w.t.db, s.w.config))
    await s.w.t.admin`update organizations set settings = jsonb_set(settings, '{egress}', '{"allowedHosts": ["npm.acme.example"]}') where id = ${s.A}`
    const env = await s.w.t.db.withOrg(s.A, async (tx) => runnerEnv(s.w.config, s.provider, await runnerEnvContext(tx, (await getWorkspace(tx, workspaceId))!, crypto.randomUUID())), { name: 'test' })
    const hosts = env.NEXGILE_EGRESS_ALLOWED_DOMAINS!.split(',')
    const git = new URL(s.w.config.github.webUrl).host
    expect(env.NEXGILE_EGRESS_ONLY_LISTED).toBe('1')
    expect(hosts).toContain(git)
    for (const no of ['npm.acme.example', 'registry.npmjs.org', 'pypi.org']) expect([no, hosts.includes(no)]).toEqual([no, false])
    const models = hosts.filter((host) => host !== git && host !== new URL(s.w.config.github.apiUrl).host)
    const [{ n }] = await s.w.t.admin`select count(*)::int as n from org_ai_connections where org_id = ${s.A}`
    expect([n, models.length]).toEqual([1, 1])
    // of another workspace this says nothing, and neither does the number of another organisation
    expect(await s.w.t.db.withOrg(s.A, (tx) => searchHosts(tx, s.w.config.github, crypto.randomUUID()), { name: 'test' })).toEqual([])
    expect(await s.w.t.db.withOrg(s.c.orgB.id, (tx) => searchHosts(tx, s.w.config.github, workspaceId), { name: 'test' })).toEqual([])
  })

  test('nobody gets into it: not the owner of the organisation either', async () => {
    const { owner, editor } = s.c.members.A
    for (const who of [owner, editor]) {
      expect((await s.w.call(who, 'PUT', `${base()}/access/${editor.userId}`, { role: 'editor' })).status).toBeGreaterThanOrEqual(400)
      // what the gateway asks before it opens a connection
      expect(await s.w.t.db.withOrg(s.A, (tx) => workspaceRoleFor(tx, workspaceId, who.userId), { name: 'test' })).toBeNull()
    }
    const repositories = await s.w.call(owner, 'PUT', `${base()}/repositories`, { repositoryIds: [] })
    expect(repositories.status).toBeGreaterThanOrEqual(400)
    const [{ people }] = await s.w.t.admin`select count(*)::int as people from workspace_access where workspace_id = ${workspaceId}`
    expect(people).toBe(0)
  })

  test('it goes when nobody used it for two weeks, or its repository is gone', async () => {
    expect(await s.runners.retireUnusedSearchWorkspaces(new Date(s.w.clock.now - 14 * 86_400_000))).toBe(0)
    expect(await s.runners.retireUnusedSearchWorkspaces(new Date(s.w.clock.now + 60_000))).toBe(1)
    const [{ desired }] = await s.w.t.admin`select desired_state as desired from workspaces where id = ${workspaceId}`
    expect(desired).toBe('deleted')
    const next = await s.runners.createSearchWorkspace(s.A, s.repositoryId)
    expect(next.id).not.toBe(workspaceId)
    // of the reviews' it takes none
    expect(await s.runners.retireUnusedReviewWorkspaces(new Date(s.w.clock.now + 60_000))).toBe(0)
  })
})
