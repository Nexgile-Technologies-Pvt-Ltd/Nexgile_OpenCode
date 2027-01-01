/** Whether the program reaches a weak place, as the code graph of a running workspace sees it (SCN-3): a hint, and nothing more. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeFinding } from '@nexgile/platform-client'
import type { CodeReachRequest } from '@nexgile/shared/protocol'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import type { IncomingFinding } from '../../findings/types.ts'
import { reachThere } from '../reach.ts'
import { type SourcesWorld, sourcesWorld } from './sources-world.ts'

setDefaultTimeout(60_000)

let s: SourcesWorld
let workspace: string
const asked: Array<{ workspaceId: string; request: CodeReachRequest }> = []
let answer: (request: CodeReachRequest) => unknown
const P = () => s.f.ctx.members.A
const db = () => s.f.w.t.admin

beforeAll(async () => {
  s = await sourcesWorld('reach')
  s.env.codeGraph = {
    enabled: () => true,
    reach: async ({ workspaceId }, request) => {
      asked.push({ workspaceId, request })
      return answer(request)
    },
  }
}, 60_000)
afterAll(async () => {
  await s?.close()
  await s?.f.close()
})
beforeEach(async () => {
  await db().unsafe(`delete from security_findings where org_id = '${s.f.org}'`)
  await db().unsafe(`delete from workspaces where org_id = '${s.f.org}'`)
  asked.length = 0
  answer = graph
  s.f.after(601_000)
  await s.f.anew()
  workspace = await running()
})

/** A workspace with the repository, whose code was read. */
async function running(more: { state?: string; index?: string; repository?: string } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const { state = 'running', index = 'ready', repository = s.f.repository } = more
  await db()`insert into workspaces (id, org_id, name, owner_user_id, provider, kind, state, desired_state) values (${id}, ${s.f.org}, ${id.slice(-12)}, ${P().owner.userId}, 'fake', 'interactive', ${state}, ${state === 'running' ? 'running' : 'stopped'})`
  await db()`insert into workspace_repositories (org_id, workspace_id, repository_id, position, index_status) values (${s.f.org}, ${id}, ${repository}, 0, ${{ state: index }}::jsonb)`
  return id
}

const NONE = { state: 'found', things: [], thingsTotal: 0, column: null, matches: [], matchesTotal: 0, direct: 0, total: 0, tests: 0, risk: 'low', more: false }
const use = (name: string, what: string, file: string, line: number) => ({ name, what, file, line, how: 'calls', steps: 1, through: null, in: null, test: false, start: line, end: line, print: 'x', from: [0] })
const thing = (what: string, file: string, line: number, name = 'x') => ({ match: `${file}:${line}`, name, what, file, line, in: null, places: 1, end: line })
const empty = { total: 0, entries: [] as unknown[] }
/** A graph of a small shop, as the runner answers from it. */
function graph({ starts }: CodeReachRequest): unknown {
  const groups = { code: empty, routes: empty, jobs: empty, tests: empty }
  const said = starts.map((start) => {
    if ('imports' in start) {
      const [name] = start.imports
      if (name === 'lodash') return { ...NONE, things: [thing('import', 'src/cart.ts', 1, 'lodash'), thing('import', 'src/cart.test.ts', 2, 'lodash')], direct: 1, total: 2, tests: 1 }
      if (name === 'only-tested') return { ...NONE, things: [thing('import', 'src/cart.test.ts', 3)], direct: 0, total: 1, tests: 1 }
      if (name === 'late') return { ...NONE, state: 'late' }
      return { ...NONE, state: 'not_found' }
    }
    const file = 'file' in start ? start.file : ''
    if (file === 'src/search.ts') {
      groups.routes = { total: 1, entries: [use('POST /search', 'route', 'src/server.ts', 9)] }
      groups.code = { total: 1, entries: [use('handler', 'function', 'src/server.ts', 4)] }
      return { ...NONE, things: [thing('function', file, 10)], direct: 1, total: 2 }
    }
    if (file === 'src/route.ts') return { ...NONE, things: [thing('route', file, 3, 'GET /x')] }
    if (file === 'src/lonely.ts') return { ...NONE, things: [thing('function', file, 3)], direct: 1, total: 1, tests: 1 }
    if (file === 'src/main.ts') return { ...NONE, things: [thing('file', file, 1)] }
    return { ...NONE, state: 'not_found' }
  })
  return { state: 'answered', graph: { commit: 'a'.repeat(40), builtAt: 1, files: 5, newer: false }, starts: said, groups, places: [], more: false }
}

const weak = (name: string, more: Partial<IncomingFinding> = {}): IncomingFinding => ({ kind: 'vulnerable_dependency', title: `${name} has a hole`, severity: 'high', path: 'package-lock.json', dependency: { ecosystem: 'npm', name, version: '1.0.0', fixedIn: '1.0.1' }, advisories: ['CVE-2026-0001'], ...more })
const at = (path: string, line = 12): IncomingFinding => ({ kind: 'sql_injection', title: `A query in ${path}`, severity: 'high', path, startLine: line })
const take = (findings: IncomingFinding[]) => s.f.take(findings, { source: { kind: 'scanner', name: 'Made-up' } })
const look = async () => {
  await db()`delete from jobs where kind = 'security.reach_due'`
  await s.queue.enqueue({ kind: 'security.reach_due', payload: {}, orgId: null })
  return s.jobs({ kinds: ['security.reach_due'] })
}
const read = async (): Promise<Record<string, CodeFinding['reach']>> => {
  const { items } = (await s.ask(P().editor, 'GET', '/findings?limit=100&state=all')).body
  return Object.fromEntries(await Promise.all((items as CodeFinding[]).map(async ({ id }) => {
    const one: CodeFinding = (await s.ask(P().editor, 'GET', `/findings/${id}`)).body
    return [one.dependency?.name ?? one.path, one.reach] as const
  })))
}

test('the ways to a place, a place that nothing uses, a package that is loaded: each finding says what the graph saw, and none goes away', async () => {
  await take([at('src/search.ts'), at('src/route.ts'), at('src/lonely.ts'), at('src/main.ts'), at('src/gone.ts'), weak('lodash'), weak('only-tested'), weak('nowhere'), weak('late'), weak('org.acme:kit', { dependency: { ecosystem: 'maven', name: 'org.acme:kit', version: '1.0.0' } })])
  expect(await look()).toEqual([])
  const seen = await read()
  const short = Object.fromEntries(Object.entries(seen).map(([name, reach]) => [name, reach && [reach.reach, reach.by, ...reach.from]]))
  expect(short).toEqual({
    'src/search.ts': ['reached', null, 'POST /search · src/server.ts:9', 'handler · src/server.ts:4'],
    'src/route.ts': ['reached', null, 'GET /x · src/route.ts:3'],
    'src/lonely.ts': ['not_seen', null], 'src/main.ts': null, 'src/gone.ts': null,
    lodash: ['reached', null, 'src/cart.ts:1'], 'only-tested': ['not_seen', null], nowhere: ['not_seen', null], late: null, 'org.acme:kit': null,
  })
  // all of them are still open and stand where they stood
  const open = (await s.ask(P().editor, 'GET', '/findings?limit=100')).body.items as CodeFinding[]
  expect(open).toHaveLength(10)
  // what was answered is not asked again; what was not is
  asked.length = 0
  expect(await look()).toEqual([])
  expect(asked.map(({ request }) => request.starts)).toEqual([[{ imports: ['late'], inside: '/' }]])
  // a week later the code is another one
  await db()`update security_findings set reach_at = reach_at - interval '8 days' where org_id = ${s.f.org}`
  asked.length = 0
  await look()
  expect(asked.length).toBe(6)
})

test('what the other searches find has nothing to reach: the graph is not asked for it (SCN-5)', async () => {
  await take([{ ...at('src/search.ts'), kind: 'query_in_loop', area: 'speed' }])
  await look()
  expect(asked).toEqual([])
  await take([at('src/route.ts')])
  await look()
  expect(asked.flatMap(({ request }) => request.starts)).toMatchObject([{ file: 'src/route.ts' }])
})

test('a workspace that sleeps, or has not read the code, is not asked and not woken', async () => {
  await db().unsafe(`delete from workspaces where org_id = '${s.f.org}'`)
  await running({ state: 'stopped' })
  await running({ index: 'indexing' })
  await take([at('src/search.ts')])
  expect(await look()).toEqual([])
  expect(asked).toEqual([])
  expect(await read()).toEqual({ 'src/search.ts': null })
  const [{ n }] = await db()`select count(*)::int as n from workspaces where org_id = ${s.f.org} and state = 'stopped' and desired_state = 'stopped'`
  expect(n).toBe(1)
})

test('no graph, a runner that is gone and one of before: nothing is said, and the next round asks again', async () => {
  await take([at('src/search.ts'), weak('lodash')])
  for (const none of [
    () => ({ state: 'building' }), () => ({ state: 'failed', code: 'too_large' }), () => ({ state: 'error', code: 'timeout' }), () => 'nonsense', () => null,
    () => { throw new RunnerCallError('disconnected', 'gone') },
  ]) {
    answer = none
    asked.length = 0
    expect(await look()).toEqual([])
    expect(await read()).toEqual({ 'src/search.ts': null, lodash: null })
    expect([asked.length > 0, asked.length <= 2]).toEqual([true, true])
  }
  // a runner of before knows the places and refuses the packages
  answer = (request) => {
    if (request.starts.some((start) => 'imports' in start)) throw new RunnerCallError('runner_error', 'A start needs symbol or file.')
    return graph(request)
  }
  expect(await look()).toEqual([])
  expect(Object.fromEntries(Object.entries(await read()).map(([name, reach]) => [name, reach?.reach ?? null]))).toEqual({ 'src/search.ts': 'reached', lodash: null })
})

test('what a scanner says of it stays, and the graph is not asked', async () => {
  await take([weak('lodash')])
  const [{ id }] = await db()`select id from security_findings where org_id = ${s.f.org}`
  await s.f.w.t.db.withOrg(s.f.org, (tx) => reachThere(tx, 'Snyk', new Date(s.f.w.clock.now), [{ id, reach: 'not_seen' }]))
  expect(await look()).toEqual([])
  expect(asked).toEqual([])
  expect((await read()).lodash).toMatchObject({ reach: 'not_seen', by: 'Snyk' })
})

test('with the switch off nobody is asked; a finding of another organisation is asked of its own workspace alone', async () => {
  await take([at('src/search.ts')])
  s.env.codeGraph.enabled = () => false
  await look()
  expect(asked).toEqual([])
  s.env.codeGraph.enabled = () => true
  await look()
  expect(asked.map(({ workspaceId }) => workspaceId)).toEqual([workspace])
})
