/**
 * DBR-4.1 on PostgreSQL with a fake runner and a fake runner provider: `specs.codeUses.get` and `specs.codeUses.start`.
 *
 * - A question goes to the runner of the project's agent workspace once, for the person, and never wakes it; the answer has
 *   each file's address at the graph's commit on GitHub, on GitLab and in an imported database.
 * - Every project role may ask; a person without a role, another organisation's person and one who is signed out may not. A
 *   repository of another project is not found. Where the organisation limits the agent to what a person can open on the
 *   Git host, the repository's code is refused to a person who cannot.
 * - No workspace, a stopped one, one that starts, that failed, that lacks the repository; a graph that is being built or
 *   that cannot be; a runner that is too old, too slow, gone, or answers something else.
 * - `start` makes the workspace or wakes it, with its audit row, and refuses what the runners module refuses.
 * - The kill switch, the limit of 30 questions, names that are odd, and that no name reaches a log line or an audit row.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CODE_USES_LIMITS, CodeUsesAnswer } from '@nexgile/platform-client'
import { CODE_USE_KINDS, CODE_USES_LIMITS as RUNNER_LIMITS, type CodeUsesAnswer as RunnerAnswer, type CodeUsesRequest } from '@nexgile/shared/protocol'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { importExport } from '../../../../test/helpers/code-imports.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { RunnerCallError, type RunnerCalls } from '../../../modules/runners/call-runner.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { forgetRunnerWorkspace } from '../../agent-jobs/runner-workspace.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { USES_TIMEOUT_MS } from '../routes.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-uses'
const COMMIT = 'c0de'.repeat(10)
/** Names of the asked code: never in a log line or an audit row. */
const SECRET = 'EMPLOYEES_SALARY_SECRET'

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let runners: RunnerServices
let runner: FakeRunnerCalls
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const apps: WorldApp[] = []
let n = 0

interface Project {
  id: string
  /** `acme/<tag>` and `acme/sub/<tag>`. */
  tag: string
  /** Connection ids. */
  hub: string
  lab: string
  hubRepository: string
  labRepository: string
}

const answered = (o: Partial<Extract<RunnerAnswer, { state: 'answered' }>> = {}): RunnerAnswer => ({
  state: 'answered',
  graph: { commit: COMMIT, builtAt: Date.parse('2026-12-23T01:00:00Z'), files: 12, newer: false },
  name: SECRET,
  target: { match: 'db/tables.sql:3', name: SECRET, what: 'table', file: 'db/tables.sql', line: 3, in: null, places: 1 },
  column: null,
  matches: [],
  matchesTotal: 1,
  similar: [],
  uses: [
    { name: 'RAISE_SALARY', what: 'procedure', file: 'hr/payroll api.pkb', line: 14, how: 'writes', steps: 1, through: null, in: 'PAYROLL_API', test: false },
    { name: 'STEP010', what: 'step', file: 'jcl/NIGHT.jcl', line: 5, how: 'runs', steps: 2, through: 'PAYRUN', in: null, test: false },
  ],
  total: 2,
  counts: { writes: 1, reads: 0, calls: 0, runs: 1, uses: 0 },
  inTests: 0,
  more: false,
  maybe: { uses: [], total: 0 },
  ...o,
})

async function repository(provider: 'github' | 'gitlab', fullName: string, orgId = A): Promise<string> {
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  const external = String(700_000 + ++n)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${orgId}, ${provider}, ${external}, ${fullName.split('/')[0]!}, 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  const url = `https://${provider}.com/${fullName}`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${installation}, ${provider}, ${external}, ${fullName}, 'main', true, ${url}, ${`${url}.git`}, ${now})`
  return id
}

async function project(o: { connect?: boolean } = {}): Promise<Project> {
  const tag = `u${++n}`
  const hubRepository = await repository('github', `acme/${tag}`)
  const labRepository = await repository('gitlab', `acme/sub/${tag}`)
  return w.t.db.withOrg(A, async (tx) => {
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const p = await createProject(tx, sctx, owner, { name: 'Uses', key: tag.toUpperCase(), description: 'DBR-4', visibility: 'private' })
    for (const role of ['editor', 'viewer'] as const) await putMember(tx, sctx, owner, p.id, P[role].userId, role)
    const out = { id: p.id, tag, hub: '', lab: '', hubRepository, labRepository }
    if (o.connect === false) return out
    out.hub = (await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: hubRepository })).id
    out.lab = (await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: labRepository })).id
    return out
  })
}

const uses = (p: Project, query: Record<string, string> = {}, who: Person | null = P.viewer, app: WorldApp = w, orgId = A) =>
  app.call(who, 'GET', `/api/v1/orgs/${orgId}/spec-projects/${p.id}/code-uses?${new URLSearchParams({ repository: p.hub, symbol: SECRET, ...query })}`)
const start = (p: Project, who: Person | null = P.viewer, app: WorldApp = w, orgId = A) => app.call(who, 'POST', `/api/v1/orgs/${orgId}/spec-projects/${p.id}/code-uses/start`)

const workspaceOf = async (p: Project) =>
  ((await w.t.admin`select agent_workspace_id::text as id from spec_projects where id = ${p.id}`) as Array<{ id: string | null }>)[0]!.id
const setState = (id: string, state: string, desired = 'running') => w.t.admin`update workspaces set state = ${state}, desired_state = ${desired} where id = ${id}`

/** A project whose agent workspace runs with its repositories. */
async function running(): Promise<Project & { workspaceId: string }> {
  const p = await project()
  expect((await start(p)).status).toBe(202)
  const workspaceId = (await workspaceOf(p))!
  await setState(workspaceId, 'running')
  return { ...p, workspaceId }
}

/** An app of the world with the fake runner and other flags or runner limits. */
async function other(o: { off?: string; services?: RunnerServices } = {}): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(o.off ? [[o.off, { enabled: false }]] : [])), logger: w.deps.logger })
  await flags.start()
  const app = w.app({ deps: { runnerCalls: runner.deps as RunnerCalls, runners: o.services ?? runners, ...(o.off ? { flags } : {}) } })
  apps.push(app)
  return app
}

const services = (o: { maxRunning?: number; provider?: FakeRunnerProvider | null } = {}) =>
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

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'uses')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(`uses-stranger-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  runners = services()
  w.deps.runners = runners
  runner = createFakeRunnerCalls()
  w.deps.runnerCalls = runner.deps as RunnerCalls
}, 120_000)

beforeEach(() => {
  forgetRunnerWorkspace()
  // each test has its own minute of questions
  w.clock.now += 61_000
  runner.calls.length = 0
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codeGraph:uses', () => answered())
})

afterAll(async () => {
  const lines = [w, ...apps].flatMap((app) => app.logs()).map((e) => JSON.stringify(e)).join('\n')
  expect(lines).not.toMatch(new RegExp(`${SECRET}|RAISE_SALARY|payroll`, 'i'))
  const audit = (await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>
  expect(audit.map((r) => r.t).join('\n')).not.toMatch(new RegExp(`${SECRET}|RAISE_SALARY`, 'i'))
  await w?.close()
}, 60_000)

const usesCalls = () => runner.calls.filter((call) => call.channel === 'codeGraph:uses')

describe('an answer', () => {
  test('one question to the runner of the project, for the person, without waking it', async () => {
    const p = await running()
    const res = await uses(p)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(usesCalls()).toEqual([
      expect.objectContaining({
        target: { orgId: A, workspaceId: p.workspaceId },
        service: 'code-index',
        args: [ENGINE_WS, { repository: `acme/${p.tag}`, symbol: SECRET, tests: true, limit: 200 }],
        actingFor: { userId: P.viewer.userId },
        wake: false,
        timeoutMs: USES_TIMEOUT_MS,
      }),
    ])
    expect(runner.calls.every((call) => !call.wake)).toBe(true)
    expect(CodeUsesAnswer.parse(res.body)).toEqual(res.body)
    expect(res.body).toMatchObject({ state: 'answered', graph: { commit: COMMIT, builtAt: '2026-12-23T01:00:00.000Z', files: 12, newer: false }, total: 2, more: false })
    expect(res.body.target).toMatchObject({ name: SECRET, uses: null, url: `https://github.com/acme/${p.tag}/blob/${COMMIT}/db/tables.sql#L3` })
    expect(res.body.uses.map((u: { url: string }) => u.url)).toEqual([
      `https://github.com/acme/${p.tag}/blob/${COMMIT}/hr/payroll%20api.pkb#L14`,
      `https://github.com/acme/${p.tag}/blob/${COMMIT}/jcl/NIGHT.jcl#L5`,
    ])
  })

  test('what may use it is apart, with its addresses; a runner of before does not say it', async () => {
    const p = await running()
    const call = { name: 'pay', what: 'method', file: 'web/pay.py', line: 7, how: 'calls' as const, steps: 1, through: null, in: 'Pay', test: false }
    runner.onCall('codeGraph:uses', () => answered({ maybe: { uses: [call, { ...call, file: '../outside.py' }], total: 73 } }))
    const res = await uses(p)
    expect(CodeUsesAnswer.parse(res.body)).toEqual(res.body)
    expect(res.body.maybe).toEqual({ uses: [{ ...call, url: `https://github.com/acme/${p.tag}/blob/${COMMIT}/web/pay.py#L7` }], total: 73 })
    expect(res.body.total).toBe(2)
    const { maybe: _, ...before } = answered() as Extract<RunnerAnswer, { state: 'answered' }>
    runner.onCall('codeGraph:uses', () => before)
    expect((await uses(p)).body.maybe).toEqual({ uses: [], total: 0 })
  })

  test('every part of the question reaches the runner', async () => {
    const p = await running()
    await uses(p, { repository: p.lab, match: 'db/tables.sql:3', column: 'SALARY', steps: '5', tests: 'false', kind: 'reads', offset: '200' })
    expect(usesCalls()[0]!.args[1]).toEqual({ repository: `acme/sub/${p.tag}`, symbol: SECRET, match: 'db/tables.sql:3', column: 'SALARY', steps: 5, tests: false, kind: 'reads', offset: 200, limit: 200 } satisfies CodeUsesRequest)
  })

  test('a file opens on GitLab, and in the web app for an imported database', async () => {
    const p = await running()
    expect((await uses(p, { repository: p.lab })).body.uses[1].url).toBe(`https://gitlab.com/acme/sub/${p.tag}/-/blob/${COMMIT}/jcl/NIGHT.jcl#L5`)
    const made = await importExport(w.deps, { orgId: A, projectId: p.id, userId: P.owner.userId })
    const [connection] = (await w.t.admin`
      select c.id::text as id from spec_project_repositories c join repositories r on r.id = c.git_repository_id where c.project_id = ${p.id} and r.provider = 'import'`) as Array<{ id: string }>
    // it was connected after the workspace was made
    expect((await uses(p, { repository: connection!.id })).body).toEqual({ state: 'not_fetched' })
    expect((await start(p)).body).toEqual({ state: 'running' })
    const url = new URL((await uses(p, { repository: connection!.id })).body.uses[1].url)
    expect(url.pathname).toMatch(new RegExp(`/database/${made.importId}$`))
    expect(url.searchParams.get('file')).toBe('jcl/NIGHT.jcl')
  })

  test('a push the runner has not read makes the graph older than the code', async () => {
    const p = await running()
    await w.t.admin`update workspace_repositories set index_pending_commit = ${'ab'.repeat(20)}, index_pending_pushes = 1 where workspace_id = ${p.workspaceId} and repository_id = ${p.hubRepository}`
    expect((await uses(p)).body.graph.newer).toBe(true)
    expect((await uses(p, { repository: p.lab })).body.graph.newer).toBe(false)
    // it caught up at its start, and nobody has asked for its status since
    await w.t.admin`update workspace_repositories set index_pending_commit = ${COMMIT}, index_pending_pushes = 1 where workspace_id = ${p.workspaceId} and repository_id = ${p.hubRepository}`
    expect((await uses(p)).body.graph.newer).toBe(false)
  })

  test('what a runner may answer is checked: other fields, paths out of the repository and long names', async () => {
    const p = await running()
    const use = { name: 'A', what: 'procedure', file: 'a.sql', line: 1, how: 'reads', steps: 1, through: null, in: null, test: false }
    runner.onCall('codeGraph:uses', () => ({
      ...answered(),
      graph: { commit: 'main; rm', builtAt: 1, files: 1, newer: false, root: '/data/workspace' },
      source: 'select * from salary',
      uses: [use, { ...use, file: '../../other/repo.sql' }, { ...use, file: '/etc/passwd' }, { ...use, how: 'deletes' }, { ...use, name: 'x'.repeat(5_000), source: 'body' }, null],
    }))
    const res = await uses(p)
    expect(res.status).toBe(200)
    expect(res.text).not.toMatch(/select \*|passwd|other\/repo|\/data\/workspace|"source"|rm/)
    expect(res.body.graph.commit).toBeNull()
    expect(res.body.uses.map((u: { name: string }) => u.name.length)).toEqual([1, CODE_USES_LIMITS.nameChars])
    // without a commit the file opens on the default branch
    expect(res.body.uses[0].url).toBe(`https://github.com/acme/${p.tag}/blob/main/a.sql#L1`)
    for (const raw of [null, 'text', {}, { state: 'answered' }, { state: 'other' }]) {
      runner.onCall('codeGraph:uses', () => raw)
      expect((await uses(p)).body).toEqual({ state: 'unavailable', reason: 'no_answer' })
    }
  })

  test('the limits and kinds are the ones of the runner', () => {
    const { defaultSteps: _, ...shared } = RUNNER_LIMITS
    expect(CODE_USES_LIMITS).toMatchObject(shared)
    expect(Object.keys(answered().state === 'answered' ? (answered() as { counts: object }).counts : {})).toEqual([...CODE_USE_KINDS])
  })
})

describe('who may ask', () => {
  test('every role of the project; a person without one, another organisation and nobody get 404 and 401', async () => {
    const p = await running()
    for (const who of [P.owner, P.editor, P.viewer]) expect((await uses(p, {}, who)).body.state).toBe('answered')
    const before = usesCalls().length
    for (const [who, status, orgId] of [[P.stranger, 404, A], [P.outsider, 404, A], [P.outsider, 404, c.orgB.id], [null, 401, A]] as const) {
      expect((await uses(p, {}, who as Person, w, orgId)).status).toBe(status)
      expect((await start(p, who as Person, w, orgId)).status).toBe(status)
    }
    expect(usesCalls()).toHaveLength(before)
  })

  test('a repository of another project, or one that is not there, is not found', async () => {
    const [p, q] = [await running(), await project()]
    for (const repository of [q.hub, crypto.randomUUID(), p.hubRepository]) {
      const res = await uses(p, { repository })
      expect([res.status, res.body.error?.code]).toEqual([404, 'not_found'])
    }
    expect(usesCalls()).toHaveLength(0)
  })

  test('where the agent reads only what a person can open on the host, their question is refused', async () => {
    const p = await running()
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${A}, true, ${P.owner.userId}, now())
      on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const res = await uses(p)
      expect([res.status, res.body.error.code, res.body.error.details]).toEqual([403, 'forbidden', { reason: 'repository_not_read', why: 'not_linked' }])
      expect((await uses(p, { repository: p.lab })).body.error.details.why).toBe('not_github')
      await w.t.admin`update repositories set private = false where id = ${p.hubRepository}`
      expect((await uses(p)).body.state).toBe('answered')
      expect(usesCalls()).toHaveLength(1)
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
  })

  test('a repository that was taken away from the organisation', async () => {
    const p = await running()
    await w.t.admin`update repositories set removed_at = now() where id = ${p.hubRepository}`
    const res = await uses(p)
    expect([res.status, res.body.error.details]).toEqual([409, { reason: 'repository_removed' }])
  })
})

describe('no answer yet', () => {
  test('no machine, a stopped one, one that starts, one that failed: the runner is not asked and nothing starts', async () => {
    const p = await project()
    expect((await uses(p)).body).toEqual({ state: 'asleep' })
    expect(await workspaceOf(p)).toBeNull()
    await start(p)
    const id = (await workspaceOf(p))!
    for (const [state, desired, answer] of [
      ['pending', 'running', { state: 'starting' }],
      ['starting', 'running', { state: 'starting' }],
      ['stopped', 'stopped', { state: 'asleep' }],
      ['stopping', 'stopped', { state: 'asleep' }],
      // idle for long enough: asked to stop, still running
      ['running', 'stopped', { state: 'asleep' }],
      ['failed', 'running', { state: 'unavailable', reason: 'start_failed' }],
      ['deleted', 'deleted', { state: 'asleep' }],
    ] as const) {
      await setState(id, state, desired)
      expect((await uses(p)).body).toEqual(answer)
      const [row] = (await w.t.admin`select state, desired_state from workspaces where id = ${id}`) as Array<{ state: string; desired_state: string }>
      expect(row).toEqual({ state, desired_state: desired })
    }
    expect(runner.calls).toHaveLength(0)
  })

  test('the graph is being built, or there is none', async () => {
    const p = await running()
    for (const [raw, answer] of [
      [{ state: 'building', phase: 'parsing', current: 30, total: 120 }, { state: 'building', current: 30, total: 120 }],
      [{ state: 'building', phase: 'resolving', current: 30, total: 70_153 }, { state: 'building', current: 0, total: 0 }],
      [{ state: 'failed', code: 'memory' }, { state: 'no_graph', reason: 'memory' }],
      [{ state: 'failed', code: 'off' }, { state: 'no_graph', reason: 'off' }],
      [{ state: 'failed', code: 'fetch_failed' }, { state: 'no_graph', reason: 'fetch_failed' }],
      [{ state: 'failed', code: 'a_newer_word' }, { state: 'no_graph', reason: 'engine_error' }],
      [{ state: 'error', code: 'timeout' }, { state: 'unavailable', reason: 'timeout' }],
      [{ state: 'error', code: 'engine_error' }, { state: 'unavailable', reason: 'no_answer' }],
    ]) {
      runner.onCall('codeGraph:uses', () => raw)
      expect((await uses(p)).body).toEqual(answer!)
    }
  })

  test('a runner that is too old, too slow, gone, or does not know the repository yet', async () => {
    const p = await running()
    for (const [error, answer] of [
      [new RunnerCallError('refused', 'no handler', 'CHANNEL_NOT_FOUND'), { state: 'unavailable', reason: 'old_version' }],
      [new RunnerCallError('refused', 'not offered', 'NOT_OFFERED_IN_CLOUD'), { state: 'unavailable', reason: 'old_version' }],
      [new RunnerCallError('refused', 'handshake', 'handshake_refused'), { state: 'unavailable', reason: 'no_answer' }],
      [new RunnerCallError('timeout', 'slow'), { state: 'unavailable', reason: 'timeout' }],
      [new RunnerCallError('workspace_unavailable', 'stopped a moment ago'), { state: 'starting' }],
      // the first clone of a big repository takes minutes, and the machine answers nobody until it is over
      [new RunnerCallError('disconnected', 'nothing listens yet', 'starting'), { state: 'starting' }],
      [new RunnerCallError('timeout', 'nothing listens yet', 'starting'), { state: 'starting' }],
      [new RunnerCallError('disconnected', 'lost'), { state: 'unavailable', reason: 'no_answer' }],
      [new RunnerCallError('runner_error', 'The runner answered codeGraph:uses with an error: unknown_repository: No such repository.', 'HANDLER_ERROR'), { state: 'starting' }],
    ] as const) {
      runner.onCall('codeGraph:uses', () => {
        throw error
      })
      expect((await uses(p)).body).toEqual(answer)
    }
  })

  test('the sixth repository of a project is not one the agent keeps open, until an admin chooses it', async () => {
    const p = await running()
    let sixth = ''
    for (let i = 0; i < 4; i++) {
      const id = await repository('github', `acme/more-${n}-${i}`)
      sixth = (await w.t.db.withOrg(A, (tx) => connectRepository(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { gitRepositoryId: id }))).id
    }
    expect((await uses(p, { repository: sixth })).body).toEqual({ state: 'unavailable', reason: 'too_many_repositories' })
    // RPO-5.1: the start gives the machine it too, to be opened by the agent, which makes no graph for people
    expect((await start(p)).status).toBe(202)
    const kinds = async () => ((await w.t.admin`select reading from workspace_repositories where workspace_id = ${p.workspaceId} order by position`) as Array<{ reading: boolean }>).map((r) => r.reading)
    expect(await kinds()).toEqual([false, false, false, false, false, true])
    await w.t.admin`update spec_project_repositories set agent_reads = 'kept_open' where id = ${sixth}`
    expect((await uses(p, { repository: sixth })).body).toEqual({ state: 'not_fetched' })
  })
})

describe('start', () => {
  const audits = async (id: string) => (await w.t.admin`select action, actor_type, actor_id, details from audit_events where target_id = ${id} order by id`) as Array<{ action: string; actor_type: string; actor_id: string; details: Record<string, unknown> }>

  test('makes the machine of a project that has none, owned by its owner, and only one for two people at once', async () => {
    const p = await project()
    const both = await Promise.all([start(p, P.viewer), start(p, P.editor)])
    expect(both.map((r) => [r.status, r.body])).toEqual([[202, { state: 'starting' }], [202, { state: 'starting' }]])
    const made = (await w.t.admin`select id::text as id, owner_user_id::text as owner, desired_state from workspaces where spec_project_id = ${p.id}`) as Array<{ id: string; owner: string; desired_state: string }>
    expect(made).toEqual([{ id: (await workspaceOf(p))!, owner: P.owner.userId, desired_state: 'running' }])
    expect((await uses(p)).body).toEqual({ state: 'starting' })
  })

  test('wakes a stopped one, with an entry that names the person; again changes nothing', async () => {
    const p = await running()
    await setState(p.workspaceId, 'stopped', 'stopped')
    expect((await start(p, P.viewer)).body).toEqual({ state: 'starting' })
    expect((await uses(p)).body).toEqual({ state: 'starting' })
    expect((await start(p, P.editor)).body).toEqual({ state: 'starting' })
    await setState(p.workspaceId, 'running')
    expect((await start(p, P.editor)).body).toEqual({ state: 'running' })
    expect((await audits(p.workspaceId)).filter((a) => a.action === 'workspace.started')).toEqual([expect.objectContaining({ actor_type: 'user', actor_id: P.viewer.userId, details: expect.objectContaining({ reason: 'platform_call', from_state: 'stopped' }) })])
  })

  test('makes another where the kept one was deleted', async () => {
    const p = await running()
    await setState(p.workspaceId, 'deleted', 'deleted')
    expect((await start(p)).status).toBe(202)
    expect(await workspaceOf(p)).not.toBe(p.workspaceId)
    expect((await uses(p)).body).toEqual({ state: 'starting' })
  })

  test('refusals: no repository, no room, no runners, no wakes', async () => {
    const empty = await project({ connect: false })
    expect((await start(empty)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'no_repository' } })
    const p = await running()
    await setState(p.workspaceId, 'stopped', 'stopped')
    const full = await start(p, P.viewer, await other({ services: services({ maxRunning: 0 }) }))
    expect([full.status, full.body.error.code, full.body.error.details.limitKey]).toEqual([402, 'quota_exceeded', 'runners.running.max'])
    const none = await start(p, P.viewer, await other({ services: services({ provider: null }) }))
    expect([none.status, none.body.error.details.reason]).toEqual([503, 'runner_provider_not_configured'])
    expect((await uses(p)).body).toEqual({ state: 'asleep' })
  })
})

describe('limits and the switch', () => {
  test('30 questions a minute for each person', async () => {
    const p = await project()
    const all = await Promise.all(Array.from({ length: 31 }, () => uses(p, {}, P.editor)))
    expect(all.map((r) => r.status).sort()).toEqual([...Array(30).fill(200), 429])
    expect((await uses(p, {}, P.viewer)).status).toBe(200)
  })

  test('off for the organisation: neither route answers, and no runner is asked', async () => {
    const p = await running()
    const app = await other({ off: 'cloud.code_graph' })
    for (const res of [await uses(p, {}, P.viewer, app), await start(p, P.viewer, app)]) {
      expect([res.status, res.body.error.code, res.body.error.details.flag]).toEqual([403, 'feature_disabled', 'cloud.code_graph'])
    }
    expect(runner.calls).toHaveLength(0)
  })

  test('questions that do not read are refused; odd names are asked as they are', async () => {
    const p = await running()
    const bad: Array<Record<string, string>> = [{ symbol: '' }, { symbol: '   ' }, { symbol: 'x'.repeat(301) }, { symbol: 'a\nb' }, { symbol: 'a\u0000b' }, { repository: 'x' }, { steps: '0' }, { steps: '6' }, { steps: 'two' }, { kind: 'deletes' }, { offset: '-1' }, { offset: '5001' }, { column: 'x'.repeat(129) }, { tests: 'maybe' }, { limit: '9999' }]
    for (const query of bad) expect([query, (await uses(p, query)).status]).toEqual([query, 400])
    expect(usesCalls()).toHaveLength(0)
    w.clock.now += 61_000
    for (const symbol of ['x'.repeat(300), 'Größe_Übersicht', '给与', '"Order Lines"', "O'Brien; drop table x", '👩‍💻', '../../etc/passwd', '%_*']) {
      expect([symbol, (await uses(p, { symbol })).status]).toEqual([symbol, 200])
    }
    expect(usesCalls().map((call) => (call.args[1] as CodeUsesRequest).symbol)).toContain("O'Brien; drop table x")
  })
})
