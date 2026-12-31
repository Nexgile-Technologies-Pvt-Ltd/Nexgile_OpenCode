/**
 * WIS-1 against PostgreSQL: where Specs asks the platform's own index (`code-index/hosted/search/for-projects.ts`): the tab "Code" of its search, "who uses this", and
 * the passages that a job and "ask several models" take along. The machine of the project's agent is played by a fake runner.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type CodeUsesAnswer, SearchCodePage } from '@nexgile/platform-client'
import type { CodeReadingSearchRequest } from '@nexgile/shared/protocol'
import { mergeHits, projectPassages, searchProjectCode } from '../src/code-index/hosted/search/for-projects.ts'
import { FLAGS } from '../src/flags/registry.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { agentJobsEnvOf } from '../src/specs/agent-jobs/env.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../src/specs/store.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { graphOf, hostedCodeWorld, type HostedCodeWorld } from './helpers/hosted-code-world.ts'
import type { WorldApp } from './helpers/two-orgs.ts'

// node starts and builds an index in most of these tests: five seconds do not last on a busy machine
setDefaultTimeout(60_000)

let h: HostedCodeWorld
let app: WorldApp
let off: WorldApp
let runner: FakeRunnerCalls
let sctx: SpecsContext
const A = () => h.ctx.orgA.id
const P = () => h.ctx.members.A
const HERE = { 'src/mail.ts': 'export function sendMail(to: string) {\n  return to // the letter goes out\n}\n', 'src/order.ts': "import { sendMail } from './mail'\nexport function placeOrder() {\n  return sendMail('buyer@shop.test')\n}\n" }
const MACHINE = { path: 'src/there.ts', startLine: 1, endLine: 3, line: 2, symbols: ['fromMachine'], matched: 1, text: 'the letter in the machine' }
const COMMIT = 'c0de'.repeat(10)
/** What the machine says of a repository; the searches that it was asked. */
let machine: (request: CodeReadingSearchRequest) => unknown
const searches = () => runner.calls.filter((c) => c.channel === 'codeReading:search').map((c) => (c.args[1] as CodeReadingSearchRequest).repositoryIds)
const usesAsked = () => runner.calls.filter((c) => c.channel === 'codeGraph:uses').length
let machineUses: () => unknown

beforeAll(async () => {
  h = await hostedCodeWorld('hcp')
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: 'engine-ws-hosted', rootPath: '/data/ws' }])
  runner.onCall('codeReading:search', (args) => machine(args[1] as CodeReadingSearchRequest))
  runner.onCall('codeGraph:uses', () => machineUses())
  sctx = { audit: h.w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000 }, now: () => h.w.clock.now }
  const flags = async (isOn: boolean) => {
    const on = ['specs.full_depth', 'cloud.code_graph', 'specs.code_index', ...(isOn ? ['cloud.platform_code_index'] : [])]
    const service = new FlagService({ env: 'test', definitions: FLAGS, source: staticFlagSource(new Map(on.map((key) => [key, { enabled: true, percent: 100 }]))), logger: h.logs.logger })
    await service.start()
    return service
  }
  const runnerCalls = { ...runner.deps, openConnections: () => 0, close: async () => {} }
  const [on, none] = [await flags(true), await flags(false)]
  app = h.w.app({ deps: { ...h.deps, flags: on, runnerCalls, hostedCode: h.copy({ flags: on }) } as never })
  off = h.w.app({ deps: { ...h.deps, flags: none, runnerCalls, hostedCode: h.copy({ flags: none }) } as never })
})
afterAll(() => h?.close())
beforeEach(async () => {
  runner.calls.length = 0
  h.w.clock.now += 61_000
  machine = ({ repositoryIds }) => ({ words: 1, hits: repositoryIds.map((repositoryId) => ({ ...MACHINE, repositoryId })), repositories: repositoryIds.map((repositoryId) => ({ repositoryId, state: 'searched', open: true, commit: COMMIT, partly: false })) })
  machineUses = () => ({ state: 'building', phase: 'parsing', current: 1, total: 9 })
  await h.w.t.admin`update repositories set removed_at = now() where removed_at is null`
  // They would take the places of the machines that build
  await h.w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where kind = 'specs_agent'`
})

let n = 0
async function indexed(files: Record<string, string> = HERE) {
  const repo = await h.repository(A(), { name: `acct/repo-${++n}` })
  const commit = await h.code.push(repo.id, files, undefined, (await graphOf(files)).graph)
  await h.sweep()
  await h.settle()
  return { ...repo, commit }
}
/** One that the platform has nothing of. */
async function without() {
  const repo = await h.repository(A(), { name: `acct/repo-${++n}` })
  return repo
}
async function project(repositories: Array<{ id: string }>, state: 'running' | 'stopped' | null = null) {
  const id = await h.w.t.db.withOrg(A(), async (tx) => {
    const owner = { userId: P().owner.userId, source: 'person' as const }
    const p = await createProject(tx, sctx, owner, { name: `Code ${++n}`, key: `HC${n}`, description: '', visibility: 'private' })
    for (const r of repositories) await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: r.id })
    return p.id
  })
  const workspaceId = Bun.randomUUIDv7()
  if (state) {
    await h.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider) values (${workspaceId}, ${A()}, ${`ws-${workspaceId.slice(-8)}`}, ${P().owner.userId}, 'specs_agent', ${id}, ${state}, ${state}, 'fake')`
    await h.w.t.admin`update spec_projects set agent_workspace_id = ${workspaceId} where id = ${id}`
    for (const [i, r] of repositories.entries()) await h.w.t.admin`insert into workspace_repositories (org_id, workspace_id, repository_id, position) values (${A()}, ${workspaceId}, ${r.id}, ${i})`
  }
  return { id, workspaceId }
}
const page = async (id: string, q = 'letter', by = app) => SearchCodePage.parse((await by.call(P().owner, 'GET', `/api/v1/orgs/${A()}/spec-projects/${id}/code-search?${new URLSearchParams({ q })}`)).body)
const connection = async (id: string, repositoryId: string) => ((await h.w.t.admin`select id from spec_project_repositories where project_id = ${id} and git_repository_id = ${repositoryId}`) as Array<{ id: string }>)[0]!.id
const uses = async (id: string, repositoryId: string, by = app) => (await by.call(P().owner, 'GET', `/api/v1/orgs/${A()}/spec-projects/${id}/code-uses?repository=${await connection(id, repositoryId)}&symbol=sendMail`)).body as CodeUsesAnswer
/** The project says something of its own about the folders of a repository. */
const choose = (id: string, repositoryId: string) => h.w.t.admin`update spec_project_repositories set code_folders = '[{"folder":"legacy","choice":"leave_out"}]'::jsonb where project_id = ${id} and git_repository_id = ${repositoryId}`
const behind = (repositoryId: string) => h.w.t.admin`update hosted_code_indexes set wanted_at = ${new Date(h.w.clock.now)}, due_at = ${new Date(h.w.clock.now + 3_600_000)} where repository_id = ${repositoryId}`

describe('the tab "Code" of the search', () => {
  test('no machine runs, and everything is found all the same; with the switch off the page says that it sleeps, as before', async () => {
    const [one, two] = [await indexed(), await indexed({ 'a.py': '# a letter\ndef letter():\n    pass\n' })]
    const p = await project([one, two])
    const found = await page(p.id)
    expect([found.state, found.notSearched, found.machine]).toEqual(['searched', [], undefined])
    expect(found.items.map((i) => [i.repository, i.path, i.commit]).sort()).toEqual([[one.fullName, 'src/mail.ts', one.commit], [two.fullName, 'a.py', two.commit]].sort())
    const item = found.items.find((i) => i.path === 'src/mail.ts')!
    expect([item.line, item.url, item.marks.map(([a, b]) => item.text!.slice(a, b))]).toEqual([2, `https://github.com/${one.fullName}/blob/${one.commit}/src/mail.ts#L2`, ['letter']])
    expect(runner.calls).toEqual([])
    expect(await page(p.id, 'letter', off)).toEqual({ state: 'asleep', items: [], notSearched: [] })
    expect((await page(p.id, 'the')).state).toBe('no_words')
  })

  test('one is only in the machine: asleep, it is named beside what was found; awake, only that one is asked for', async () => {
    const [one, two] = [await indexed(), await without()]
    const asleep = await page((await project([one, two], 'stopped')).id)
    expect([asleep.state, asleep.items.map((i) => i.repository), asleep.notSearched, asleep.machine]).toEqual(['searched', [one.fullName], [], { state: 'asleep', repositories: [two.fullName], count: 1 }])
    expect(searches()).toEqual([])
    const p = await project([one, two], 'running')
    const both = await page(p.id)
    expect([both.items.map((i) => [i.repository, i.commit]), both.machine]).toEqual([[[one.fullName, one.commit], [two.fullName, COMMIT]], undefined])
    expect(searches()).toEqual([[two.id]])
    machine = () => { throw new RunnerCallError('timeout', 'It said nothing') }
    const silent = await page(p.id)
    expect([silent.items.map((i) => i.repository), silent.notSearched, silent.machine]).toEqual([[one.fullName], [], { state: 'no_answer', repositories: [two.fullName], count: 1 }])
  })

  test('a push came a moment ago: the machine is asked while it runs, the platform when it does not', async () => {
    const one = await indexed()
    await behind(one.id)
    const p = await project([one], 'running')
    expect((await page(p.id)).items.map((i) => i.path)).toEqual(['src/there.ts'])
    machine = ({ repositoryIds }) => ({ words: 1, hits: [], repositories: repositoryIds.map((repositoryId) => ({ repositoryId, state: 'reading', commit: null })) })
    expect((await page(p.id)).items.map((i) => i.path)).toEqual(['src/mail.ts'])
    machine = () => { throw new RunnerCallError('timeout', 'It said nothing') }
    expect(await page(p.id)).toMatchObject({ state: 'searched', notSearched: [], items: [{ path: 'src/mail.ts' }] })
    expect((await page((await project([one], 'stopped')).id)).items.map((i) => i.path)).toEqual(['src/mail.ts'])
  })

  test('a project that says which folders count is answered by its machine alone, another project of the same repository is not', async () => {
    const one = await indexed()
    const [own, other] = [await project([one], 'stopped'), await project([one], 'stopped')]
    await choose(own.id, one.id)
    expect((await page(own.id)).state).toBe('asleep')
    expect((await page(other.id)).items).toHaveLength(1)
  })
})

describe('the agent searches all repositories', () => {
  const ask = (p: { id: string; workspaceId: string }, ids: string[], openIds: string[] = []) =>
    searchProjectCode(app.deps, { orgId: A(), projectId: p.id, userId: P().owner.userId, workspaceId: p.workspaceId, repositoryIds: ids, openIds, query: 'letter', session: 'chat:x', waitMs: 100 })

  test('what is open in its machine is asked there, the rest of the platform, and the best of both come first', async () => {
    const [one, two, three] = [await indexed(), await indexed(), await without()]
    const p = await project([one, two, three], 'running')
    const found = await ask(p, [one.id, two.id, three.id], [one.id])
    expect(searches()).toEqual([[one.id, three.id]])
    expect([...found.repositories].map(([id, r]) => [id, r.state, r.open, r.commit]).sort()).toEqual([[one.id, 'searched', true, COMMIT], [two.id, 'searched', false, two.commit], [three.id, 'searched', true, COMMIT]].sort())
    expect(found.hits.map((hit) => hit.repositoryId).sort()).toEqual([one.id, two.id, three.id].sort())
    expect([found.words, found.machine]).toEqual([1, { state: 'answered', repositoryIds: [] }])
    // The machine is gone: what the platform has of the open one is better than nothing, and the third is named
    machine = () => { throw new RunnerCallError('timeout', 'It said nothing') }
    const alone = await ask(p, [one.id, two.id, three.id], [one.id])
    expect([alone.hits.map((hit) => hit.repositoryId).sort(), alone.repositories.get(three.id)]).toEqual([[one.id, two.id].sort(), expect.objectContaining({ state: 'not_searched', reason: "the agent's workspace did not answer" })])
    expect(await ask(await project([three], 'running'), [three.id]).catch((err) => err)).toBeInstanceOf(RunnerCallError)
  })

  test('the order of two lists: most words first, and then in turn', () => {
    const hit = (id: string, matched: number) => ({ id, matched })
    expect(mergeHits([[hit('a', 2), hit('b', 2), hit('c', 1)], [hit('x', 3), hit('y', 2), hit('z', 1)]], 5).map((r) => r.id)).toEqual(['x', 'a', 'y', 'b', 'c'])
    expect(mergeHits([], 5)).toEqual([])
  })
})

describe('who uses this', () => {
  test('answered without a machine, with the address of each place; as before with the switch off', async () => {
    const one = await indexed()
    const p = await project([one])
    const answer = await uses(p.id, one.id)
    expect(answer).toMatchObject({ state: 'answered', graph: { commit: one.commit, newer: false }, target: { name: 'sendMail' }, total: 1, uses: [{ name: 'placeOrder', url: `https://github.com/${one.fullName}/blob/${one.commit}/src/order.ts#L3` }] })
    expect(usesAsked()).toBe(0)
    expect(await uses(p.id, one.id, off)).toEqual({ state: 'asleep' })
  })

  test('after a push the machine is asked first, and the graph of before is given where it has none, and says that it is old', async () => {
    const one = await indexed()
    const p = await project([one], 'running')
    await uses(p.id, one.id)
    expect(usesAsked()).toBe(0)
    await behind(one.id)
    expect(await uses(p.id, one.id)).toMatchObject({ state: 'answered', graph: { commit: one.commit, newer: true } })
    expect(usesAsked()).toBe(1)
    // One that the project has choices for, and one that has no graph: the machine alone
    await choose(p.id, one.id)
    expect((await uses(p.id, one.id)).state).toBe('building')
  })
})

describe('passages for a prompt', () => {
  const passages = (p: { id: string }, names: string[], userId: string | null = P().owner.userId) => projectPassages(app.deps, { orgId: A(), projectId: p.id, userId, names, query: 'where does the letter go out', maxHits: 5, maxChars: 6_000 })

  test('whole passages by the name of the repository; one that has no index, or that is not of the project, is missing', async () => {
    const [one, two, stranger] = [await indexed(), await without(), await indexed()]
    const p = await project([one, two])
    for (const userId of [P().owner.userId, null]) {
      const got = await passages(p, [one.fullName.toUpperCase(), two.fullName, stranger.fullName], userId)
      expect([...got.keys()]).toEqual([one.fullName.toUpperCase()])
      expect(got.get(one.fullName.toUpperCase())![0]).toMatchObject({ path: 'src/mail.ts', startLine: 1 })
      expect(got.get(one.fullName.toUpperCase())![0]!.text).toContain('export function sendMail')
    }
    expect(await projectPassages(off.deps, { orgId: A(), projectId: p.id, userId: null, names: [one.fullName], query: 'letter', maxHits: 5, maxChars: 6_000 })).toEqual(new Map())
  })

  test('a job, and a question to several models, get them without a workspace', async () => {
    const one = await indexed()
    const p = await project([one])
    const search = agentJobsEnvOf(app.deps).searchCode!
    const asked = { orgId: A(), projectId: p.id, workspaceId: null, repositories: [one.fullName], query: 'where does the letter go out', maxHits: 5, maxChars: 6_000, actingFor: { userId: P().owner.userId } }
    expect(await search(asked)).toMatchObject([{ repository: one.fullName, path: 'src/mail.ts', startLine: 1 }])
    expect(await agentJobsEnvOf(off.deps).searchCode!(asked)).toBeNull()
  })
})
