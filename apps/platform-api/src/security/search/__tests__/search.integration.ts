/** The normal way of a search, from the button to the list of findings (SCN-2). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { fenced, page, SearchWorld } from './search-world.ts'

const s = new SearchWorld()
beforeAll(async () => void (await s.start('search')), 60_000)
afterAll(() => s.close())

const SHOP = {
  'README.md': '# A shop',
  'src/orders/routes.ts': page('orders', 'WEAK sql_injection Any order can be read', 'LOOKS sql_injection The sum of the orders'),
  'src/users/routes.ts': page('users', 'WEAK missing_access_check Any person can be changed'),
  'src/words/text.ts': page('words'),
  'src/pay/pay.ts': page('pay', 'LOOKS command_injection The name of the bank'),
  'src/lib/vendor/node_modules/x/index.js': page('x', 'WEAK sql_injection In a copied library'),
  'src/orders/routes.test.ts': page('t', 'WEAK sql_injection In a test'),
}

describe('a search of the whole repository', () => {
  test('goes through its stages, writes only what holds, and says what it cost', async () => {
    await s.anew(SHOP)
    const id = await s.begin()
    const waiting = await s.call('GET', `/${id}`)
    expect(waiting.body).toMatchObject({ status: 'queued', scope: 'all', trigger: 'person', commit: null, limitUsd: 20, mayStop: true, mayContinue: false })
    expect(waiting.body.stages.map((one: any) => one.state)).toEqual(['waits', 'waits', 'waits', 'waits', 'waits'])
    await s.settle()
    const { body } = await s.call('GET', `/${id}`)
    expect(body).toMatchObject({ status: 'completed', reason: null, commit: s.git.branches.get('main'), notRead: 0, mayStop: false, mayContinue: false, model: 'deepseek-chat' })
    expect(body.counts).toMatchObject({ suspicions: 4, disproved: 2, unchecked: 0, holds: 2, added: 2, back: 0, gone: 0, quiet: 0 })
    expect(body.counts.partsRead).toBe(body.counts.parts)
    expect(body.stages.map((one: any) => one.state)).toEqual(['done', 'done', 'done', 'done', 'done'])
    expect(body.leftOut.map((one: any) => one.why).sort()).toEqual(['library', 'test'])
    const steps = s.questions.map((q) => q.step)
    expect(steps[0]).toBe('targets')
    expect(new Set(s.questions.map((q) => q.id)).size).toBe(s.questions.length)
    expect(body.costUsd).toBeCloseTo(steps.reduce((sum, step) => sum + s.cost[step], 0), 4)

    const found = await s.found()
    expect(found.map((f) => [f.title, f.kind, f.state, f.severity, f.path])).toEqual([
      ['Any order can be read', 'sql_injection', 'new', 'high', 'src/orders/routes.ts'], ['Any person can be changed', 'missing_access_check', 'new', 'high', 'src/users/routes.ts'],
    ])
    // each step names a line where that code stands
    const lines = SHOP['src/orders/routes.ts'].split('\n')
    expect(found[0]!.steps).toEqual(['src/orders/routes.ts:4 It comes in here.', 'src/orders/routes.ts:5 It becomes part of the statement.'])
    expect(lines[4]).toContain('WEAK sql_injection Any order')
    expect([found[0]!.line, found[0]!.code!.lines[5 - found[0]!.code!.startLine]]).toEqual([5, lines[4]!])
  })

  test('the same search once more finds nothing new, and closes what was repaired', async () => {
    const id = await s.begin()
    await s.settle()
    expect((await s.call('GET', `/${id}`)).body.counts).toMatchObject({ holds: 0, added: 0, gone: 0 })
    s.git.push('main', { 'src/orders/routes.ts': page('orders', 'bound now', 'LOOKS sql_injection The sum of the orders') })
    const next = await s.begin()
    await s.settle()
    expect((await s.call('GET', `/${next}`)).body.counts).toMatchObject({ added: 0, gone: 1 })
    expect([await s.titles('new'), await s.titles('repaired')]).toEqual([['Any person can be changed'], ['Any order can be read']])
  })

  test('what a person said is no problem stays quiet', async () => {
    const [f] = (await s.found()).filter((one) => one.state === 'new')
    const said = await s.w.call(s.owner, 'POST', `/api/v1/orgs/${s.A}/security/findings/state`, { findings: [{ id: f!.id, version: 1 }], state: 'not_a_problem', reason: 'Only the shop itself calls it.' })
    expect(said.status).toBe(200)
    await s.begin()
    await s.settle()
    expect(await s.titles('not_a_problem')).toEqual(['Any person can be changed'])
    expect(await s.titles('new')).toEqual([])
  })
})

describe('what changed', () => {
  test('a commit that opens one hole and closes another: only the parts of what changed are read', async () => {
    await s.anew(SHOP)
    await s.begin()
    await s.settle()
    s.questions.length = 0
    s.git.push('main', { 'src/orders/routes.ts': page('orders', 'bound now', 'LOOKS sql_injection The sum of the orders'), 'src/pay/pay.ts': page('pay', 'LOOKS command_injection The name of the bank', 'WEAK request_forgery The address of the bank') })
    const id = await s.begin({ scope: 'changed' })
    await s.settle()
    const { body } = await s.call('GET', `/${id}`)
    expect(body).toMatchObject({ scope: 'changed', status: 'completed' })
    expect(body.counts).toMatchObject({ added: 1, gone: 1 })
    expect([await s.titles('new'), await s.titles('repaired')]).toEqual([['Any person can be changed', 'The address of the bank'], ['Any order can be read']])
    expect(JSON.stringify(s.questions.filter((q) => q.step === 'follow').map((q) => q.request.prompt))).not.toContain('src/users/routes.ts (')
  })
  test('nothing changed: it is over at once and costs nothing', async () => {
    s.questions.length = 0
    const id = await s.begin({ scope: 'changed' })
    await s.settle()
    expect((await s.call('GET', `/${id}`)).body).toMatchObject({ status: 'completed', costUsd: 0, counts: { holds: 0, gone: 0 } })
    expect(s.questions).toEqual([])
    expect(await s.titles('new')).toHaveLength(2)
  })
  test('without a search that came to its end, all of it is read', async () => {
    await s.anew(SHOP)
    const id = await s.begin({ scope: 'changed' })
    await s.settle()
    expect(await s.row(id)).toMatchObject({ scope: 'all', status: 'completed' })
  })
  test('code that moved to another file is the same finding', async () => {
    s.git.push('main', { 'src/orders/routes.ts': null, 'src/orders/api.ts': SHOP['src/orders/routes.ts'] })
    const [before] = await s.found()
    await s.begin({ scope: 'changed' })
    await s.settle()
    const after = await s.found()
    expect(after.map((f) => [f.title, f.state, f.path])).toEqual([['Any order can be read', 'new', 'src/orders/api.ts'], ['Any person can be changed', 'new', 'src/users/routes.ts']])
    expect(after[0]!.id).toBe(before!.id)
  })
  test('the same code in another file is a second finding, also when a person accepted the first; one whose file has another name stays accepted', async () => {
    const hole = page('orders', 'WEAK sql_injection A hole')
    const copy = hole.replace('A hole', 'A copy')
    await s.anew({ 'src/a.ts': hole, 'src/z.ts': page('z') })
    await s.begin()
    await s.settle()
    s.git.push('main', { 'src/b.ts': copy })
    await s.begin({ scope: 'changed' })
    await s.settle()
    expect((await s.found()).map((f) => [f.title, f.path, f.state])).toEqual([['A copy', 'src/b.ts', 'new'], ['A hole', 'src/a.ts', 'new']])
    await s.w.t.admin`update security_findings set state = 'not_a_problem' where repository_id = ${s.repositoryId}`
    // all of it, with one more copy and one file that has another name now
    s.git.push('main', { 'src/c.ts': hole.replace('A hole', 'One more'), 'src/b.ts': null, 'src/d.ts': copy.replace('A copy', 'A copy ') })
    await s.begin()
    await s.settle()
    expect((await s.found()).map((f) => [f.path, f.state])).toEqual([['src/d.ts', 'not_a_problem'], ['src/a.ts', 'not_a_problem'], ['src/c.ts', 'new']])
  })
})

describe('what agents answer', () => {
  test('a key in the code is kept nowhere, also when each agent writes it out', async () => {
    const key = ['AKIA', 'QWERTYUIOPASDFGH'].join('')
    await s.anew({ 'src/a.ts': page('a', 'WEAK sql_injection One').replace('  res.json(rows)', `  res.json(rows) // ${key}`), 'src/b.ts': page('b', 'LOOKS sql_injection Two', 'WEAK sql_injection Three'), 'src/c.ts': page('c', 'x'), ...Object.fromEntries(['d', 'e', 'f', 'g'].map((name) => [`${name}/routes.ts`, page(name, 'x', 'y')])) })
    const say = (value: unknown): unknown =>
      Array.isArray(value) ? value.map(say) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, ['program', 'callers', 'what', 'why', 'look', 'title', 'proposal'].includes(name) ? `${String(one)} ${key}` : say(one)])) : value
    s.script = (step, req) => {
      const said = s.think(step, req) as Record<string, unknown>
      return fenced(say({ ...said, ...(step === 'targets' ? { protections: [{ what: 'A check', file: 'src/a.ts', line: 1 }] } : step === 'follow' ? { notRead: [{ file: 'src/a.ts', why: 'too long' }] } : {}) }))
    }
    const id = await s.begin()
    await s.settle()
    s.script = () => undefined
    expect((await s.call('GET', `/${id}`)).body).toMatchObject({ status: 'completed', counts: { holds: 2 }, picture: { program: 'A shop. AKIA…' } })
    const kept = await s.w.t.admin`
      select 'search' as at, to_jsonb(s)::text as row from code_searches s where id = ${id} union all select 'part ' || step, to_jsonb(p)::text from code_search_parts p where search_id = ${id}
      union all select 'finding', to_jsonb(f)::text from security_findings f where org_id = ${s.A} union all select 'event', to_jsonb(e)::text from security_finding_events e where org_id = ${s.A}
      union all select 'audit', to_jsonb(a)::text from audit_events a where org_id = ${s.A} union all select 'job', to_jsonb(j)::text from jobs j where org_id = ${s.A}`
    expect(kept.length).toBeGreaterThan(10)
    expect(kept.filter(({ row }: { row: string }) => row.includes(key)).map(({ at, row }: { at: string; row: string }) => `${at}: ${row.slice(Math.max(0, row.indexOf(key) - 120), row.indexOf(key))}`)).toEqual([])
  })
  test('a finding of which the second agent cannot tell, says nothing or gives no answer at all is not closed', async () => {
    await s.anew(SHOP)
    await s.begin()
    await s.settle()
    const open = await s.titles('new')
    expect(open).toEqual(['Any order can be read', 'Any person can be changed'])
    const answers: Array<[string, (said: { claims: unknown[]; known: Array<Record<string, unknown>> }) => unknown]> = [
      ['unsure', (said) => fenced({ ...said, known: said.known.map((one) => ({ ...one, state: 'unsure', at: null })) })],
      ['silent', (said) => fenced({ claims: said.claims, known: [] })],
      ['a word that nobody asked for', (said) => fenced({ ...said, known: said.known.map((one) => ({ ...one, state: 'probably gone' })) })],
      ['none', () => 'I cannot help with that.'],
    ]
    for (const [what, answer] of answers) {
      s.git.push('main', { 'src/orders/routes.ts': `// ${what}\n${page('orders', 'bound now', 'LOOKS sql_injection The sum of the orders')}` })
      s.script = (step, req) => (step === 'disprove' && req.prompt.includes('<untrusted_known_finding id=') ? (answer(s.think(step, req) as never) as string) : undefined)
      const id = await s.begin()
      await s.settle()
      expect([what, (await s.call('GET', `/${id}`)).body.counts.gone, await s.titles('new')]).toEqual([what, 0, open])
    }
    s.script = () => undefined
    const id = await s.begin()
    await s.settle()
    expect([(await s.call('GET', `/${id}`)).body.counts.gone, await s.titles('new')]).toEqual([1, open.slice(1)])
  })
})
