/** The searches for something else than weaknesses (SCN-5): each writes into its own area of the list, with its own stages, and none of it stands in the view of security. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { changeFlag } from '../../../flags/store.ts'
import { fenced, SearchWorld, type Step } from './search-world.ts'

const s = new SearchWorld()
beforeAll(async () => void (await s.start('quality')), 60_000)
afterAll(() => s.close())

const ORDERS = `import { app, db } from '../app'

app.get('/orders', async (req, res) => {
  const orders = await db.query('select * from orders')
  for (const order of orders) {
    order.customer = await db.query('select * from customers where id = $1', [order.customer_id]) // WEAK query_in_loop Each order asks for its customer
  }
  res.json(orders)
})
`
const SMALL = `import { app, db } from '../app'

app.get('/days', async (req, res) => {
  for (const day of ['mon', 'tue']) {
    await db.query('select 1 from days where name = $1', [day]) // LOOKS query_in_loop Each day asks
  }
  res.json(1)
})
`
const lists = async (area?: string) => (await s.w.call(s.owner, 'GET', `/api/v1/orgs/${s.A}/security/findings?repositoryId=${s.repositoryId}${area ? `&area=${area}` : ''}`)).body.items.map((f: any) => f.title)
const of = async (search: string) => (await s.call('GET', `/repositories/${s.repositoryId}`)).body.searches.find((one: any) => one.search === search)
const states = (body: any) => body.stages.map((one: any) => [one.stage, one.state, one.done, one.total])

describe('slow places', () => {
  test('go into their own area with a number, and are not in the list of security', async () => {
    await s.anew({ 'src/orders/routes.ts': ORDERS, 'src/days/routes.ts': SMALL, 'src/other.ts': "app.get('/x', (req, res) => res.json(1))\n" })
    s.script = (step, req) => {
      const said = s.think(step, req) as any
      if (step === 'follow') for (const one of said.suspicions) one.amount = { value: 51, unit: 'queries', of: 'one page of 50 orders' }
      if (step === 'disprove') for (const one of said.claims) one.amount = { value: 101, unit: 'questions', of: 'one page of 100 orders' }
      return fenced(said)
    }
    const id = await s.begin({ search: 'slow_places' })
    await s.settle()
    const { body } = await s.call('GET', `/${id}`)
    expect(body).toMatchObject({ search: 'slow_places', status: 'completed', reason: null, unknownLanguages: [], tests: null, counts: { suspicions: 2, disproved: 1, holds: 1, added: 1 } })
    expect(states(body)).toEqual([['count_work', 'done', 4, null], ['decide_busy', 'done', 0, null], ['follow_work', 'done', 7, 7], ['disprove', 'done', 2, 2], ['write', 'done', 1, null]])
    expect(s.surveys.at(-1)).toMatchObject({ search: 'slow_places' })
    const prompts = s.questions.map((q) => q.request.prompt.split('\n')[0])
    expect(new Set(prompts)).toEqual(new Set(['# Agent job: where a program does the most work', '# Agent job: search one part of a repository for slow places', '# Agent job: try to disprove what a search for slow places claims']))
    // the kinds, and what the language brings, are those of this search
    const follow = s.questions.find((q) => q.step === 'follow')!.request.prompt
    expect([follow.includes('`query_in_loop`'), follow.includes('`Promise.all(rows.map'), follow.includes('sql_injection')]).toEqual([true, true, false])

    const [found, ...more] = await s.found()
    expect(more).toEqual([])
    // what the second agent counted
    expect(found).toMatchObject({ area: 'speed', kind: 'query_in_loop', path: 'src/orders/routes.ts', line: 6, amount: { value: 101, unit: 'questions', of: 'one page of 100 orders' } })
    expect([await lists(), await lists('speed'), await lists('tests')]).toEqual([[], ['Each order asks for its customer'], []])
    expect(await of('slow_places')).toMatchObject({ open: { findings: 1, files: 1, worst: { value: 101, unit: 'questions' }, lines: null, coverage: null }, notReady: null })
    expect((await of('weaknesses')).open).toBeNull()
  })
  test('a search for weaknesses neither closes them nor is told of them', async () => {
    s.script = () => undefined
    s.questions.length = 0
    await s.begin()
    await s.settle()
    // the made-up agent brings the same line again; here it is one of security
    expect((await s.found()).map((f) => [f.area, f.kind, f.state]).sort()).toEqual([['security', 'sql_injection', 'new'], ['speed', 'query_in_loop', 'new']])
    expect(s.questions.some((q) => q.request.prompt.includes('untrusted_known_finding id='))).toBe(false)
  })
  test('what was repaired is closed by the next one, also when only what changed is read', async () => {
    s.git.push('main', { 'src/orders/routes.ts': ORDERS.replace(/ {2}for[\s\S]*? {2}}\n/, "  const customers = await db.query('select * from customers where id = any($1)', [ids])\n") })
    const id = await s.begin({ search: 'slow_places', scope: 'changed' })
    await s.settle()
    expect((await s.call('GET', `/${id}`)).body).toMatchObject({ scope: 'changed', counts: { gone: 1 } })
    expect((await s.found()).map((f) => [f.area, f.state]).sort()).toEqual([['security', 'new'], ['speed', 'repaired']])
    expect(await of('slow_places')).toMatchObject({ open: { findings: 0, worst: null } })
  })
  test('a runner of before says that it does not know the search', async () => {
    await s.anew({ 'src/orders/routes.ts': ORDERS })
    s.before = (channel) => {
      if (channel !== 'security:surveyRepository') return undefined
      throw new Error('a survey request has an unknown field: search')
    }
    const id = await s.begin({ search: 'slow_places' })
    await s.settle()
    expect((await s.call('GET', `/${id}`)).body).toMatchObject({ status: 'stopped', reason: 'runner_too_old', mayContinue: true })
  })
})

describe('missing tests', () => {
  const RULE = 'export function discount(total: number) {\n  if (total >= 100) return total * 0.9 // WEAK untested_limit Nobody tests the discount at 100\n  return total\n}\nexport const named = (a: number) => a\n'
  test('with the tests that there are and the coverage file of the repository', async () => {
    await s.anew({ 'src/price.ts': RULE, 'src/price.test.ts': "import { named } from './price'\ntest('a', () => { expect(named(1)).toBe(1) })\n", 'coverage/lcov.info': 'SF:src/price.ts\nDA:1,0\nDA:2,0\nDA:3,0\nDA:5,1\nend_of_record\n' })
    const id = await s.begin({ search: 'missing_tests' })
    await s.settle()
    const { body } = await s.call('GET', `/${id}`)
    expect(body).toMatchObject({ status: 'completed', tests: { files: 1, coverage: { percent: 25, file: 'coverage/lcov.info' } }, counts: { holds: 1 } })
    const follow = s.questions.find((q) => q.step === 'follow')!.request.prompt
    expect([follow.includes('  tests: src/price.test.ts'), follow.includes('  covered: 1 of 4 lines')]).toEqual([true, true])
    // the number is the program's: how much of that file tests run
    expect(await s.found()).toMatchObject([{ area: 'tests', kind: 'untested_limit', amount: { value: 25, unit: 'percent', of: null } }])
    expect(await of('missing_tests')).toMatchObject({ open: { findings: 1, worst: null, coverage: { percent: 25 } } })
  })
  test('a repository without tests', async () => {
    await s.anew({ 'src/price.ts': RULE })
    const id = await s.begin({ search: 'missing_tests' })
    await s.settle()
    expect((await s.call('GET', `/${id}`)).body).toMatchObject({ status: 'completed', tests: { files: 0, coverage: null }, counts: { holds: 1 } })
    expect(await s.found()).toMatchObject([{ amount: null }])
  })
})

describe('barriers', () => {
  test('of the pages, and what no program can read is said', async () => {
    await s.anew({ 'src/pages/Cart.tsx': '<div onClick={open}>Open</div> // WEAK no_keyboard Nobody opens it with the keyboard\n<img src={a} /> // LOOKS missing_alt The picture\n', 'ios/Main.swift': 'struct Main: View {}\n', 'server/a.ts': "app.get('/x', (req, res) => res.json(1))\n" })
    const id = await s.begin({ search: 'barriers' })
    await s.settle()
    const { body } = await s.call('GET', `/${id}`)
    expect(body).toMatchObject({ status: 'completed', unknownLanguages: ['Swift'], counts: { files: 2, holds: 1, disproved: 1 } })
    expect(states(body)[0]).toEqual(['list_pages', 'done', 1, null])
    expect(await s.found()).toMatchObject([{ area: 'accessibility', kind: 'no_keyboard' }])
  })
})

describe('code that nobody uses', () => {
  const file = (names: string[]) => names.map((name) => `export function ${name}() { // WEAK\n  return 1\n}`).join('\n')
  const thing = (name: string, path: string, line: number, more: Record<string, unknown> = {}) => ({ name, what: 'function', sort: null, in: null, file: path, line, lines: 3, why: 'nothing_uses', by: null, whole: false, ...more })
  const graph = (found: unknown[], more: Record<string, unknown> = {}) => ({ state: 'answered', graph: { commit: s.git.branches.get('main'), builtAt: 1, files: 3, newer: false }, found, foundTotal: found.length, named: [], namedTotal: 0, startable: [], startableTotal: 0, files: 3, cut: false, ...more })
  const FILES = { 'src/old.ts': file(['exportCsv', 'exportXml']), 'src/used.ts': file(['a', 'legacy', 'calledByName']), 'src/x.cob': 'x\n' }

  test('the code graph lists it, agents look for users, and only what has none is written', async () => {
    await s.anew({ ...FILES, 'src/used.ts': FILES['src/used.ts'].replace('calledByName() { // WEAK', 'calledByName() { // called from a text') })
    s.graph = graph([thing('exportCsv', 'src/old.ts', 1, { whole: true }), thing('exportXml', 'src/old.ts', 4, { whole: true, why: 'only_unused', by: 'exportCsv' }), thing('legacy', 'src/used.ts', 4), thing('calledByName', 'src/used.ts', 7, { why: 'only_tests' })])
    const id = await s.begin({ search: 'unused_code', scope: 'changed' })
    await s.settle()
    const { body } = await s.call('GET', `/${id}`)
    // no agent reads the parts, so there are three stages
    expect(states(body)).toEqual([['ask_graph', 'done', 3, null], ['seek_users', 'done', 3, 3], ['write', 'done', 2, null]])
    expect(body).toMatchObject({ status: 'completed', scope: 'all', commit: s.git.branches.get('main'), notRead: 0, counts: { parts: 1, partsRead: 1, suspicions: 3, disproved: 1, holds: 2, added: 2 } })
    expect(s.questions.map((q) => [q.step, q.request.prompt.split('\n')[0]])).toEqual([['disprove', '# Agent job: look for users of code that seems unused']])
    expect((await s.found()).map((f) => [f.title, f.kind, f.severity, f.path, f.line, f.amount])).toEqual([
      ['Nobody uses `legacy`', 'unused_code', 'low', 'src/used.ts', 4, { value: 3, unit: 'lines', of: null }],
      ['Nobody uses what is in `src/old.ts`', 'unused_file', 'medium', 'src/old.ts', 1, { value: 6, unit: 'lines', of: null }],
    ])
    // where the agent looked stands with it
    expect((await s.found())[0]!.description).toBe('Nothing in the code of this repository names it.\n\nI followed it.')
    expect(await of('unused_code')).toMatchObject({ open: { findings: 2, files: 2, lines: 9 } })
  })
  test('the next one asks no agent about what is known, and closes what is used now or gone', async () => {
    s.questions.length = 0
    s.git.push('main', { 'src/old.ts': null, 'src/used.ts': `// moved down\n${file(['a', 'legacy', 'b'])}` })
    s.graph = graph([thing('legacy', 'src/used.ts', 5)])
    const id = await s.begin({ search: 'unused_code' })
    await s.settle()
    expect((await s.call('GET', `/${id}`)).body).toMatchObject({ status: 'completed', costUsd: 0, counts: { added: 0, gone: 1, suspicions: 0 } })
    expect(s.questions).toEqual([])
    expect((await s.found()).map((f) => [f.title, f.state, f.line])).toEqual([['Nobody uses `legacy`', 'new', 5], ['Nobody uses what is in `src/old.ts`', 'repaired', 1]])
    // a look that did not reach all of the code closes nothing
    s.graph = graph([], { cut: true })
    await s.begin({ search: 'unused_code' })
    await s.settle()
    expect((await s.found()).map((f) => f.state)).toEqual(['new', 'repaired'])
  })
  test('what a person said is used is not asked about again', async () => {
    await s.w.t.admin`update security_findings set state = 'not_a_problem' where repository_id = ${s.repositoryId} and state = 'new'`
    s.graph = graph([thing('legacy', 'src/used.ts', 5)])
    await s.begin({ search: 'unused_code' })
    await s.settle()
    expect(s.questions).toEqual([])
    expect((await s.found()).map((f) => f.state)).toEqual(['not_a_problem', 'repaired'])
  })
  test('of a file that somebody needs, the pieces that nobody uses are on the list, and are known the next time', async () => {
    await s.anew({ ...FILES, 'src/old.ts': FILES['src/old.ts'].replace('exportXml() { // WEAK', 'exportXml() { // a text calls it') })
    s.questions.length = 0
    s.graph = graph([thing('exportCsv', 'src/old.ts', 1, { whole: true }), thing('exportXml', 'src/old.ts', 4, { whole: true })])
    let asked: unknown
    s.before = (channel, args) => void (channel === 'codeGraph:unused' && (asked = args))
    const id = await s.begin({ search: 'unused_code' })
    await s.settle()
    s.before = () => undefined
    expect(JSON.stringify(asked)).toContain('"forReview":true')
    expect(s.questions[0]!.request.prompt).toContain('Its pieces: "exportCsv" (line 1), "exportXml" (line 4)')
    expect((await s.call('GET', `/${id}`)).body).toMatchObject({ status: 'completed', counts: { suspicions: 1, disproved: 0, holds: 1, added: 1 } })
    const [one, ...others] = await s.found()
    expect([one!.title, one!.kind, one!.path, one!.line, one!.amount, one!.description, others.length]).toEqual([
      'Nobody uses `exportCsv`', 'unused_code', 'src/old.ts', 1, { value: 3, unit: 'lines', of: null }, 'Nothing in the code of this repository names it.\n\nI followed it.', 0,
    ])
    // the next search asks only about the other piece, and does not take the known one for gone
    s.questions.length = 0
    await s.begin({ search: 'unused_code' })
    await s.settle()
    expect(s.questions.map((q) => /<untrusted_claim[^>]*>\n(.*)/.exec(q.request.prompt)?.[1])).toEqual(['Nobody uses `exportXml`'])
    expect((await s.found()).map((f) => [f.title, f.state])).toEqual([['Nobody uses `exportCsv`', 'new']])
  })
  test('what a list of production saw, or a person put back in Specs, is not claimed', async () => {
    await s.anew(FILES)
    s.graph = graph([thing('exportCsv', 'src/old.ts', 1, { whole: true }), thing('exportXml', 'src/old.ts', 4, { whole: true }), thing('legacy', 'src/used.ts', 4)])
    const project = Bun.randomUUIDv7(), connection = Bun.randomUUIDv7(), { admin } = s.w.t
    await admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility) values (${project}, ${s.A}, 'SHOP', 'Shop', 'organisation')`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${s.A}, ${project}, ${s.owner.userId}, 'owner')`
    })
    await admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at) values (${connection}, ${s.A}, ${project}, ${s.repositoryId}, now())`
    await admin`insert into unused_code_looks (connection_id, org_id, project_id, commit_sha, files, cut, found, found_total, startable, startable_total, named, named_total, said, looked_by, looked_at)
      values (${connection}, ${s.A}, ${project}, ${'a'.repeat(40)}, 3, false, ${JSON.stringify([thing('exportXml', 'src/old.ts', 4)])}::text::jsonb, 1, '[]', 0, '[]', 0, '{}', ${s.owner.userId}, now())`
    await admin`insert into unused_code_kept (id, org_id, project_id, connection_id, file, container, name, kept_by, kept_at) values (${Bun.randomUUIDv7()}, ${s.A}, ${project}, ${connection}, 'src/old.ts', '', 'exportXml', ${s.owner.userId}, now())`
    await s.begin({ search: 'unused_code' })
    await s.settle()
    expect((await s.found()).map((f) => f.title)).toEqual(['Nobody uses `exportCsv`', 'Nobody uses `legacy`'])
  })
  test('while the graph is made the search waits for it; without one it says why', async () => {
    await s.anew(FILES)
    let asked = 0
    s.env.limits = { ...s.env.limits, againMs: 5 }
    s.before = (channel) => (channel === 'codeGraph:unused' && ++asked < 4 ? { state: 'building', phase: 'parsing', current: asked, total: 3 } : undefined)
    s.graph = graph([])
    const id = await s.begin({ search: 'unused_code' })
    await s.settle()
    expect([asked, (await s.call('GET', `/${id}`)).body.status]).toEqual([4, 'completed'])
    s.before = () => undefined
    for (const [answer, reason] of [[{ state: 'failed', code: 'memory' }, 'code_graph_failed'], [{ state: 'failed', code: 'off' }, 'code_graph_off'], [graph([], { graph: { commit: null, builtAt: 1, files: 1, newer: false } }), 'code_graph_failed']] as const) {
      s.graph = answer
      const id = await s.begin({ search: 'unused_code' })
      await s.settle()
      expect((await s.call('GET', `/${id}`)).body).toMatchObject({ status: 'stopped', reason, mayContinue: true })
    }
  })
  test('the limit has no room for all of it: what nobody looked for users of is named, shown nowhere, and can go on', async () => {
    const names = Array.from({ length: 20 }, (_, i) => `piece${i}`)
    await s.anew({ 'src/a.ts': file(names.slice(0, 10)), 'src/b.ts': file(names.slice(10)) })
    s.graph = graph(names.map((name, i) => thing(name, i < 10 ? 'src/a.ts' : 'src/b.ts', (i % 10) * 3 + 1)))
    s.cost.disprove = 0.4
    s.env.limits = { ...s.env.limits, questionsAtOnce: 1 }
    const id = await s.begin({ search: 'unused_code', limitUsd: 0.5 })
    await s.settle()
    const { body } = await s.call('GET', `/${id}`)
    expect(body).toMatchObject({ status: 'completed', reason: 'limit_reached', mayContinue: true, counts: { holds: 8, unchecked: 12, parts: 3, partsRead: 1 } })
    expect(body.notReadParts.map((one: any) => one.why)).toEqual(['limit', 'limit'])
    expect((await s.call('POST', `/${id}/continue`, { limitUsd: 5 })).status).toBe(202)
    await s.settle()
    expect((await s.call('GET', `/${id}`)).body).toMatchObject({ status: 'completed', reason: null, counts: { holds: 20, unchecked: 0, added: 20 } })
    expect(await s.titles()).toHaveLength(20)
  })
  test('it needs the code graph and the default branch', async () => {
    await s.anew(FILES)
    s.git.branches.set('release/1', s.git.branches.get('main')!)
    expect(await s.call('POST', '', { repositoryId: s.repositoryId, search: 'unused_code', scope: 'all', limitUsd: 5, branch: 'release/1' })).toMatchObject({ status: 400 })
    const graph = async (enabled: boolean) => {
      await changeFlag(s.w.t.db, 'cloud.code_graph', () => ({ enabled, percent: enabled ? 100 : 0 }), { audit: s.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'A test of the searches' })
      await s.w.deps.flags.refresh()
    }
    await graph(false)
    expect(await s.call('POST', '', { repositoryId: s.repositoryId, search: 'unused_code', scope: 'all', limitUsd: 5 })).toMatchObject({ status: 409, body: { error: { details: { reason: 'no_code_graph' } } } })
    await graph(true)
    const { settings } = await of('unused_code')
    const { changedAt: _, nextAt: __, ...body } = settings
    expect((await s.call('PUT', `/repositories/${s.repositoryId}/unused_code`, { ...body, beforeVersion: true })).status).toBe(400)
    expect((await s.call('PUT', `/repositories/${s.repositoryId}/unused_code`, { ...body, atNight: true })).status).toBe(200)
  })
})

test('the four searches of a repository have settings and searches of their own, at the same time', async () => {
  await s.anew({ 'src/orders/routes.ts': ORDERS })
  s.graph = { state: 'answered', graph: { commit: s.git.branches.get('main'), builtAt: 1, files: 1, newer: false }, found: [], foundTotal: 0, named: [], namedTotal: 0, startable: [], startableTotal: 0, files: 1, cut: false }
  const ids = []
  for (const search of ['weaknesses', 'slow_places', 'unused_code', 'missing_tests', 'barriers']) ids.push(await s.begin({ search }))
  await s.settle()
  await s.after(120_000)
  for (const id of ids) expect((await s.call('GET', `/${id}`)).body.status).toBe('completed')
  expect((await s.call('GET', `/repositories/${s.repositoryId}`)).body.searches.map((one: any) => [one.search, one.latest?.status])).toEqual([['weaknesses', 'completed'], ['slow_places', 'completed'], ['unused_code', 'completed'], ['missing_tests', 'completed'], ['barriers', 'completed']])
  const steps = new Set<Step>(s.questions.map((q) => q.step))
  expect(steps.has('follow')).toBe(true)
})
