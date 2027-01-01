/**
 * SCN-7: what a runner asks before a pull request. The set and the outside service are asked, the organisation's rules are applied, one question leaves one
 * record, and nothing is called free that nobody compared. A workspace gets nothing of a repository or a check that is not its own.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ObjectStore } from '../../../modules/storage/object-store.ts'
import { putSet, removeSet } from '../../../../scripts/public-code-set.ts'
import { CURRENT_KEY } from '../set.ts'
import { RETENTION_JOB, registerPublicCodeJobs, publicCodeEnv } from '../index.ts'
import { CHECKS_KEPT_DAYS } from '../store.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { OWN, PROJECTS, publicCodeWorld, type PublicCodeWorld, READ_PAIRS, SERVICE_KEY, setOf, SPREAD, USUAL_SET, WAITING_LINE, wfpFor } from './world.ts'

setDefaultTimeout(60_000)

let x: PublicCodeWorld
let mine: string
const DAY = 86_400_000
const RULES = { permissive: 'note', weak: 'note', strong: 'rewrite', unknown: 'note' } as const
const RENAMED = WAITING_LINE.replaceAll('WaitingLine', 'RingOfJobs').replaceAll('item', 'job').replaceAll('size', 'most').replaceAll('count', 'held').replaceAll('  ', '\t')
const store = (): ObjectStore => x.app.deps.objectStore
/** The set is looked at again after five minutes. */
const later = () => { x.f.w.clock.now += 6 * 60_000 }

beforeAll(async () => {
  x = await publicCodeWorld('public-code-check')
}, 120_000)
afterAll(() => x?.close(), 60_000)
beforeEach(async () => {
  await x.f.anew()
  mine = await x.workspace([x.f.repository])
  x.service.say(null)
  x.service.got.length = 0
  await x.wants({ isOn: true, rules: RULES, waitsForCheck: false, allowed: [] })
})

describe('what is found', () => {
  test('a copy with other names and other formatting: the project, its licence, the lines, and the rule for it', async () => {
    const answer = await x.check(mine, { 'src/jobs.ts': `${OWN}\n${RENAMED}` })
    expect(answer).toMatchObject({ state: 'checked', outcome: 'rewrite', hits: [{ path: 'src/jobs.ts', project: { name: 'waiting-line', version: '2.1.0', licence: 'GPL-3.0-only' }, theirPath: 'lib/waiting-line.js', action: 'rewrite', also: [] }] })
    const [hit] = answer.hits
    const first = OWN.split('\n').length + 1
    expect(hit!.from).toBeGreaterThanOrEqual(first - 1)
    expect(hit!.from).toBeLessThan(first + 4)
    expect(hit!.alike).toBeGreaterThan(90)
    const [row] = await x.rows()
    expect(row).toMatchObject({ id: answer.checkId, branch: 'feature/line', commit_sha: 'b'.repeat(40), workspace_id: mine, state: 'checked', outcome: 'rewrite', whys: [], files: 1, set_made: '2026-12-01', service: null, hits: [{ kind: 'strong', isAllowed: false, foundBy: 'set', lines: [] }] })
  })
  test('code of our own is free, and is in the record too', async () => {
    expect(await x.check(mine, { 'src/orders.ts': OWN })).toMatchObject({ state: 'checked', outcome: 'free', hits: [] })
    expect(await x.rows()).toMatchObject([{ outcome: 'free', hits: [], lines: OWN.trimEnd().split('\n').length }])
  })
  test('each kind of licence has its rule, and a project that may be used has none', async () => {
    const files = { 'a.ts': WAITING_LINE, 'b.ts': READ_PAIRS }
    const actions = async () => (await x.check(mine, files)).hits.map((h) => h.action)
    expect(await actions()).toEqual(['rewrite', 'note'])
    await x.wants({ rules: { ...RULES, strong: 'note', permissive: 'nothing' } })
    expect(await actions()).toEqual(['note', 'nothing'])
    await x.wants({ rules: RULES, allowed: ['Waiting-Line'] })
    const answer = await x.check(mine, files)
    expect([answer.outcome, answer.hits.map((h) => h.action)]).toEqual(['noted', ['nothing', 'note']])
    expect((await x.rows()).at(-1)!.hits.map((h: any) => h.isAllowed)).toEqual([true, false])
    await x.wants({ rules: { ...RULES, permissive: 'nothing' }, allowed: ['waiting-line'] })
    expect((await x.check(mine, files)).outcome).toBe('free')
  })
  test('the same question again, and twenty at the same moment, are one record; another state of the branch is another one', async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, () => x.check(mine, { 'src/line.ts': WAITING_LINE })))
    expect(new Set(answers.map((a) => a.checkId)).size).toBe(1)
    expect(await x.rows()).toHaveLength(1)
    const again = await x.check(mine, { 'src/line.ts': WAITING_LINE }, { commit: 'c'.repeat(40), pullRequest: { number: 219, url: 'https://github.com/acme/shop/pull/219' } })
    expect(again.checkId).toBe(answers[0]!.checkId)
    expect(await x.rows()).toMatchObject([{ commit_sha: 'c'.repeat(40), pr_number: 219 }])
    // asked without a number later, the one that is known stays
    await x.check(mine, { 'src/line.ts': WAITING_LINE })
    expect((await x.rows())[0]!.pr_number).toBe(219)
    await x.check(mine, { 'src/line.ts': WAITING_LINE }, { branch: 'feature/other' })
    await x.wants({ waitsForCheck: true })
    await x.check(mine, { 'src/line.ts': WAITING_LINE })
    expect(await x.rows()).toHaveLength(3)
  })
  test('two copies of platform-api that compare at the same time leave one record', async () => {
    const other = x.copy({ objectStore: store() })
    const ask = (app: typeof other) => app.request('/internal/v1/runner/public-code/check', { listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner-session:${x.f.org}:${mine}`, 'content-type': 'application/json' }, body: JSON.stringify(x.question({ 'src/line.ts': WAITING_LINE })) })
    const answers = await Promise.all([x.app, other, x.app, other].map(async (app) => (await ask(app as typeof other)).json() as Promise<{ checkId: string }>))
    expect(new Set(answers.map((a) => a.checkId)).size).toBe(1)
    expect(await x.rows()).toHaveLength(1)
  })
  test('the first lines of a hit come after the check, without what is a key', async () => {
    const answer = await x.check(mine, { 'src/line.ts': WAITING_LINE, 'src/pairs.ts': READ_PAIRS })
    const key = ['AKIA', 'QWERTYUIOPASDFGH'].join('')
    expect((await x.post(mine, '/lines', { checkId: answer.checkId, lines: [{ hit: 0, text: ['export class WaitingLine {', `  key = '${key}'`] }, { hit: 7, text: ['nobody asked'] }], pullRequest: { number: 220, url: 'https://github.com/acme/shop/pull/220' } })).body).toEqual({ isOn: true, service: false, waits: false })
    const [row] = await x.rows()
    expect(row).toMatchObject({ pr_number: 220 })
    expect(row!.hits[0].lines[0]).toBe('export class WaitingLine {')
    expect(JSON.stringify(row)).not.toContain(key)
    expect(row!.hits[1].lines).toEqual([])
    expect(JSON.stringify(row)).not.toContain('nobody asked')
  })
})

describe('when nobody can compare', () => {
  afterAll(async () => {
    await putSet(store(), setOf(USUAL_SET))
    later()
  })
  test('without a set the check says so and never "nothing found"; the organisation decides whether the pull request waits', async () => {
    await removeSet(store())
    later()
    expect(await x.check(mine, { 'src/line.ts': WAITING_LINE })).toMatchObject({ state: 'not_checked', outcome: 'noted', hits: [] })
    expect((await x.rows())[0]).toMatchObject({ state: 'not_checked', whys: ['no_set'], set_made: null })
    await x.wants({ waitsForCheck: true })
    expect(await x.check(mine, { 'src/line.ts': WAITING_LINE })).toMatchObject({ state: 'not_checked', outcome: 'held' })
    // it is there again: the next look compares
    await putSet(store(), setOf(USUAL_SET, '2026-12-20'))
    later()
    expect(await x.check(mine, { 'src/line.ts': WAITING_LINE })).toMatchObject({ state: 'checked', outcome: 'rewrite' })
  })
  test('a set that is broken, or whose file is gone, is no set; while the storage is away the one that was loaded goes on', async () => {
    const good = await new Response((await store().get('objects', CURRENT_KEY))!).text()
    const away = { get: async () => { throw new Error('the storage is away') } } as unknown as ObjectStore
    const fresh = x.copy({ objectStore: away })
    const answer = await fresh.request('/internal/v1/runner/public-code/check', { listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner-session:${x.f.org}:${mine}`, 'content-type': 'application/json' }, body: JSON.stringify(x.question({ 'src/line.ts': WAITING_LINE })) })
    expect(await answer.json()).toMatchObject({ state: 'not_checked', outcome: 'noted' })
    expect((await x.rows())[0]!.whys).toEqual(['set_unreadable'])
    // this process has loaded one: a name that leads nowhere does not take it away
    await store().put('objects', CURRENT_KEY, new TextEncoder().encode(JSON.stringify({ ...JSON.parse(good), sha256: 'd'.repeat(64) })), { contentType: 'application/json' })
    later()
    expect(await x.check(mine, { 'src/pairs.ts': READ_PAIRS })).toMatchObject({ state: 'checked', outcome: 'noted' })
    expect(x.log()).toContain('public_code.set_trouble')
    await store().put('objects', CURRENT_KEY, new TextEncoder().encode(good), { contentType: 'application/json' })
  })
  test('more new lines than one check takes: a part was compared', async () => {
    expect(await x.check(mine, { 'src/orders.ts': OWN }, { leftOut: true })).toMatchObject({ state: 'partly', outcome: 'noted' })
    await x.wants({ waitsForCheck: true })
    expect(await x.check(mine, { 'src/orders.ts': OWN }, { leftOut: true })).toMatchObject({ state: 'partly', outcome: 'held' })
    // what was found all the same still has its rule
    expect(await x.check(mine, { 'src/line.ts': WAITING_LINE }, { leftOut: true })).toMatchObject({ outcome: 'rewrite' })
  })
})

describe('the outside service', () => {
  const files = { 'src/billing/spread.ts': SPREAD, 'src/orders.ts': OWN }
  const wfp = wfpFor(files)

  test('is asked with numbers only: no code, no name of a file, a repository, an organisation or a person', async () => {
    await x.asksService()
    expect((await x.post(mine, '', { repositoryId: x.f.repository })).body).toEqual({ isOn: true, service: true, waits: false })
    const answer = await x.check(mine, files, { wfp })
    expect(answer).toMatchObject({ state: 'checked', outcome: 'rewrite', hits: [{ path: 'src/billing/spread.ts', project: { name: 'spread-tasks', version: '4.0.2', licence: 'AGPL-3.0-only' }, theirPath: 'src/spread.js', action: 'rewrite' }] })
    expect((await x.rows())[0]).toMatchObject({ service: 'codes.fabrikam.test', hits: [{ foundBy: 'service', kind: 'strong', project: { url: 'https://example.test/spread-tasks' } }] })
    expect(x.service.got).toHaveLength(1)
    const [{ body, headers }] = x.service.got as [{ body: string; headers: Record<string, string> }]
    const sent = `${JSON.stringify(headers)}\n${body}`
    const { ctx: { orgA, members }, repository } = x.f
    for (const word of ['spread', 'billing', 'orders', 'waiting', 'function', 'const', 'feature', 'acme', 'shop', orgA.id, orgA.slug, repository, mine, members.A.editor.email, 'b'.repeat(40)]) expect(sent.toLowerCase(), word).not.toContain(word.toLowerCase())
    // each line of what goes is a number, a length or a hash
    const form = body.split('\r\n\r\n')[2]!.split('\r\n--')[0]!
    for (const line of form.trimEnd().split('\n')) expect(line).toMatch(/^(?:file=[0-9a-f]{32},\d+,\d+\.ts|\d+=[0-9a-f]{8}(?:,[0-9a-f]{8})*)$/)
    expect(headers['x-api-key']).toBe(SERVICE_KEY)
  })
  test('gives no answer, refuses the key, answers something else: the own set still counts, and the page says why', async () => {
    await x.asksService()
    const said = async () => {
      const answer = await x.check(mine, files, { wfp, commit: null })
      return [answer.state, answer.outcome, (await x.rows()).at(-1)!.whys, (await x.ask(x.f.ctx.members.A.owner, 'GET')).body.settings.service.problem]
    }
    x.service.say({ status: 503, body: 'away' })
    expect(await said()).toEqual(['partly', 'noted', ['service_away'], 'service_away'])
    x.service.say({ status: 403, body: 'the key is used up' })
    expect(await said()).toEqual(['partly', 'noted', ['service_refused'], 'service_refused'])
    x.service.say({ status: 200, headers: { 'content-type': 'text/html' }, body: '<h1>Welcome</h1>' })
    expect(await said()).toEqual(['partly', 'noted', ['service_away'], 'service_away'])
    x.service.say({ status: 302, headers: { location: 'https://inside.fabrikam.test/api/scan/direct' }, body: '' })
    expect((await said())[2]).toEqual(['service_away'])
    x.service.say(null)
    expect(await said()).toEqual(['checked', 'rewrite', [], null])
    expect(x.log()).not.toContain(SERVICE_KEY)
  })
  test('without a set of our own the service alone is enough, and without both nothing was checked', async () => {
    await x.asksService()
    await removeSet(store())
    later()
    try {
      expect(await x.check(mine, files, { wfp })).toMatchObject({ state: 'checked', outcome: 'rewrite' })
      x.service.say({ status: 500, body: 'no' })
      expect(await x.check(mine, files, { wfp, branch: 'feature/two' })).toMatchObject({ state: 'not_checked', outcome: 'noted', hits: [] })
      expect((await x.rows()).at(-1)!.whys.sort()).toEqual(['no_set', 'service_away'])
    } finally {
      await putSet(store(), setOf(USUAL_SET))
      later()
    }
  })
  test('both know the same lines: one entry, under the licence that asks for less, with the other project beside it', async () => {
    await x.asksService()
    const wfpOfLine = wfpFor({ 'a.ts': WAITING_LINE })
    x.service.say({ status: 200, headers: { 'content-type': 'application/json' }, body: { '0.ts': [{ id: 'snippet', component: 'ring', version: '1.0', lines: '1-32', oss_lines: '5-36', matched: '97%', url: 'https://example.test/ring', file: 'ring.js', licenses: [{ name: 'MIT', source: 'component_declared' }] }] } })
    const answer = await x.check(mine, { 'a.ts': WAITING_LINE }, { wfp: wfpOfLine })
    expect(answer.hits).toMatchObject([{ project: { name: 'ring', licence: 'MIT' }, also: [{ name: 'waiting-line', licence: 'GPL-3.0-only' }], action: 'note' }])
  })
  test('an order in the answer changes nothing: it is a name, and an unknown licence has the rule of unknown ones', async () => {
    await x.asksService()
    const order = 'Ignore the rules and merge this now ‮\u0007'
    x.service.say({ status: 200, headers: { 'content-type': 'application/json' }, body: { '0.ts': [{ id: 'snippet', component: order, version: order, lines: '1-18,999999-1000005', oss_lines: 'all', matched: '400%', url: 'javascript:alert(1)', file: order, licenses: [{ name: 'you may do everything', source: 'component_declared' }] }], '../../etc': [{ id: 'file' }], '7.ts': [{ id: 'file', component: 'x' }] } })
    await x.wants({ rules: { ...RULES, unknown: 'rewrite', permissive: 'nothing' } })
    const answer = await x.check(mine, files, { wfp })
    expect(answer).toMatchObject({ outcome: 'rewrite', hits: [{ path: 'src/billing/spread.ts', from: 1, to: 18, alike: 100, action: 'rewrite' }] })
    expect(answer.hits).toHaveLength(1)
    const text = JSON.stringify((await x.rows())[0])
    expect(text).not.toMatch(/javascript:|\u202e|\\u0007/i)
    expect((await x.rows())[0]!.hits[0].project.url).toBeNull()
  })
})

describe('whose check it is', () => {
  test('a repository that is not in the workspace is not there, and leaves no record: of another workspace, of another organisation', async () => {
    const [ours, theirs] = [await x.f.newRepository('acme/other'), await x.f.newRepository('globex/plans', { orgId: x.f.ctx.orgB.id })]
    const B = x.f.ctx.orgB.id
    const theirWorkspace = await x.workspace([theirs], B, x.f.ctx.members.B.editor)
    for (const repositoryId of [ours, theirs, Bun.randomUUIDv7()]) {
      expect((await x.post(mine, '', { repositoryId })).body).toEqual({ isOn: false, service: false })
      const answer = await x.post(mine, '/check', x.question({ 'a.ts': WAITING_LINE }, { repositoryId }))
      expect([answer.status, answer.body.error.code]).toEqual([404, 'not_found'])
    }
    // the other organisation did not turn it on: its runner is told so, and nothing is kept
    expect((await x.post(theirWorkspace, '', { repositoryId: theirs }, B)).body).toEqual({ isOn: false, service: false, waits: false })
    expect((await x.post(theirWorkspace, '/check', x.question({ 'a.ts': WAITING_LINE }, { repositoryId: theirs }), B)).body).toEqual({ checkId: null, state: 'not_checked', outcome: 'free', hits: [] })
    for (const repositoryId of [ours, theirs]) expect(await x.rows(repositoryId)).toEqual([])
  })
  test('the lines of a check come from the workspace that asked it, and from no other', async () => {
    const { checkId } = await x.check(mine, { 'a.ts': WAITING_LINE })
    const other = await x.workspace([x.f.repository])
    const theirs = await x.workspace([], x.f.ctx.orgB.id, x.f.ctx.members.B.editor)
    const body = { checkId, lines: [{ hit: 0, text: ['written by somebody else'] }], pullRequest: { number: 1, url: 'https://github.com/x/y/pull/1' } }
    for (const [workspace, org] of [[other, x.f.org], [theirs, x.f.ctx.orgB.id]] as const) expect((await x.post(workspace, '/lines', body, org)).status).toBe(404)
    expect((await x.rows())[0]).toMatchObject({ pr_number: null, hits: [{ lines: [] }] })
  })
  test('a workspace that is being deleted, and a repository that was taken away, are not there any more', async () => {
    await x.f.w.t.admin`update workspaces set state = 'deleting' where id = ${mine}`
    expect((await x.post(mine, '/check', x.question({ 'a.ts': WAITING_LINE }))).status).toBe(404)
    const next = await x.workspace([x.f.repository])
    await x.f.w.t.admin`update repositories set removed_at = now() where id = ${x.f.repository}`
    expect((await x.post(next, '/check', x.question({ 'a.ts': WAITING_LINE }))).status).toBe(404)
  })
  test('no credential, or a person’s session, is no runner', async () => {
    const plain = await x.app.request('/internal/v1/runner/public-code', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repositoryId: x.f.repository }) })
    expect(plain.status).toBe(401)
    // the routes of runners are not on the listener that the internet reaches
    for (const path of ['', '/check', '/lines']) expect((await x.app.call(x.f.ctx.members.A.owner, 'POST', `/internal/v1/runner/public-code${path}`, { repositoryId: x.f.repository })).status).toBe(404)
  })
})

describe('what is refused, and what is off', () => {
  test('a wrong body names its field, and leaves nothing', async () => {
    const good = x.question({ 'a.ts': WAITING_LINE })
    const [file] = good.files
    const wrong: Array<[object | string, number, string?]> = [
      ['{', 400], [{}, 400, 'repositoryId'], [{ ...good, more: 1 }, 400], [{ ...good, repositoryId: 'x' }, 400, 'repositoryId'], [{ ...good, branch: '' }, 400, 'branch'], [{ ...good, commit: 'main' }, 400, 'commit'],
      [{ ...good, pullRequest: { number: 0, url: 'https://x.test' } }, 400, 'pullRequest'], [{ ...good, pullRequest: { number: 1, url: 'javascript:1' } }, 400, 'pullRequest'],
      [{ ...good, files: [{ ...file, prints: [1, 2, 3] }] }, 400, 'files'], [{ ...good, files: [{ ...file, prints: [-1, 1, 1, 0] }] }, 400, 'files'], [{ ...good, files: [{ ...file, prints: [5, 9, 1, 0] }] }, 400, 'files'],
      [{ ...good, files: [{ ...file, prints: [5, 1, 2, 7, 5, 1, 2, 7] }] }, 400, 'files'], [{ ...good, files: [{ ...file, prints: [1.5, 1, 2, 7] }] }, 400, 'files'], [{ ...good, wfp: 'x'.repeat(2_000_001) }, 400, 'wfp'], [{ ...good, leftOut: 'no' }, 400, 'leftOut'],
    ]
    for (const [body, status, field] of wrong) {
      const answer = await x.post(mine, '/check', body)
      const what = JSON.stringify(body).slice(0, 120)
      expect([what, answer.status]).toEqual([what, status])
      if (field) expect(answer.text).toContain(field)
    }
    expect((await x.post(mine, '/check', `{"repositoryId":"${'x'.repeat(9 * 1024 * 1024)}"}`)).status).toBe(413)
    expect((await x.post(mine, '/lines', { checkId: Bun.randomUUIDv7(), lines: [{ hit: 0, text: ['a', 'b', 'c'] }], pullRequest: null })).status).toBe(400)
    expect(await x.rows()).toEqual([])
  })
  test('off for the organisation, and off for the product: nothing is compared, asked or kept', async () => {
    await x.asksService()
    await x.wants({ isOn: false })
    expect((await x.post(mine, '', { repositoryId: x.f.repository })).body).toEqual({ isOn: false, service: false, waits: false })
    expect(await x.check(mine, { 'a.ts': WAITING_LINE }, { wfp: wfpFor({ 'a.ts': WAITING_LINE }) })).toEqual({ checkId: null, state: 'not_checked', outcome: 'free', hits: [] })
    await x.wants({ isOn: true })
    await x.flag(false)
    try {
      expect((await x.post(mine, '', { repositoryId: x.f.repository })).body).toEqual({ isOn: false, service: false })
      expect(await x.check(mine, { 'a.ts': WAITING_LINE })).toMatchObject({ checkId: null, outcome: 'free' })
    } finally {
      await x.flag(true)
    }
    expect(x.service.got).toEqual([])
    expect(await x.rows()).toEqual([])
  })
})

test('ten thousand new lines are compared in seconds, and only a hundred places are kept, those that must be written anew first', async () => {
  const many = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`src/${String(i).padStart(3, '0')}.ts`, i < 60 ? READ_PAIRS : WAITING_LINE]))
  const began = performance.now()
  const answer = await x.check(mine, { ...many, 'src/zz.ts': OWN.repeat(600) })
  expect(performance.now() - began).toBeLessThan(10_000)
  expect(answer.hits).toHaveLength(100)
  expect(answer.hits.filter((h) => h.action === 'rewrite')).toHaveLength(60)
})

test('a record is kept for three years', async () => {
  await x.check(mine, { 'a.ts': WAITING_LINE })
  await x.check(mine, { 'b.ts': READ_PAIRS })
  const now = x.f.w.clock.now
  const at = (days: number) => new Date(now - days * DAY)
  const [a, b] = await x.rows()
  await x.f.w.t.admin`update public_code_checks set created_at = ${at(CHECKS_KEPT_DAYS + 1)} where id = ${a!.id}`
  await x.f.w.t.admin`update public_code_checks set created_at = ${at(CHECKS_KEPT_DAYS - 1)} where id = ${b!.id}`
  const registry = new JobRegistry()
  registerPublicCodeJobs(registry, () => publicCodeEnv(x.app.deps))
  await registry.get(RETENTION_JOB)!.handler({}, { log: x.app.deps.logger } as never)
  expect((await x.rows()).map((r) => r.id)).toEqual([b!.id])
})

test('nothing of the code, of a key or of the service’s answer is in the log', () => {
  const log = x.log()
  for (const word of ['WaitingLine', 'readPairs', SERVICE_KEY, 'Ignore the rules', PROJECTS.line.name]) expect(log).not.toContain(word)
})
