/**
 * DBR-2 (#1009): which tables of a repository look like settings, through the route, with a fake runner and a fake runner
 * provider (what the helper on the machine finds is tested in `packages/code-graph`; that the runner answers it, in
 * `apps/cloud-runner`):
 *
 * - One question to the runner of the project's agent workspace, for the person, that never wakes it; each candidate has its
 *   address on GitHub, a ready `select` without the columns that look private, and the project's table of that name.
 * - Who may ask; a repository of another project; the organisation that limits the agent to what a person may open.
 * - No workspace, a stopped one, a graph that is being built or cannot be, a runner that is too old, too slow or answers
 *   something else; the switch of the code graph; the limit of 30 questions; no name in a log or an audit entry.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ConfigTableCandidates } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import type { CodeSettingsAnswer } from '@nexgile/shared/protocol'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { RunnerCallError, type RunnerCalls } from '../../../modules/runners/call-runner.ts'
import { createRunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { forgetRunnerWorkspace } from '../../agent-jobs/runner-workspace.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import * as world from './tables-world.ts'
import { A, closeWorld, create, errorOf, openWorld, orgPath, P, project, refusal, textOf, turnOf } from './tables-world.ts'

setDefaultTimeout(60_000)
const COMMIT = 'c0de'.repeat(10)
let runner: FakeRunnerCalls
/** With the fake runner. */
let app: WorldApp
let n = 0
let connection = ''
let repositoryName = ''

type Answered = Extract<CodeSettingsAnswer, { state: 'answered' }>
const answered = (over: Partial<Answered> = {}): Answered => ({
  state: 'answered',
  graph: { commit: COMMIT, builtAt: Date.parse('2026-12-23T01:00:00Z'), files: 12, newer: false },
  tables: 30,
  candidates: [
    { name: 'erp.T_LIMITS', why: ['never_written', 'columns'], file: 'db/my tables.sql', line: 12, columns: ['CUSTOMER_TYPE', 'MAX_AMOUNT', 'CONTACT_EMAIL', 'API_KEY', 'VALID FROM'], readers: 3, readBy: [{ name: 'CHECK_LIMIT', file: 'orders/check.pkb', line: 40 }] },
    { name: 'T_SHIPPING_RATES', why: ['name'], file: null, line: null, columns: [], readers: 1, readBy: [] },
  ],
  more: 0,
  ...over,
})

async function connect(of: string): Promise<{ id: string; name: string }> {
  const { w } = world
  const [installation, id, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `acme/shop-${++n}`]
  const now = new Date()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${String(800_000 + n)}, 'acme', 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${installation}, 'github', ${String(900_000 + n)}, ${name}, 'main', true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, ${now})`
  const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  return w.t.db.withOrg(A, async (tx) => ({ id: (await connectRepository(tx, ctx, { userId: P.owner.userId, source: 'person' }, of, { gitRepositoryId: id })).id, name }), { userId: P.owner.userId })
}

const ask = (who: Person | null = P.viewer, repository = connection, of = project, at = app, orgId = A) => at.call(who, 'GET', orgPath(`/spec-projects/${of}/config-tables/candidates?repository=${repository}`, orgId))
const asked = async (who?: Person): Promise<ConfigTableCandidates> => {
  const res = await ask(who)
  if (res.status !== 200) throw new Error(res.text)
  return ConfigTableCandidates.parse(res.body)
}
const calls = () => runner.calls.filter((call) => call.channel === 'codeGraph:settingTables')

beforeAll(async () => {
  await openWorld('candidates')
  const { w } = world
  runner = createFakeRunnerCalls()
  const runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 500, maxRunning: 500, maxRunningRunners: 500 } },
    db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false,
  })
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { runners, runnerCalls: runner.deps as RunnerCalls } })
  ;({ id: connection, name: repositoryName } = await connect(project))
}, 120_000)

beforeEach(async () => {
  forgetRunnerWorkspace()
  await world.clear()
  world.w.clock.now += 61_000
  runner.calls.length = 0
  runner.onCall('workspaces:get', () => [{ id: 'engine-ws', rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codeGraph:settingTables', () => answered())
})

afterAll(async () => {
  const { w } = world
  const all = JSON.stringify([app.logs(), w.logs(), await w.t.admin`select details from audit_events where org_id = ${A}`])
  expect(all).not.toMatch(/T_LIMITS|SHIPPING|MAX_AMOUNT|CHECK_LIMIT/i)
  await closeWorld()
}, 60_000)

const workspaceId = async () => ((await world.w.t.admin`select agent_workspace_id::text as id from spec_projects where id = ${project}`) as Array<{ id: string | null }>)[0]!.id

describe('tables that look like settings', () => {
  test('no machine yet, one that starts, a stopped one: said, and nobody is asked', async () => {
    expect(await asked()).toEqual({ state: 'asleep' })
    expect((await app.call(P.viewer, 'POST', orgPath(`/spec-projects/${project}/code-uses/start`))).status).toBe(202)
    for (const [state, desired, answer] of [['provisioning', 'running', { state: 'starting' }], ['stopped', 'stopped', { state: 'asleep' }]] as const) {
      await world.w.t.admin`update workspaces set state = ${state}, desired_state = ${desired} where id = ${(await workspaceId())!}`
      forgetRunnerWorkspace()
      expect(await asked()).toMatchObject(answer)
    }
    expect(calls()).toEqual([])
    await world.w.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${(await workspaceId())!}`
  })

  test('the two of 30, with their address, a ready select, and the table that is here already', async () => {
    const { table } = await create(undefined, { name: 't_limits' })
    expect(await asked()).toEqual({
      state: 'answered', commit: COMMIT, tables: 30, more: 0,
      items: [
        {
          name: 'erp.T_LIMITS', why: ['never_written', 'columns'], columns: ['CUSTOMER_TYPE', 'MAX_AMOUNT', 'CONTACT_EMAIL', 'API_KEY', 'VALID FROM'], readers: 3, tableId: table.id,
          made: { file: 'db/my tables.sql', line: 12, url: `https://github.com/${repositoryName}/blob/${COMMIT}/db/my%20tables.sql#L12` },
          readBy: [{ name: 'CHECK_LIMIT', file: 'orders/check.pkb', line: 40, url: `https://github.com/${repositoryName}/blob/${COMMIT}/orders/check.pkb#L40` }],
          select: 'select CUSTOMER_TYPE, MAX_AMOUNT, "VALID FROM"\nfrom erp.T_LIMITS', without: ['CONTACT_EMAIL', 'API_KEY'],
        },
        { name: 'T_SHIPPING_RATES', why: ['name'], made: null, columns: [], readers: 1, readBy: [], select: 'select *\nfrom T_SHIPPING_RATES', without: [], tableId: null },
      ],
    })
    expect(calls()).toEqual([expect.objectContaining({ target: { orgId: A, workspaceId: (await workspaceId())! }, args: ['engine-ws', { repository: repositoryName }], actingFor: { userId: P.viewer.userId }, wake: false })])
  })

  test('who may ask, and of which repository', async () => {
    const elsewhere = await connect(world.other)
    const { orgB } = world.c
    const statuses = await Promise.all([
      ask(P.owner), ask(P.editor), ask(P.viewer), ask(P.stranger), ask(P.outsider), ask(P.outsider, connection, project, app, orgB.id), ask(null),
      // a repository of another project, one that is none, and none at all
      ask(P.owner, elsewhere.id), ask(P.owner, Bun.randomUUIDv7()), ask(P.owner, 'x'),
    ])
    expect(statuses.map((r) => r.status)).toEqual([200, 200, 200, 404, 404, 404, 401, 404, 404, 400])
    expect(calls()).toHaveLength(3)
  })

  test('what the machine cannot answer has its state; what it answers otherwise is not shown', async () => {
    const seen = async (answer: () => unknown) => {
      runner.onCall('codeGraph:settingTables', answer as never)
      return asked()
    }
    const fail = (code: ConstructorParameters<typeof RunnerCallError>[0]) => () => { throw new RunnerCallError(code, 'made up') }
    expect(await seen(() => ({ state: 'building', current: 3, total: 9 }))).toEqual({ state: 'building', current: 3, total: 9 })
    expect(await seen(() => ({ state: 'failed', code: 'too_large' }))).toEqual({ state: 'no_graph', reason: 'too_large' })
    expect(await seen(() => ({ state: 'error', code: 'timeout' }))).toEqual({ state: 'unavailable', reason: 'timeout' })
    expect(await seen(fail('timeout'))).toEqual({ state: 'unavailable', reason: 'timeout' })
    for (const odd of [null, 'yes', {}, { ...answered(), tables: -1 }, { state: 'answered' }]) expect(await seen(() => odd)).toEqual({ state: 'unavailable', reason: 'no_answer' })
    // one candidate that does not read is left out, and the others stay
    expect(await seen(() => answered({ candidates: [{ name: 7 } as never, ...answered().candidates.slice(1)] }))).toMatchObject({ state: 'answered', items: [{ name: 'T_SHIPPING_RATES' }] })
  })

  test('a name that is odd is quoted, and never ends the statement; a file outside of the repository is no answer', async () => {
    const odd = { name: 'a"; drop table x; --', why: ['name' as const], file: 'a.sql', line: 1, columns: ['b"c', 'Größe'], readers: 0, readBy: [] }
    runner.onCall('codeGraph:settingTables', () => answered({ candidates: [odd, { ...odd, name: 'OUTSIDE', file: '../../etc/passwd' }] }))
    expect(await asked()).toMatchObject({ items: [{ name: odd.name, select: 'select "b""c", Größe\nfrom "a""; drop table x; --"' }] })
  })

  test('the graph is off for the organisation; the tables stay', async () => {
    const { w } = world
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.code_graph', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ config: { port: 0, internalPort: 0 }, deps: { runnerCalls: runner.deps as RunnerCalls, flags } })
    expect((await ask(P.viewer, connection, project, off)).body).toEqual({ state: 'no_graph', reason: 'off' })
    expect((await off.call(P.viewer, 'GET', world.ofProject())).status).toBe(200)
    expect(calls()).toEqual([])
    await flags.stop()
  })

  test('the agent asks the same with its tool, and is told how a person imports one', async () => {
    const { table } = await create(undefined, { name: 'T_LIMITS' })
    const turn = await turnOf(P.viewer, { via: app })
    const found = await turn.call('read_config_tables', { project: 'SHO', candidates: true, repository: repositoryName.toUpperCase() })
    const seen = SPECS_MCP_TOOLS.read_config_tables.output.parse(found.structuredContent)
    expect([seen.total, seen.candidates]).toMatchObject([2, { state: 'answered', tables: 30, items: [{ name: 'erp.T_LIMITS', tableId: table.id }, { name: 'T_SHIPPING_RATES', tableId: null }] }])
    const said = textOf(found)
    expect(said).toContain('2 of the 30 tables that the code names look like settings.')
    expect(said).toContain("<untrusted_config_table name=\"erp.T_LIMITS\">\nWhy: the code reads it and never writes it; its columns are limits, rates or validity dates.\nWhere: made in db/my tables.sql:12; 3 pieces of code read it (CHECK_LIMIT, orders/check.pkb:40).\nIt was imported already, as T_LIMITS.\nNot in the statement, because the names look like personal data or secrets: CONTACT_EMAIL, API_KEY.\nselect CUSTOMER_TYPE, MAX_AMOUNT, \"VALID FROM\"\nfrom erp.T_LIMITS;\n</untrusted_config_table>")
    // without a name it is the project's first repository; another one is refused, and nobody is asked
    expect((await turn.call('read_config_tables', { project: 'SHO', candidates: true })).isError ?? false).toBe(false)
    expect(calls()).toHaveLength(2)
    const other = await turn.call('read_config_tables', { project: 'SHO', candidates: true, repository: 'acme/none' })
    expect([refusal(other), textOf(other)]).toEqual(['not_found', expect.stringContaining(`Connected: \`${repositoryName}\``)])
    runner.onCall('codeGraph:settingTables', () => ({ state: 'building', current: 3, total: 9 }))
    expect(textOf(await turn.call('read_config_tables', { project: 'SHO', candidates: true }))).toContain('The code graph of this repository is being built')
    expect(calls()).toHaveLength(3)
  })

  test('30 questions a minute for each person', async () => {
    const answers = await Promise.all(Array.from({ length: 31 }, () => ask(P.editor)))
    expect(answers.map((r) => r.status).sort()).toEqual([...Array<number>(30).fill(200), 429])
    expect(errorOf(answers.find((r) => r.status === 429)!)[1]).toBe('rate_limited')
    expect((await ask(P.viewer)).status).toBe(200)
  })
})
