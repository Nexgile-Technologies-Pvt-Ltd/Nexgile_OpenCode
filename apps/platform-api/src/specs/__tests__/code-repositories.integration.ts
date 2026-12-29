/**
 * HLP-4 on PostgreSQL with a fake runner and a fake runner provider: how much of the code is read
 * (`specs.codeRepositories.get`) from the first question to a runner that reads, has read, or could not; and a person who
 * has it read now, or once more (`specs.codeRepositories.read`): who may, what starts, what the runner is asked, and what
 * is refused. The words for each state: code-repositories.test.ts. With many repositories: open-repository.integration.ts.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CodeRepositories, type CodeRepositoryView } from '@nexgile/platform-client'
import type { CodeIndexRepoStatus } from '@nexgile/shared/protocol'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import { RunnerCallError, type RunnerCalls } from '../../modules/runners/call-runner.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { forgetRunnerWorkspace } from '../agent-jobs/runner-workspace.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-code'
const COMMIT = 'c0de'.repeat(10)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let runner: FakeRunnerCalls
let A = ''
const P = {} as Record<'owner' | 'admin' | 'projectAdmin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const apps: WorldApp[] = []
let n = 0
/** What the runner says of its repositories, by name. */
let onRunner: Record<string, Partial<CodeIndexRepoStatus>> = {}

interface Project {
  id: string
  /** Two repositories: `acme/<tag>` and `acme/<tag>-web`. */
  names: [string, string]
  repositories: [string, string]
}

async function repository(fullName: string, isPrivate = true): Promise<string> {
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  const external = String(810_000 + ++n)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${external}, 'acme', 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${installation}, 'github', ${external}, ${fullName}, 'trunk', ${isPrivate}, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now})`
  return id
}

async function project(o: { connect?: boolean } = {}): Promise<Project> {
  const tag = `code${++n}`
  const names: Project['names'] = [`acme/${tag}`, `acme/${tag}-web`]
  const repositories: Project['repositories'] = [await repository(names[0]), await repository(names[1])]
  return w.t.db.withOrg(A, async (tx) => {
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const p = await createProject(tx, sctx, owner, { name: 'Code', key: tag.toUpperCase(), description: 'HLP-4', visibility: 'private' })
    await putMember(tx, sctx, owner, p.id, P.projectAdmin.userId, 'admin')
    for (const role of ['editor', 'viewer'] as const) await putMember(tx, sctx, owner, p.id, P[role].userId, role)
    if (o.connect !== false) for (const gitRepositoryId of repositories) await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId })
    return { id: p.id, names, repositories }
  })
}

const path = (p: Project, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${p.id}/code-repositories`
const shown = async (p: Project, who: Person = P.viewer): Promise<CodeRepositories> => {
  const res = await w.call(who, 'GET', path(p))
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return CodeRepositories.parse(res.body)
}
const read = (p: Project, who: Person | null = P.projectAdmin, body: unknown = {}, app: WorldApp = w, orgId = A) => app.call(who, 'POST', `${path(p, orgId)}/read`, body)
const inShort = (r: CodeRepositories) => r.repositories.map((x) => [x.state, x.waits ?? x.error, x.files, x.total, x.partly])
const again = () => runner.calls.filter((call) => call.channel === 'codeReading:again')

const workspaceOf = async (p: Project) => ((await w.t.admin`select agent_workspace_id::text as id from spec_projects where id = ${p.id}`) as Array<{ id: string | null }>)[0]!.id
const setState = (id: string, state: string, desired = 'running') => w.t.admin`update workspaces set state = ${state}, desired_state = ${desired} where id = ${id}`

/** A project whose agent workspace runs with its two repositories. */
async function running(): Promise<Project & { workspaceId: string }> {
  const p = await project()
  expect((await read(p)).status).toBe(202)
  const workspaceId = (await workspaceOf(p))!
  await setState(workspaceId, 'running')
  return { ...p, workspaceId }
}

const services = (o: { maxRunning?: number; provider?: FakeRunnerProvider | null } = {}): RunnerServices =>
  createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 500, maxRunning: o.maxRunning ?? 500, maxRunningRunners: 500 } },
    db: w.t.db,
    logger: w.deps.logger,
    metrics: w.deps.metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: o.provider === undefined ? new FakeRunnerProvider() : o.provider,
    inProcess: false,
  })

function other(o: Parameters<typeof services>[0]): WorldApp {
  const app = w.app({ deps: { runnerCalls: runner.deps as RunnerCalls, runners: services(o) } })
  apps.push(app)
  return app
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'code')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.projectAdmin = await w.signIn(`code-admin-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.projectAdmin, 'editor')
  P.stranger = await w.signIn(`code-stranger-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  w.deps.runners = services()
  runner = createFakeRunnerCalls()
  w.deps.runnerCalls = runner.deps as RunnerCalls
}, 120_000)

beforeEach(() => {
  forgetRunnerWorkspace()
  // each test has its own minutes: a limit looks at the one before as well
  w.clock.now += 121_000
  onRunner = {}
  runner.calls.length = 0
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codebaseIndex:status', () => Object.entries(onRunner).map(([name, status]) => ({ repository: name, ...status })))
  runner.onCall('codeReading:again', () => undefined)
})

afterAll(async () => {
  await w?.close()
}, 60_000)

describe('how much of the code is read', () => {
  test('from a project that nobody asked about to one that is read: each step has its words and numbers, and a machine that sleeps is not woken to say them', async () => {
    const p = await project()
    expect(inShort(await shown(p))).toEqual([['not_indexed', 'question', null, null, false], ['not_indexed', 'question', null, null, false]])
    expect((await shown(p)).repositories.map((r) => r.branch)).toEqual(['trunk', 'trunk'])
    expect(await workspaceOf(p)).toBeNull()

    expect((await read(p)).body).toEqual({ state: 'starting' })
    expect(inShort(await shown(p))).toEqual([['not_indexed', 'turn', null, null, false], ['not_indexed', 'turn', null, null, false]])
    const ws = (await workspaceOf(p))!
    await setState(ws, 'running')

    // one is read, the other is still copied
    onRunner = { [p.names[0]]: { state: 'indexing', fileCount: 200, progress: { done: 214, total: 542 } } }
    expect(inShort(await shown(p))).toEqual([['indexing', null, 214, 542, false], ['not_indexed', 'turn', null, null, false]])

    const at = Date.UTC(2026, 11, 28, 2)
    onRunner = {
      [p.names[0]]: { state: 'ready', fileCount: 542, fileTotal: 542, commit: COMMIT, updatedAt: at, leftOut: { files: 5, groups: [{ reason: 'binary', label: '.png', files: 5 }] } },
      [p.names[1]]: { state: 'ready', fileCount: 50_000, fileTotal: 60_000, truncated: true, commit: COMMIT, updatedAt: at, leftOut: { files: 10_000, groups: [{ reason: 'over_limit', label: null, files: 10_000 }] } },
    }
    const done = await shown(p)
    expect(inShort(done)).toEqual([['ready', null, 542, 542, false], ['ready', null, 50_000, 60_000, true]])
    expect(done.repositories[0]).toMatchObject({ commit: COMMIT, readAt: new Date(at).toISOString(), branch: 'trunk', leftOut: { files: 5, asText: [] } } satisfies Partial<Record<keyof CodeRepositoryView, unknown>>)

    // everybody of the project sees the same, and whether they may have it read again; the machine that stops takes nothing of it away
    expect([(await shown(p, P.projectAdmin)).mayRead, (await shown(p, P.owner)).mayRead, (await shown(p, P.editor)).mayRead, done.mayRead]).toEqual([true, true, false, false])
    expect((await shown(p, P.editor)).repositories).toEqual(done.repositories)
    await setState(ws, 'stopped', 'stopped')
    runner.calls.length = 0
    const later = await shown(p)
    expect(later.cached).toBe(true)
    expect(later.repositories).toEqual(done.repositories)
    expect(runner.calls).toHaveLength(0)
  })

  test('one ready and one that the Git host refuses; the access given back, it is read', async () => {
    const p = await running()
    onRunner = {
      [p.names[0]]: { state: 'ready', fileCount: 3, fileTotal: 3, commit: COMMIT, updatedAt: 1 },
      [p.names[1]]: { state: 'error', fileCount: 0, lastError: { code: 'no_checkout', message: 'x', at: 1 }, checkoutError: 'auth_failed' },
    }
    expect(inShort(await shown(p))).toEqual([['ready', null, 3, 3, false], ['failed', 'auth_failed', 0, null, false]])
    // the access of the first is taken away: what was read stays, with the reason why it is not newer
    onRunner[p.names[0]] = { ...onRunner[p.names[0]], lastError: { code: 'fetch_failed', message: 'x', at: 2 }, checkoutError: 'auth_failed' }
    expect(inShort(await shown(p))[0]).toEqual(['ready', 'auth_failed', 3, 3, false])
  })

  // the next question would not read it: the page may not promise that
  test('the access ends: a repository that nobody read yet waits for nothing, one that was read stays read; given back, both go on', async () => {
    const p = await project()
    const [first, second] = p.repositories
    const installationOf = async (id: string) => ((await w.t.admin`select installation_id::text as id from repositories where id = ${id}`) as Array<{ id: string }>)[0]!.id
    const suspend = async (id: string, at: Date | null) => { await w.t.admin`update git_installations set suspended_at = ${at} where id = ${await installationOf(id)}` }
    const reasons = async () => (await shown(p)).repositories.map((r) => [r.place, r.state, r.reason ?? r.waits])
    expect(await reasons()).toEqual([['main', 'not_indexed', 'question'], ['main', 'not_indexed', 'question']])

    await suspend(second!, new Date(w.clock.now))
    expect(await reasons()).toEqual([['main', 'not_indexed', 'question'], ['not_read', 'not_read', 'suspended']])
    const refused = await read(p, P.projectAdmin, { repositoryId: second })
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'repository_unread', why: 'suspended' }])
    expect([await workspaceOf(p), again().length]).toEqual([null, 0])

    // the host refuses the token of the first one
    await w.t.admin`insert into git_token_credentials (installation_id, org_id, base_url, host, username, label, token_encrypted, state, validated_at) values (${await installationOf(first!)}, ${A}, 'https://git.example.test', 'git.example.test', 'x', 'x', '\\x00', 'invalid', now())`
    expect(await reasons()).toEqual([['not_read', 'not_read', 'refused'], ['not_read', 'not_read', 'suspended']])
    expect((await read(p, P.projectAdmin, { repositoryId: first })).body.error.details).toEqual({ reason: 'repository_unread', why: 'refused' })

    // the connection itself was taken away
    await w.t.admin`update git_installations set removed_at = now() where id = ${await installationOf(second!)}`
    expect((await reasons())[1]).toEqual(['not_read', 'not_read', 'removed'])

    await w.t.admin`update git_installations set removed_at = null, suspended_at = null where id = ${await installationOf(second!)}`
    await w.t.admin`delete from git_token_credentials where installation_id = ${await installationOf(first!)}`
    expect(await reasons()).toEqual([['main', 'not_indexed', 'question'], ['main', 'not_indexed', 'question']])

    // what was read is still there to answer from
    const q = await running()
    onRunner = { [q.names[0]]: { state: 'ready', fileCount: 3, fileTotal: 3, commit: COMMIT, updatedAt: 1 }, [q.names[1]]: { state: 'ready', fileCount: 2, fileTotal: 2, commit: COMMIT, updatedAt: 1 } }
    expect(inShort(await shown(q)).map((r) => r[0])).toEqual(['ready', 'ready'])
    await suspend(q.repositories[0]!, new Date(w.clock.now))
    expect(inShort(await shown(q))).toEqual([['ready', null, 3, 3, false], ['ready', null, 2, 2, false]])
    expect((await read(q, P.projectAdmin, { repositoryId: q.repositories[0] })).status).toBe(409)
    expect(again()).toHaveLength(0)
  })

  test('stopped in the middle of the first reading: it waits for the next question again', async () => {
    const p = await running()
    onRunner = { [p.names[0]]: { state: 'indexing', progress: { done: 214, total: 542 } } }
    expect(inShort(await shown(p))[0]).toEqual(['indexing', null, 214, 542, false])
    await setState(p.workspaceId, 'stopped', 'stopped')
    expect(inShort(await shown(p))[0]).toEqual(['not_indexed', 'question', null, null, false])
  })
})

describe('reading now, and once more', () => {
  test('project admins and the admins of the organisation may; an editor, a viewer, somebody without a role and another organisation may not, and nothing starts', async () => {
    const p = await project()
    for (const [who, status, orgId] of [[P.editor, 403, A], [P.viewer, 403, A], [P.stranger, 404, A], [P.outsider, 404, A], [P.outsider, 404, c.orgB.id], [null, 401, A]] as const) expect((await read(p, who, {}, w, orgId)).status).toBe(status)
    expect(await workspaceOf(p)).toBeNull()
    expect((await read(p, P.projectAdmin)).status).toBe(202)
    expect((await read(p, P.owner)).status).toBe(202)
    expect((await read(p, P.admin)).status).toBe(202)
  })

  test('the runner that runs is asked to fetch the one repository once more, for the person; two presses make one machine', async () => {
    const p = await running()
    expect((await read(p, P.projectAdmin, { repositoryId: p.repositories[1] })).body).toEqual({ state: 'running' })
    expect(again()).toEqual([
      expect.objectContaining({ target: { orgId: A, workspaceId: p.workspaceId }, args: [ENGINE_WS, { repositoryId: p.repositories[1] }], actingFor: { userId: P.projectAdmin.userId }, wake: false }),
    ])
    // without a name the machine is there already: it reads all of them by itself
    expect((await read(p)).body).toEqual({ state: 'running' })
    expect(again()).toHaveLength(1)

    const q = await project()
    const both = await Promise.all([read(q, P.projectAdmin, { repositoryId: q.repositories[0] }), read(q, P.owner, { repositoryId: q.repositories[0] })])
    expect(both.map((r) => [r.status, r.body])).toEqual([[202, { state: 'starting' }], [202, { state: 'starting' }]])
    expect((await w.t.admin`select 1 from workspaces where spec_project_id = ${q.id}`).length).toBe(1)
    // it fetches everything when it starts: nothing more is asked
    expect(again()).toHaveLength(1)
  })

  test('a stopped machine starts, and takes a repository that was connected since', async () => {
    const p = await running()
    await setState(p.workspaceId, 'stopped', 'stopped')
    const third = await repository(`acme/third-${n}`)
    await w.t.db.withOrg(A, (tx) => connectRepository(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { gitRepositoryId: third }))
    expect(inShort(await shown(p))[2]).toEqual(['not_indexed', 'question', null, null, false])
    expect((await read(p, P.projectAdmin, { repositoryId: third })).body).toEqual({ state: 'starting' })
    expect(inShort(await shown(p))[2]).toEqual(['not_indexed', 'turn', null, null, false])
    const [row] = (await w.t.admin`select desired_state as desired from workspaces where id = ${p.workspaceId}`) as Array<{ desired: string }>
    expect(row!.desired).toBe('running')
  })

  test('a runner of before, one that is silent and one that does not know the repository yet: the person is not told of an error, since it fetches by itself later', async () => {
    const p = await running()
    for (const error of [new RunnerCallError('refused', 'no handler', 'CHANNEL_NOT_FOUND'), new RunnerCallError('refused', 'not offered', 'NOT_OFFERED_IN_CLOUD'), new RunnerCallError('timeout', 'slow'), new RunnerCallError('runner_error', 'unknown_repository: No such repository.', 'HANDLER_ERROR')]) {
      runner.onCall('codeReading:again', () => {
        throw error
      })
      const res = await read(p, P.projectAdmin, { repositoryId: p.repositories[0] })
      expect([res.status, res.body]).toEqual([202, { state: 'running' }])
    }
  })

  test('refusals: a repository of another project or none at all, one that was taken away, a project without code, no room, no runners', async () => {
    const [p, q] = [await running(), await project()]
    for (const repositoryId of [q.repositories[0], crypto.randomUUID()]) expect((await read(p, P.projectAdmin, { repositoryId })).status).toBe(404)
    w.clock.now += 121_000
    for (const body of [{ repositoryId: 'x' }, { repositoryId: null }, { every: true }, []]) expect((await read(p, P.projectAdmin, body)).status).toBe(400)
    w.clock.now += 121_000
    await w.t.admin`update repositories set removed_at = now() where id = ${p.repositories[0]}`
    const removed = await read(p, P.projectAdmin, { repositoryId: p.repositories[0] })
    expect([removed.status, removed.body.error.details]).toEqual([409, { reason: 'repository_removed' }])
    expect(again()).toHaveLength(0)
    const empty = await read(await project({ connect: false }))
    expect([empty.status, empty.body.error.details]).toEqual([409, { reason: 'no_repository' }])
    const full = await read(q, P.projectAdmin, {}, other({ maxRunning: 0 }))
    expect([full.status, full.body.error.code]).toEqual([402, 'quota_exceeded'])
    const none = await read(q, P.projectAdmin, {}, other({ provider: null }))
    expect([none.status, none.body.error.details.reason]).toEqual([503, 'runner_provider_not_configured'])
    expect(inShort(await shown(q))[0]).toEqual(['not_indexed', 'question', null, null, false])
  })

  test('six a minute for each person', async () => {
    const p = await running()
    w.clock.now += 121_000
    const all: number[] = []
    for (let i = 0; i < 7; i++) all.push((await read(p, P.projectAdmin, { repositoryId: p.repositories[0] })).status)
    expect(all).toEqual([202, 202, 202, 202, 202, 202, 429])
    expect((await read(p, P.owner)).status).toBe(202)
  })

  test('where the agent reads only what a person can open on the host, the machine of that person\'s repositories starts, not the project\'s', async () => {
    const p = await project()
    await w.t.admin`update repositories set private = false where id = ${p.repositories[0]}`
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${A}, true, ${P.owner.userId}, now())
      on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const list = await shown(p, P.projectAdmin)
      expect(list.repositories.map((r) => [r.state, r.reason, r.waits])).toEqual([['not_indexed', null, 'question'], ['not_read', 'not_linked', null]])
      expect((await read(p)).body).toEqual({ state: 'starting' })
      expect(await workspaceOf(p)).toBeNull()
      const made = (await w.t.admin`select w.id::text as id, w.spec_access_key as key, w.desired_state as desired, (select array_agg(repository_id::text) from workspace_repositories where workspace_id = w.id) as repositories from workspaces w where w.spec_project_id = ${p.id}`) as Array<{ id: string; key: string | null; desired: string; repositories: string[] }>
      expect(made).toEqual([{ id: expect.any(String), key: expect.any(String), desired: 'running', repositories: [p.repositories[0]] }])
      expect((await shown(p, P.projectAdmin)).repositories[0]).toMatchObject({ state: 'not_indexed', waits: 'turn' })
      // it runs: the same one is asked, and a stopped one is woken
      await setState(made[0]!.id, 'running')
      expect((await read(p, P.projectAdmin, { repositoryId: p.repositories[0] })).body).toEqual({ state: 'running' })
      expect(again().map((call) => call.target)).toEqual([{ orgId: A, workspaceId: made[0]!.id }])
      await setState(made[0]!.id, 'stopped', 'stopped')
      expect((await read(p)).body).toEqual({ state: 'starting' })
      expect((await w.t.admin`select desired_state from workspaces where spec_project_id = ${p.id}`).map((r: unknown) => (r as { desired_state: string }).desired_state)).toEqual(['running'])
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
  })
})
