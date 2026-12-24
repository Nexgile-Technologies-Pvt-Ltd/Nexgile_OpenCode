/** DBR-8 (#1019): what the integration tests of unused code share: the project of the configuration tables' tests with a repository, and a fake runner that answers from the made-up system. */
import { UnusedCode, UnusedCodeLooked, UsageList } from '@nexgile/platform-client'
import type { CodeUnusedAnswer } from '@nexgile/shared/protocol'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { RunnerCalls } from '../../../modules/runners/call-runner.ts'
import { createRunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { forgetRunnerWorkspace } from '../../agent-jobs/runner-workspace.ts'
import * as world from '../../config-tables/__tests__/tables-world.ts'
import { connectRepository, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { listFile } from './made-up-lists.ts'

const { P, orgPath, good } = world
export const COMMIT = 'c0de'.repeat(10)
export let runner: FakeRunnerCalls
/** With the fake runner. */
export let app: WorldApp
export let connection = ''
export let repositoryName = ''
let n = 0

export type Answered = Extract<CodeUnusedAnswer, { state: 'answered' }>
type Found = Answered['found'][number]
type Startable = Answered['startable'][number]
const found = (name: string, file: string, over: Partial<Found> = {}): Found => ({ name, what: 'program', sort: 'program', in: null, file, line: 2, lines: 40, why: 'nothing_uses', by: null, whole: true, ...over })
const startable = (name: string, file: string, over: Partial<Startable> = {}): Startable => ({ name, what: 'program', sort: 'program', in: null, file, line: 2, used: true, runs: null, ...over })

/** What the code graph finds in the made-up system of `packages/code-graph` (`unused-system.ts`), and a program that runs once a year. */
export const answered = (over: Partial<Answered> = {}): Answered => ({
  state: 'answered',
  graph: { commit: COMMIT, builtAt: Date.parse('2026-12-23T01:00:00Z'), files: 24, newer: false },
  found: [
    found('neverWired', 'api/orders.ts', { what: 'function', sort: null, lines: 3, why: 'open_unused', whole: false }),
    found('OLDPROG', 'cobol/OLDPROG.cbl'),
    found('YEAREND', 'cobol/YEAREND.cbl'),
    found('CLEAN_UP', 'db/clean_up.sql', { what: 'procedure', sort: 'routine', lines: 5, why: 'only_unused', by: 'NEVER_CALLED' }),
    found('NEVER_CALLED', 'db/old_api.pkb', { what: 'procedure', sort: 'routine', in: 'OLD_API', lines: 4, whole: false }),
  ],
  foundTotal: 5,
  named: [
    { name: 'CALLED_BY_NAME', what: 'procedure', sort: 'routine', in: 'OLD_API', file: 'db/old_api.pkb', line: 9, at: { file: 'db/job_table.sql', line: 1 } },
    // A file that is kept by the name of something in it: the place says which name stands there (#1293)
    { name: 'check-embed.mjs', what: 'file', sort: null, in: null, file: 'tools/check-embed.mjs', line: 1, at: { file: 'deploy/role.yaml', line: 1, name: 'create' } },
  ],
  namedTotal: 2,
  startable: [
    startable('GET /orders/:id', 'api/server.ts', { what: 'route', sort: 'route', used: false, runs: { name: 'showOrder', file: 'api/orders.ts', line: 1 } }),
    startable('POST /reports/old', 'api/server.ts', { what: 'route', sort: 'route', line: 5, used: false, runs: { name: 'oldReport', file: 'api/orders.ts', line: 2 } }),
    startable('PAYROLL', 'cobol/PAYROLL.cbl'),
    startable('RUN_JOBS', 'db/old_api.pkb', { what: 'procedure', sort: 'routine', in: 'OLD_API', line: 20 }),
  ],
  startableTotal: 4,
  files: 24,
  cut: false,
  ...over,
})

export async function connect(of: string): Promise<{ id: string; name: string; gitId: string }> {
  const { w, A } = world
  const [installation, gitId, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `acme/shop-${++n}`]
  const now = new Date()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${String(810_000 + n)}, 'acme', 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${gitId}, ${A}, ${installation}, 'github', ${String(910_000 + n)}, ${name}, 'main', true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, ${now})`
  const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  return w.t.db.withOrg(A, async (tx) => ({ id: (await connectRepository(tx, ctx, { userId: P.owner.userId, source: 'person' }, of, { gitRepositoryId: gitId })).id, name, gitId }), { userId: P.owner.userId })
}

/** `running`: the project's agent machine runs. */
export async function openUnusedWorld(name: string): Promise<void> {
  await world.openWorld(name)
  const { w } = world
  runner = createFakeRunnerCalls()
  const runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 500, maxRunning: 500, maxRunningRunners: 500 } },
    db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false,
  })
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { runners, runnerCalls: runner.deps as RunnerCalls } })
  ;({ id: connection, name: repositoryName } = await connect(world.project))
}

export const machine = async () => ((await world.w.t.admin`select agent_workspace_id::text as id from spec_projects where id = ${world.project}`) as Array<{ id: string | null }>)[0]!.id
export async function startMachine(): Promise<void> {
  good(await app.call(P.viewer, 'POST', orgPath(`/spec-projects/${world.project}/code-uses/start`)), 202)
  await world.w.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${(await machine())!}`
}

export async function clearUnused(): Promise<void> {
  forgetRunnerWorkspace()
  await world.clear()
  await world.w.t.admin`delete from usage_lists`
  await world.w.t.admin`delete from unused_code_looks`
  await world.w.t.admin`delete from unused_code_kept`
  world.w.clock.now += 61_000
  runner.calls.length = 0
  runner.onCall('workspaces:get', () => [{ id: 'engine-ws', rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codeGraph:unused', () => answered())
}

export const unusedPath = (rest = '', of = world.project, orgId = world.A) => orgPath(`/spec-projects/${of}/unused-code${rest}`, orgId)
export const look = (who: Person | null = P.editor, repository = connection) => app.call(who, 'POST', unusedPath('/look'), { repository })
export const looked = async (who?: Person) => UnusedCodeLooked.parse(good(await look(who)).body)
export const page = async (query = '', who: Person = P.viewer) => UnusedCode.parse(good(await app.call(who, 'GET', unusedPath(query))).body)
export const keep = (who: Person, of: { file: string; name: string; in?: string | null; kept?: boolean }) => app.call(who, 'PUT', unusedPath('/kept'), { repository: connection, in: null, kept: true, ...of })

/** The last thirteen months by the test's clock. */
export const YEAR = () => ({ from: `${Number(world.day().slice(0, 4)) - 2}-01-01`, to: world.day(-1) })
export const listBody = (content: string, over: Record<string, unknown> = {}) => ({ file: listFile(content), name: 'Mainframe, production', kind: 'programs', ...YEAR(), ...over })
export const importList = (who: Person | null, content: string, over: Record<string, unknown> = {}) => app.call(who, 'POST', unusedPath('/lists'), listBody(content, over))
export const imported = async (content: string, over: Record<string, unknown> = {}) => UsageList.parse(good(await importList(P.editor, content, over), 201).body)
