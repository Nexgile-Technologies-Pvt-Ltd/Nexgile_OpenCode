/**
 * EAS-5: the tab "Code" on PostgreSQL with a fake runner: what the machine of the project's agent finds, and what the page is told when it
 * cannot be asked. A search starts no machine.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { SearchCodePage } from '@nexgile/platform-client'
import { checkCodeReadingSearchRequest, type CodeReadingSearchRequest, type CodeReadingSearchResult } from '@nexgile/shared/protocol'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../../test/helpers/fake-runner-calls.ts'
import type { Person, WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import { RunnerCallError, type RunnerCalls } from '../../../../modules/runners/call-runner.ts'
import { connectRepository, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../../store.ts'
import { searchWorld, type SearchWorld } from './world.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-search'
const COMMIT = 'c0de'.repeat(10)

let s: SearchWorld
let runner: FakeRunnerCalls
let app: WorldApp
let sctx: SpecsContext
/** What the machine says. */
let found: (request: CodeReadingSearchRequest) => CodeReadingSearchResult
let n = 0

beforeAll(async () => {
  s = await searchWorld('evc')
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codeReading:search', (args) => found(checkCodeReadingSearchRequest(args[1])))
  app = await s.withFlags({ 'specs.full_depth': true, 'specs.search_all_code': true, 'specs.open_repository': true }, { runnerCalls: runner.deps as RunnerCalls })
  sctx = { audit: s.w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => s.w.clock.now }
}, 120_000)
beforeEach(() => {
  runner.calls.length = 0
  s.w.clock.now += 61_000
  found = () => { throw new Error('nobody asked for this') }
})
afterAll(() => s?.close())

/** A project with a repository on its running machine. */
async function withCode(o: { state?: string } = {}) {
  const p = await s.project(`Code ${++n}`)
  const now = new Date()
  const [installation, repositoryId, workspaceId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const fullName = `acme/search-${n}`
  await s.w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${s.A}, 'github', ${String(920_000 + n)}, 'acme', 'organization', 'selected', '{}'::jsonb, ${s.owner.userId}, ${now}, ${now})`
  await s.w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${s.A}, ${installation}, 'github', ${String(920_000 + n)}, ${fullName}, 'trunk', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now})`
  await s.w.t.db.withOrg(s.A, (tx) => connectRepository(tx, sctx, { userId: s.owner.userId, source: 'person' }, p.projectId, { gitRepositoryId: repositoryId }))
  if (o.state) await machine(p.projectId, workspaceId, o.state)
  return { ...p, repositoryId, fullName, workspaceId }
}

async function machine(projectId: string, id: string, state: string) {
  await s.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider) values (${id}, ${s.A}, ${`ws-${id.slice(-8)}`}, ${s.owner.userId}, 'specs_agent', ${projectId}, ${state}, ${state}, 'fake')`
  await s.w.t.admin`update spec_projects set agent_workspace_id = ${id} where id = ${projectId}`
}

const search = (projectId: string, q: string, who: Person = s.owner, orgId = s.A) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/spec-projects/${projectId}/code-search?${new URLSearchParams({ q })}`)
const stateOf = async (projectId: string, q = 'voucher') => SearchCodePage.parse((await search(projectId, q)).body)

test('finds lines with where they are, the words marked, and an address on the Git server', async () => {
  const p = await withCode({ state: 'running' })
  found = ({ repositoryIds, query }) => {
    expect([repositoryIds, query]).toEqual([[p.repositoryId], 'voucher year'])
    return { hits: [{ repositoryId: p.repositoryId, path: 'src/voucher.ts', startLine: 3, endLine: 5, line: 4, symbols: ['endOfVoucher'], text: 'const YEAR = 365 // a voucher ends' }], repositories: [{ repositoryId: p.repositoryId, state: 'searched', commit: COMMIT }], words: 2 } as unknown as CodeReadingSearchResult
  }
  const page = await stateOf(p.projectId, 'voucher year')
  expect(page).toMatchObject({ state: 'searched', notSearched: [], items: [{ repository: p.fullName, path: 'src/voucher.ts', line: 4, commit: COMMIT }] })
  const [hit] = page.items
  expect(hit!.marks.map(([from, to]) => hit!.text!.slice(from, to))).toEqual(['YEAR', 'voucher'])
  expect(hit!.url).toBe(`https://github.com/${p.fullName}/blob/${COMMIT}/src/voucher.ts#L4`)
})

test('says what is in the way: no repository, a machine that sleeps (and goes on sleeping), one that does not answer, one that still reads', async () => {
  expect(await stateOf((await s.project('No code')).projectId)).toEqual({ state: 'no_repository', items: [], notSearched: [] })
  expect((await stateOf((await withCode()).projectId)).state).toBe('asleep')
  const asleep = await withCode({ state: 'stopped' })
  expect((await stateOf(asleep.projectId)).state).toBe('asleep')
  expect(await s.w.t.admin`select state, desired_state from workspaces where id = ${asleep.workspaceId}`).toEqual([{ state: 'stopped', desired_state: 'stopped' }] as never)
  expect(runner.calls).toEqual([])
  const p = await withCode({ state: 'running' })
  found = () => { throw new RunnerCallError('timeout', 'It said nothing') }
  expect((await stateOf(p.projectId)).state).toBe('no_answer')
  found = () => ({ hits: [], repositories: [{ repositoryId: p.repositoryId, state: 'reading', commit: null }], words: 1 }) as unknown as CodeReadingSearchResult
  expect(await stateOf(p.projectId)).toEqual({ state: 'searched', items: [], notSearched: [{ repository: p.fullName, why: 'reading' }] })
})

test('every role on the project searches, nobody else, and not without the switch', async () => {
  const p = await withCode({ state: 'running' })
  found = () => ({ hits: [], repositories: [{ repositoryId: p.repositoryId, state: 'searched', commit: COMMIT }], words: 1 }) as unknown as CodeReadingSearchResult
  const { viewer } = s.c.members.A
  expect((await search(p.projectId, 'voucher', viewer)).status).toBe(404)
  await s.w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${s.A}, ${p.projectId}, ${viewer.userId}, 'viewer')`
  expect((await search(p.projectId, 'voucher', viewer)).status).toBe(200)
  expect((await search(p.projectId, 'voucher', s.c.members.B.owner)).status).toBe(404)
  expect((await search(p.projectId, 'voucher', s.c.members.B.owner, s.c.orgB.id)).status).toBe(404)
  expect((await search(p.projectId, '')).status).toBe(400)
  const off = await s.withFlags({ 'specs.full_depth': false })
  expect((await off.call(s.owner, 'GET', `/api/v1/orgs/${s.A}/spec-projects/${p.projectId}/code-search?q=voucher`)).body.error.code).toBe('feature_disabled')
})
