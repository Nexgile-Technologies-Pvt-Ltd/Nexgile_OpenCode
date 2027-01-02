/**
 * QAL-1: a repository has another name or address, and everything that Specs kept with the earlier one follows it (../renamed.ts). On PostgreSQL;
 * the rows are written as the services write them, and the job runs as the worker runs it. What GitHub's own messages do, with a fake GitHub, is in
 * pr-sync.integration.ts ("a repository gets another name on GitHub").
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { removeRepositories, upsertRepositories, type GitHubRepoInput } from '../../../modules/git/github/store.ts'
import { RENAMED_JOB, renamedOf } from '../../../modules/git/renamed.ts'
import { workspaceRecord } from '../../../modules/runners/control.ts'
import { repositoryFolder } from '../../../modules/runners/repository-folders.ts'
import { codeIdentity } from '../../rule-evidence/rows.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../store.ts'
import { followRenamed, registerRenamed, type LinkedRequest } from '../renamed.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let A = ''
let B = ''
let ownerA: Person
let ownerB: Person
const installation = { github: '', gitlab: '', b: '' }
const asked: LinkedRequest[] = []
const registry = new JobRegistry()
registerRenamed(registry, async (_tx, request) => void asked.push(request))

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'renamed')
  A = c.orgA.id
  B = c.orgB.id
  ownerA = c.members.A.owner
  ownerB = c.members.B.owner
  const install = async (orgId: string, provider: string, by: Person) => {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${id}, ${orgId}, ${provider}, ${id.slice(-8)}, 'octo-org', 'organization', 'selected', '{}'::jsonb, ${by.userId}, now(), now())`
    return id
  }
  installation.github = await install(A, 'github', ownerA)
  installation.gitlab = await install(A, 'gitlab', ownerA)
  installation.b = await install(B, 'github', ownerB)
}, 120_000)
afterAll(() => w?.close())
beforeEach(async () => {
  asked.length = 0
  await w.t.admin`delete from jobs where kind = ${RENAMED_JOB}`
})

// ---- helpers ----

let n = 0
const HOST = { github: 'https://github.com', gitlab: 'https://gitlab.example.com' } as const
type Host = keyof typeof HOST
const pageOf = (host: Host, name: string) => `${HOST[host]}/${name}`
const requestOf = (host: Host, name: string, number: number) => `${pageOf(host, name)}${host === 'github' ? '/pull/' : '/-/merge_requests/'}${number}`

interface Repo {
  id: string
  externalId: string
  host: Host
  name: string
  orgId: string
}
const inputOf = (r: Pick<Repo, 'externalId' | 'host'>, name: string): GitHubRepoInput => ({
  externalId: r.externalId,
  fullName: name,
  defaultBranch: 'main',
  private: true,
  archived: false,
  htmlUrl: pageOf(r.host, name),
  cloneUrl: `${pageOf(r.host, name)}.git`,
  pushedAt: null,
})
const installationOf = (r: Pick<Repo, 'host' | 'orgId'>) => (r.orgId === B ? installation.b : installation[r.host])
async function repo(name: string, host: Host = 'github', orgId = A): Promise<Repo> {
  const externalId = String(900_000 + ++n)
  const r = { externalId, host, name, orgId }
  const { ids } = await w.t.db.withOrg(orgId, (tx) => upsertRepositories(tx, installationOf(r), host, [inputOf(r, name)], new Date(Date.now() - 60_000)))
  return { ...r, id: ids[0]! }
}
/** The host's list says other names: as the reading of the list keeps it. */
const listed = (changes: Array<[Repo, string]>, at = new Date()) =>
  w.t.db.withOrg(changes[0]![0].orgId, (tx) => upsertRepositories(tx, installationOf(changes[0]![0]), changes[0]![0].host, changes.map(([r, name]) => inputOf(r, name)), at))
/** Runs the queued jobs as the worker does, the last one first when asked. */
async function follow(o: { backwards?: boolean } = {}): Promise<number> {
  const jobs = (await w.t.admin`select id, org_id as "orgId", payload from jobs where kind = ${RENAMED_JOB} and status = 'queued' order by created_at, id`) as Array<{ id: string; orgId: string; payload: Record<string, unknown> }>
  for (const job of o.backwards ? jobs.toReversed() : jobs) {
    await registry.get(RENAMED_JOB)!.handler(job.payload as never, { orgId: job.orgId, db: w.t.db, now: () => new Date(), log: w.deps.logger } as never)
    await w.t.admin`delete from jobs where id = ${job.id}`
  }
  return jobs.length
}

interface Project {
  id: string
  orgId: string
  documentId: string
  connection: (r: Repo) => Promise<string>
}
async function project(...repos: Repo[]): Promise<Project> {
  const orgId = repos[0]!.orgId
  const by = orgId === A ? ownerA : ownerB
  const actor = { userId: by.userId, source: 'person' as const }
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  return w.t.db.withOrg(
    orgId,
    async (tx) => {
      const { id } = await createProject(tx, sctx, actor, { name: `Renamed ${++n}`, key: `RN${n}`, visibility: 'private' })
      for (const r of repos) await connectRepository(tx, sctx, actor, id, { gitRepositoryId: r.id })
      const made = await createSpec(tx, sctx, actor, id, { name: 'Totals', type: 'feature', markdown: { requirements: '# Requirements\n\nThe total is right.\n' } })
      const connection = async (r: Repo) => ((await w.t.admin`select id from spec_project_repositories where project_id = ${id} and git_repository_id = ${r.id}`) as Array<{ id: string }>)[0]!.id
      return { id, orgId, documentId: made.documents[0]!.id, connection }
    },
    { userId: by.userId },
  )
}
async function item(p: Project): Promise<string> {
  const made = await w.call(p.orgId === A ? ownerA : ownerB, 'POST', `/api/v1/orgs/${p.orgId}/spec-projects/${p.id}/work-items`, { title: 'Right totals' })
  expect(made.status).toBe(201)
  return made.body.id as string
}
async function link(p: Project, itemId: string, host: Host, name: string, number: number, o: { state?: string; at?: Date; unlinked?: boolean } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const ref = { ...(host === 'github' ? {} : { provider: host }), repo: name, number, url: requestOf(host, name, number), state: o.state ?? 'open' }
  await w.t.admin`
    insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_at, unlinked_at)
    values (${id}, ${p.orgId}, ${p.id}, ${itemId}, 'pull_request', ${ref}::jsonb, 'manual', ${o.at ?? new Date(Date.now() - 30_000)}, ${o.unlinked ? new Date() : null})`
  return id
}
const linkOf = async (id: string) =>
  ((await w.t.admin`select ref->>'repo' as repo, ref->>'url' as url, unlinked_at is null as active from work_item_links where id = ${id}`) as Array<{ repo: string; url: string; active: boolean }>)[0]!
async function workspace(...repos: Repo[]): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${A}, ${`renamed-${id.slice(-8)}`}, ${ownerA.userId}, 'interactive', 'stopped', 'stopped', now(), 'fake', now())`
  for (const [position, r] of repos.entries()) await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${r.id}, ${position})`
  return id
}
const watchesOf = (id: string) => w.t.admin`select repo, number, event from runner_watches where workspace_id = ${id} order by repo, number` as Promise<unknown[]>

// ---- tests ----

describe('who is told', () => {
  test('a list with other names tells of all of them in one job, with the names from before; the same list again tells nothing', async () => {
    const [one, two, same] = [await repo('octo-org/one'), await repo('octo-org/two'), await repo('octo-org/same')]
    await w.t.admin`delete from jobs where kind = ${RENAMED_JOB}`
    const at = new Date()
    await listed([[one, 'new-org/one'], [two, 'new-org/two'], [same, 'octo-org/same']], at)
    const jobs = (await w.t.admin`select payload from jobs where kind = ${RENAMED_JOB}`) as Array<{ payload: Record<string, unknown> }>
    expect(jobs.map((j) => renamedOf(j.payload))).toEqual([
      {
        at,
        earlier: expect.arrayContaining([
          { id: one.id, fullName: 'octo-org/one', htmlUrl: 'https://github.com/octo-org/one' },
          { id: two.id, fullName: 'octo-org/two', htmlUrl: 'https://github.com/octo-org/two' },
        ]),
      },
    ])
    expect(renamedOf(jobs[0]!.payload)!.earlier).toHaveLength(2)
    await listed([[one, 'new-org/one'], [two, 'new-org/two'], [same, 'octo-org/same']], new Date(at.getTime() + 1000))
    // an answer of the host from before the change says the earlier names: it changes nothing, and nobody is told
    await listed([[one, 'octo-org/one']], new Date(at.getTime() - 1000))
    expect(await w.t.admin`select 1 from jobs where kind = ${RENAMED_JOB}`).toHaveLength(1)
  })

  test('an account with 450 repositories gets another name: three jobs, and every link follows', async () => {
    const many = await Promise.all(Array.from({ length: 450 }, (_, i) => i).map(async (i) => ({ externalId: String(700_000 + i), host: 'github' as const, name: `big-org/r${i}`, orgId: A })))
    const first = await w.t.db.withOrg(A, (tx) => upsertRepositories(tx, installation.github, 'github', many.map((r) => inputOf(r, r.name)), new Date(Date.now() - 60_000)))
    const last: Repo = { ...many[449]!, id: ((await w.t.admin`select id from repositories where org_id = ${A} and external_id = '700449'`) as Array<{ id: string }>)[0]!.id }
    expect(first.added).toBe(450)
    const p = await project(last)
    const linked = await link(p, await item(p), 'github', last.name, 3)
    await listed(many.map((r) => [{ ...r, id: '' }, r.name.replace('big-org', 'huge-org')]))
    expect(await follow()).toBe(3)
    expect(await linkOf(linked)).toEqual({ repo: 'huge-org/r449', url: 'https://github.com/huge-org/r449/pull/3', active: true })
  })
})

describe('pull requests linked to work items', () => {
  test('open, merged and removed links follow, also of an archived project; only the open one is read again', async () => {
    const r = await repo('octo-org/checkout')
    const [p, old] = [await project(r), await project(r)]
    const it = await item(p)
    const [open, merged, removed] = [await link(p, it, 'github', 'octo-org/checkout', 1), await link(p, it, 'github', 'Octo-Org/Checkout', 2, { state: 'merged' }), await link(p, it, 'github', 'octo-org/checkout', 3, { unlinked: true })]
    const archived = await link(old, await item(old), 'github', 'octo-org/checkout', 4, { state: 'closed' })
    await w.t.admin`update spec_projects set archived_at = now() where id = ${old.id}`
    await listed([[r, 'octo-org/payments']])
    expect(await follow()).toBe(1)
    for (const [id, number, active] of [[open, 1, true], [merged, 2, true], [removed, 3, false], [archived, 4, true]] as const) {
      expect(await linkOf(id)).toEqual({ repo: 'octo-org/payments', url: requestOf('github', 'octo-org/payments', number), active })
    }
    expect(asked).toEqual([{ repositoryId: r.id, provider: 'github', number: 1 }])
  })

  test('a project of GitLab moves to another group: its links follow, those of a GitHub repository with the same name and of another organisation do not', async () => {
    const [lab, hub, theirs] = [await repo('shop/api', 'gitlab'), await repo('shop/api'), await repo('shop/api', 'github', B)]
    const [p, b] = [await project(lab, hub), await project(theirs)]
    const it = await item(p)
    const [mr, pr, other] = [await link(p, it, 'gitlab', 'shop/api', 7), await link(p, it, 'github', 'shop/api', 7), await link(b, await item(b), 'github', 'shop/api', 7)]
    await listed([[lab, 'platform/shop/api-v2']])
    await follow()
    expect(await linkOf(mr)).toEqual({ repo: 'platform/shop/api-v2', url: 'https://gitlab.example.com/platform/shop/api-v2/-/merge_requests/7', active: true })
    expect(await linkOf(pr)).toMatchObject({ repo: 'shop/api', url: 'https://github.com/shop/api/pull/7' })
    expect(await linkOf(other)).toMatchObject({ repo: 'shop/api' })
    await listed([[hub, 'shop/api-hub']])
    await follow()
    expect([await linkOf(pr), await linkOf(other)]).toMatchObject([{ repo: 'shop/api-hub' }, { repo: 'shop/api' }])
  })

  test('two repositories change their names with each other: each link stays with its repository', async () => {
    const [a, b] = [await repo('octo-org/web'), await repo('octo-org/web-old')]
    const p = await project(a, b)
    const it = await item(p)
    const [ofA, ofB] = [await link(p, it, 'github', a.name, 11), await link(p, it, 'github', b.name, 12)]
    await listed([[a, b.name], [b, a.name]])
    expect(await follow()).toBe(1)
    expect([await linkOf(ofA), await linkOf(ofB)]).toEqual([
      { repo: 'octo-org/web-old', url: requestOf('github', 'octo-org/web-old', 11), active: true },
      { repo: 'octo-org/web', url: requestOf('github', 'octo-org/web', 12), active: true },
    ])
    // once more is not once back
    await followRenamed({ db: w.t.db, now: () => new Date(), read: async () => {} }, A, [{ id: a.id, fullName: b.name, htmlUrl: pageOf('github', b.name) }], new Date())
    expect(await linkOf(ofA)).toMatchObject({ repo: 'octo-org/web-old' })
  })

  test('a new repository takes the earlier name: what was linked before follows the renamed one, what is linked since stays', async () => {
    const r = await repo('octo-org/app')
    const p = await project(r)
    const it = await item(p)
    const before = await link(p, it, 'github', 'octo-org/app', 21)
    await listed([[r, 'octo-org/app-legacy']], new Date(Date.now() - 10_000))
    await repo('octo-org/app')
    const since = await link(p, it, 'github', 'octo-org/app', 1, { at: new Date() })
    await follow()
    expect([await linkOf(before), await linkOf(since)]).toMatchObject([{ repo: 'octo-org/app-legacy' }, { repo: 'octo-org/app' }])
  })

  test('two names in a row, the later job first, and back to the first name again', async () => {
    const r = await repo('octo-org/n1')
    const p = await project(r)
    const id = await link(p, await item(p), 'github', 'octo-org/n1', 31)
    await listed([[r, 'octo-org/n2']], new Date(Date.now() - 20_000))
    await listed([[r, 'octo-org/n3']], new Date(Date.now() - 10_000))
    expect(await follow({ backwards: true })).toBe(2)
    expect(await linkOf(id)).toMatchObject({ repo: 'octo-org/n3', url: requestOf('github', 'octo-org/n3', 31) })
    await listed([[r, 'octo-org/n1']], new Date(Date.now() - 5_000))
    await listed([[r, 'octo-org/n3']], new Date(Date.now() - 4_000))
    await follow({ backwards: true })
    expect(await linkOf(id)).toMatchObject({ repo: 'octo-org/n3' })
    // only the letters are other ones
    await listed([[r, 'Octo-Org/N3']])
    await follow()
    expect(await linkOf(id)).toEqual({ repo: 'Octo-Org/N3', url: requestOf('github', 'Octo-Org/N3', 31), active: true })
  })
})

describe('what else has the name', () => {
  test('addresses of a cloud run, an export and an urgent fix, and what a stopped workspace waits for', async () => {
    const [r, other] = [await repo('octo-org/till'), await repo('octo-org/till-docs')]
    const p = await project(r, other)
    const it = await item(p)
    const [ws, elsewhere] = [await workspace(r, other), await workspace(other)]
    const [run, exported, fix, foreign] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, pr_url, created_at, updated_at, finished_at)
      values (${run}, ${A}, ${p.id}, ${it}, ${ws}, ${r.id}, ${ownerA.userId}, 5, 'finished', ${requestOf('github', r.name, 5)}, now(), now(), now())`
    // a repository whose name only begins like it keeps its address
    await w.t.admin`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, pr_url, created_at, updated_at, finished_at)
      values (${foreign}, ${A}, ${p.id}, ${it}, ${ws}, ${other.id}, ${ownerA.userId}, 5, 'finished', ${requestOf('github', other.name, 5)}, now(), now(), now())`
    await w.t.admin`
      insert into spec_exports (id, org_id, project_id, repository_id, base_branch, status, pr_number, pr_url, finished_at, created_at)
      values (${exported}, ${A}, ${p.id}, ${await p.connection(r)}, 'main', 'opened', 6, ${requestOf('github', r.name, 6)}, now(), now())`
    await w.t.admin`
      insert into urgent_fixes (id, org_id, project_id, body, origin, recorded_at, repository_id, pr_number, pr_url, due_on, updated_at)
      values (${fix}, ${A}, ${p.id}, 'The server was down', 'person', now(), ${r.id}, 7, ${requestOf('github', r.name, 7)}, current_date + 5, now())`
    for (const [id, name, number, event] of [[ws, r.name, 5, null], [ws, r.name, null, 'push'], [ws, other.name, 9, null], [elsewhere, r.name, 5, null]] as const) {
      await w.t.admin`insert into runner_watches (org_id, workspace_id, kind, repo, number, event) values (${A}, ${id}, ${event ? 'github_trigger' : 'pull_request'}, ${name}, ${number}, ${event})`
    }
    await listed([[r, 'octo-org/cash-desk']])
    await follow()
    const urls = async (table: string, ids: string[]) => ((await w.t.admin`select pr_url from ${w.t.admin(table)} where id in ${w.t.admin(ids)} order by pr_url`) as Array<{ pr_url: string }>).map((x) => x.pr_url)
    expect(await urls('work_item_runs', [run, foreign])).toEqual([requestOf('github', 'octo-org/cash-desk', 5), requestOf('github', 'octo-org/till-docs', 5)])
    expect(await urls('spec_exports', [exported])).toEqual([requestOf('github', 'octo-org/cash-desk', 6)])
    expect(await urls('urgent_fixes', [fix])).toEqual([requestOf('github', 'octo-org/cash-desk', 7)])
    expect(await watchesOf(ws)).toEqual([
      { repo: 'octo-org/cash-desk', number: 5, event: null },
      { repo: 'octo-org/cash-desk', number: null, event: 'push' },
      { repo: 'octo-org/till-docs', number: 9, event: null },
    ])
    // a workspace without the repository waits for something else with that name
    expect(await watchesOf(elsewhere)).toEqual([{ repo: 'octo-org/till', number: 5, event: null }])
  })

  test('the folder of a repository stays where it is in the workspaces of people, and another repository with the earlier name gets one of its own (#2305)', async () => {
    const [r, other] = [await repo('octo-org/stall'), await repo('octo-org/stall-docs')]
    const [ws, agents] = [await workspace(r, other), await workspace(r)]
    await w.t.admin`update workspaces set kind = 'review_agent' where id = ${agents}`
    const folderOf = (id: string, of: Repo, name = of.name) => w.t.db.withOrg(A, (tx) => repositoryFolder(tx, id, { id: of.id, fullName: name }))
    expect(await folderOf(ws, r)).toBe('/data/workspace/octo-org/stall')
    await listed([[r, 'octo-org/market']])
    // and is moved to another account, where the App is installed too: gone from the first, and there again a moment later. The folder has the first name
    const second = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${second}, ${A}, 'github', ${second.slice(-8)}, 'octo-shop', 'organization', 'selected', '{}'::jsonb, ${ownerA.userId}, now(), now())`
    await w.t.db.withOrg(A, async (tx) => {
      expect(await removeRepositories(tx, installation.github, [r.externalId], new Date())).toEqual([r.id])
      await upsertRepositories(tx, second, 'github', [inputOf(r, 'octo-shop/market')], new Date())
    })
    expect([await folderOf(ws, r, 'octo-shop/market'), await folderOf(ws, other)]).toEqual(['/data/workspace/octo-org/stall', '/data/workspace/octo-org/stall-docs'])
    // nobody works in the checkouts of the platform's agents, and a workspace made since has the name of today
    expect([await folderOf(agents, r, 'octo-shop/market'), await folderOf(await workspace(r), r, 'octo-shop/market')]).toEqual(['/data/workspace/octo-shop/market', '/data/workspace/octo-shop/market'])
    const next = await repo('octo-org/stall')
    await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${ws}, ${A}, ${next.id}, 2)`
    expect([await folderOf(ws, next), await folderOf(ws, r, 'octo-shop/market')]).toEqual(['/data/workspace/github.com/octo-org/stall', '/data/workspace/octo-org/stall'])
    const record = await w.t.db.withOrg(A, (tx) => workspaceRecord(tx, ws, null, w.deps.config, new Date()))
    expect(record!.info.repositories.map((one) => [one.fullName, one.cloneUrl, one.mountPath])).toEqual([
      ['octo-shop/market', 'https://github.com/octo-shop/market.git', '/data/workspace/octo-org/stall'],
      ['octo-org/stall-docs', 'https://github.com/octo-org/stall-docs.git', '/data/workspace/octo-org/stall-docs'],
      ['octo-org/stall', 'https://github.com/octo-org/stall.git', '/data/workspace/github.com/octo-org/stall'],
    ])
  })

  test('the code that requirements and open points name: 1,100 places in three steps, and the same lines named again are no second source', async () => {
    const [r, other] = [await repo('octo-org/rules'), await repo('octo-org/rules-two')]
    const p = await project(r, other)
    const connection = await p.connection(r)
    const place = (i: number, name: string) => ({ repository: name, path: `src/rule-${i}.ts`, lineFrom: 2, lineTo: 3, text: `return ${i} * 2` })
    const rows = Array.from({ length: 1_100 }, (_, i) => ({ id: Bun.randomUUIDv7(), ...place(i, r.name), sha: codeIdentity(place(i, r.name)) }))
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, quote_sha256, source, created_at, activated_at)
      select x.id, ${A}, ${p.id}, ${p.documentId}, '1', 'The total is right.', 'code', x.sha, 'agent', now(), now() from jsonb_to_recordset(${rows}::jsonb) as x(id uuid, sha text)`
    await w.t.admin`
      insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      select x.id, ${A}, ${p.id}, ${connection}, x.repository, x.path, 2, 3, ${'a'.repeat(40)}, x.text, 'checked', now() from jsonb_to_recordset(${rows}::jsonb) as x(id uuid, repository text, path text, text text)`
    const point = Bun.randomUUIDv7()
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, note, created_by) values (${point}, ${A}, ${p.id}, 1, 'oddity', 'open', 'Runs at 03:10', 'person', 'Prices are loaded.', ${ownerA.userId})`
    for (const [i, x] of [r, other].entries()) {
      await w.t.admin`insert into open_point_code (org_id, project_id, point_id, position, repository_id, repository, path) values (${A}, ${p.id}, ${point}, ${i + 1}, ${await p.connection(x)}, ${x.name}, 'src/night.ts')`
    }
    await listed([[r, 'octo-org/rulebook']])
    await follow()
    const now = (await w.t.admin`
      select c.source_id as id, c.repository, s.quote_sha256 as sha from requirement_source_code c join requirement_sources s on s.id = c.source_id where c.project_id = ${p.id} order by c.source_id`) as Array<{ id: string; repository: string; sha: string }>
    expect(now).toEqual(rows.map((x, i) => ({ id: x.id, repository: 'octo-org/rulebook', sha: codeIdentity(place(i, 'octo-org/rulebook')) })).toSorted((a, b) => (a.id < b.id ? -1 : 1)))
    expect((await w.t.admin`select repository from open_point_code where point_id = ${point} order by position`) as unknown[]).toEqual([{ repository: 'octo-org/rulebook' }, { repository: 'octo-org/rules-two' }])
  })

  test('lines that somebody says are still right in the moment of the new name: neither waits for the other', async () => {
    const r = await repo('octo-org/prices')
    const p = await project(r)
    const source = Bun.randomUUIDv7()
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, quote_sha256, source, created_at, activated_at)
      values (${source}, ${A}, ${p.id}, ${p.documentId}, '1', 'The total is right.', 'code', ${'b'.repeat(64)}, 'agent', now(), now())`
    await w.t.admin`
      insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      values (${source}, ${A}, ${p.id}, ${await p.connection(r)}, ${r.name}, 'src/price.ts', 2, 3, ${'a'.repeat(40)}, 'return 2', 'checked', now())`
    await listed([[r, 'octo-org/price-list']])
    let following!: Promise<number>
    // "Still right" and a push to the repository have the source first, and then its lines
    await w.t.admin.begin(async (tx) => {
      await tx`select 1 from requirement_sources where id = ${source} for no key update`
      following = follow()
      expect(await answeredOrWaiting(w, following)).toBe('waiting')
      await tx`set local lock_timeout = '2s'`
      await tx`select 1 from requirement_source_code where source_id = ${source} for update`
    })
    await following
    expect((await w.t.admin`select repository from requirement_source_code where source_id = ${source}`) as unknown[]).toEqual([{ repository: 'octo-org/price-list' }])
  })
})
