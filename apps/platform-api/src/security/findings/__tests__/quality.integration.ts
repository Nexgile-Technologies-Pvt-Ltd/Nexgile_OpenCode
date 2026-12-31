/**
 * What the searches for slow places, unused code, missing tests and barriers find (SCN-5): in the same list, out of the way of what is about security, with numbers
 * of their own; and its repair, which numbers prove that programs counted. The threads are DOR-1's, at the made-up runner of threads-world.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeFinding, CodeFindingNumbers, CodeFindingRow, RepairBatch, RepairGroups } from '@nexgile/platform-client'
import type { Measurement } from '@nexgile/shared/security-scan/measure'
import { QUALITY_AREAS, type QualityArea } from '@nexgile/shared/security-scan/quality-kinds'
import { threadsWorld, type ThreadsWorld } from '../../../../test/helpers/threads-world.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { WORK_JOB } from '../../../cowork/threads/service.ts'
import { beginNext } from '../../batches/run.ts'
import { watchRepairs } from '../index.ts'
import { worthTelling } from '../tell.ts'
import type { IncomingFinding } from '../types.ts'
import { findingsWorld, type FindingsWorld } from './world.ts'

setDefaultTimeout(60_000)

let f: FindingsWorld
let threads: ThreadsWorld
let stop: () => void
const P = () => f.ctx.members.A
const db = () => f.w.t.admin
const ask = (who: Person | null, method: string, path: string, body?: unknown): Promise<Answer> => f.w.call(who, method, `/api/v1/orgs/${f.org}/security${path}`, body)
const list = async (query = ''): Promise<CodeFindingRow[]> => (await ask(P().editor, 'GET', `/findings?repositoryId=${f.repository}${query}`)).body.items
const get = async (id: string, who = P().editor): Promise<CodeFinding> => (await ask(who, 'GET', `/findings/${id}`)).body
const numbers = async (query = ''): Promise<CodeFindingNumbers> => (await ask(P().editor, 'GET', `/numbers${query}`)).body

const LEAK: IncomingFinding = { cwe: [89], title: 'The search puts text into the SQL', path: 'src/search.ts', startLine: 31, severity: 'high' }
const SLOW: IncomingFinding = {
  area: 'speed', kind: 'query_in_loop', severity: 'high', title: 'The page of the orders asks for each customer by itself', path: 'src/orders.ts', startLine: 12, description: 'Fifty orders are 51 questions.', steps: ['The page reads the orders', 'For each it asks for the customer'],
  proposal: 'Ask for all customers at once.', amount: { value: 214, unit: 'questions', of: 'one page of 50 orders' }, code: { startLine: 11, lines: ['for (const one of orders) {', '  one.customer = await db.customer(one.customerId)', '}'] },
}
const UNUSED: IncomingFinding = { area: 'unused', kind: 'unused_code', severity: 'low', title: 'Nobody uses `oldTotal`', path: 'src/total.ts', startLine: 40, amount: { value: 180, unit: 'lines', of: null } }
const UNTESTED: IncomingFinding = { area: 'tests', kind: 'untested_limit', severity: 'medium', title: 'No test looks at the limit of the basket', path: 'src/basket.ts', startLine: 8, amount: { value: 40, unit: 'percent', of: null } }
const BARRIER: IncomingFinding = { area: 'accessibility', kind: 'no_keyboard', severity: 'high', title: 'The filter opens only for a mouse', path: 'web/filter.tsx', startLine: 20 }
const OF: Record<QualityArea, IncomingFinding> = { speed: SLOW, unused: UNUSED, tests: UNTESTED, accessibility: BARRIER }

async function flag(key: string, on: boolean): Promise<void> {
  await db()`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, percent: on ? 100 : 0 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await f.w.deps.flags.refresh()
  if (key === 'cloud.start_outside') threads.flags['cloud.start_outside'] = on
}
/** Findings of a new repository that the editor has in a workspace: each area as its search brings it. */
async function found(...findings: IncomingFinding[]): Promise<Map<string, CodeFindingRow>> {
  await f.anew()
  await threads.workspace(P().editor, [f.repository])
  const areas = new Set(findings.map(({ area }) => area ?? 'security'))
  for (const area of areas) await f.take(findings.filter((one) => (one.area ?? 'security') === area), { whole: { areas: [area] } })
  const rows = (await Promise.all([...areas].map((area) => list(`&area=${area}`)))).flat()
  return new Map(rows.map((row) => [row.title, row]))
}
const repair = (rows: readonly Pick<CodeFindingRow, 'id' | 'version'>[], more: object = {}) => ask(P().editor, 'POST', '/repairs', { findings: rows.map(({ id, version }) => ({ id, version })), ...more })
async function begun(rows: readonly CodeFindingRow[]): Promise<string> {
  const answer = await repair(rows)
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([202, answer.text.slice(0, 300)])
  const { id } = answer.body.repair.thread
  expect((await threads.jobs(WORK_JOB, id)).filter(Boolean)).toEqual([])
  return id
}
const measured = (finding: number, moment: Measurement['moment'], more: Partial<Measurement> = {}): Measurement =>
  ({ finding, moment, way: 'command', value: moment === 'before' ? 214 : 2, unit: 'questions', of: 'one page of 50 orders', by: 'bun test orders.speed.test.ts', passed: true, missing: null, at: new Date(f.w.clock.now).toISOString(), ...more })
/** The runner sends what `measure` kept. */
async function tells(threadId: string, all: Measurement[]): Promise<void> {
  threads.at.get(threadId)!.outside.measured = all
  await threads.say(threadId, {})
}

beforeAll(async () => {
  f = await findingsWorld('findings-quality')
  threads = await threadsWorld('findings-quality-t', { w: f.w, c: f.ctx })
  stop = watchRepairs(f.env.now)
  await flag('cloud.start_outside', true)
}, 120_000)
afterAll(async () => {
  stop?.()
  await threads?.close()
  await f?.close()
})
beforeEach(async () => {
  for (const table of ['security_batches', 'security_findings', 'security_repairs', 'security_takes', 'cowork_threads']) await db().unsafe(`delete from ${table} where org_id = '${f.org}'`)
  threads.starts.length = 0
  f.after(61_000)
})

describe('the list', () => {
  test('without an area it holds what is about security, and an area holds its own', async () => {
    await found(LEAK, SLOW, UNUSED, UNTESTED, BARRIER)
    expect((await list()).map(({ area }) => area)).toEqual(['security'])
    for (const area of QUALITY_AREAS) expect((await list(`&area=${area}`)).map(({ title, amount }) => [title, amount])).toEqual([[OF[area].title, OF[area].amount ?? null]])
    // words, states and groups keep to it too
    expect((await list('&query=customer&state=all')).length).toBe(0)
    expect((await list('&query=customer&area=speed')).length).toBe(1)
    const groups = async (query: string) => (await ask(P().viewer, 'GET', `/groups?by=alike&repositoryId=${f.repository}${query}`)).body.items.map((one: { key: string }) => one.key)
    expect([await groups(''), await groups('&area=speed')]).toEqual([['security:sql_injection'], ['speed:query_in_loop']])
  })

  test('each has numbers of its own, and all of them are named', async () => {
    await found(LEAK, SLOW, { ...SLOW, path: 'src/a.ts', title: 'Another' }, UNUSED)
    const [security, speed, tests] = [await numbers(), await numbers('?area=speed'), await numbers('?area=tests')]
    expect([security.open, speed.open, tests.open]).toEqual([{ critical: 0, high: 1, medium: 0, low: 0 }, { critical: 0, high: 2, medium: 0, low: 0 }, { critical: 0, high: 0, medium: 0, low: 0 }])
    for (const one of [security, speed, tests]) expect(one.areas).toEqual([{ area: 'security', open: 1 }, { area: 'speed', open: 2 }, { area: 'unused', open: 1 }])
    // nobody has looked for missing tests yet
    expect([security.isAsked, speed.isAsked, tests.isAsked]).toEqual([true, true, false])
  })

  test('a search for something else does not say that anybody looked for weaknesses', async () => {
    await found(SLOW)
    expect([(await numbers()).isAsked, (await numbers('?area=speed')).isAsked]).toEqual([false, true])
  })

  test('the same place can be weak and slow: two findings, and the end of one is not the end of the other', async () => {
    await found({ ...LEAK, path: 'src/orders.ts', startLine: 12, code: SLOW.code }, SLOW)
    await f.take([], { whole: { areas: ['security'] } })
    expect([(await list('&state=all')).map(({ state }) => state), (await list('&area=speed&state=all')).map(({ state }) => state)]).toEqual([['repaired'], ['new']])
  })

  test('the files hold what was counted, each of its own area', async () => {
    await found(LEAK, SLOW)
    const file = async (query: string) => (await ask(P().editor, 'GET', `/file?repositoryId=${f.repository}${query}`)).text
    const csv = await file('&format=csv&area=speed')
    expect(csv).toContain('214 questions (one page of 50 orders)')
    expect(csv).toContain('A question to the database for each entry')
    expect([csv.includes(LEAK.title), (await file('&format=csv')).includes(SLOW.title)]).toEqual([false, false])
    expect(JSON.parse(await file('&format=sarif&area=speed')).runs[0].results.map((one: { ruleId: string }) => one.ruleId)).toEqual(['speed/query_in_loop'])
  })

  test('nobody gets a message about new security findings because of it', () => {
    const news = (area: string) => ({ why: 'taken' as const, by: null, repository: { id: f.repository, fullName: 'acme/shop' }, findings: [{ id: Bun.randomUUIDv7(), severity: 'critical' as const, area }] })
    expect(worthTelling(news('security'), 'low')).toMatchObject({ count: 1 })
    for (const area of QUALITY_AREAS) expect(worthTelling(news(area), 'low')).toBeNull()
  })
})

describe('the repair', () => {
  test('of each kind says how it is proved, and keeps what somebody wrote out of the task', async () => {
    for (const area of QUALITY_AREAS) {
      const [row] = (await found(OF[area])).values()
      threads.starts.length = 0
      await begun([row!])
      const [start] = threads.starts
      expect([area, start!.tellMeasured, start!.openPullRequest]).toEqual([area, true, true])
      expect(start!.task).toContain('measure')
      expect(start!.task).not.toContain(OF[area].title)
      expect(start!.context!.map(({ text }) => text).join('\n')).toContain(OF[area].title)
      expect(start!.title).not.toContain(OF[area].title)
    }
    const [leak] = (await found(LEAK)).values()
    threads.starts.length = 0
    await begun([leak!])
    expect('tellMeasured' in threads.starts[0]! && threads.starts[0]!.tellMeasured === true).toBe(false)
  })

  test('the numbers before and after stand at the finding that they are of, the newest last', async () => {
    const rows = await found(SLOW, { ...SLOW, path: 'src/b.ts', title: 'Another slow one' })
    const [one, two] = [rows.get(SLOW.title)!, rows.get('Another slow one')!]
    const threadId = await begun([one, two])
    // "Finding 2 of 2" is the one that stands second in the text that came along
    const second = threads.starts[0]!.context!.find(({ title }) => title === 'Finding 2 of 2')!.text.includes(SLOW.title) ? one : two
    const first = second.id === one.id ? two : one
    await tells(threadId, [measured(1, 'before'), measured(2, 'before', { value: 80 })])
    await tells(threadId, [measured(1, 'before'), measured(2, 'before', { value: 80 }), measured(1, 'after')])
    const shown = (await get(first.id)).repair!
    expect(shown.measured.map(({ findingId, moment, value, unit, by }) => [findingId, moment, value, unit, by])).toEqual([
      [first.id, 'before', 214, 'questions', 'bun test orders.speed.test.ts'], [second.id, 'before', 80, 'questions', 'bun test orders.speed.test.ts'], [first.id, 'after', 2, 'questions', 'bun test orders.speed.test.ts'],
    ])
    // they stay when the thread is gone
    await db()`delete from cowork_threads where id = ${threadId}`
    expect((await get(second.id)).repair!.measured).toHaveLength(3)
  })

  test('what could not be measured says what was missing, and a secret in a command does not stay', async () => {
    const [row] = (await found(BARRIER)).values()
    const threadId = await begun([row!])
    const key = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_')
    await tells(threadId, [measured(1, 'before', { way: 'page', value: null, unit: null, of: null, by: null, passed: null, missing: 'The page wants a sign-in, and there is no made-up account.' }), measured(1, 'after', { by: `curl -H "authorization: token ${key}" http://localhost` })])
    const { measured: all } = (await get(row!.id)).repair!
    expect(all[0]).toMatchObject({ findingId: row!.id, way: 'page', value: null, missing: 'The page wants a sign-in, and there is no made-up account.' })
    expect(JSON.stringify(all)).not.toContain(key)
  })

  test('a thread that nobody asked for numbers has none, whatever its runner sends', async () => {
    const [row] = (await found(LEAK)).values()
    const threadId = await begun([row!])
    Object.assign(threads.at.get(threadId)!.outside, { tellsMeasured: true, measured: [measured(1, 'before')] })
    await threads.say(threadId, {})
    expect((await get(row!.id)).repair!.measured).toEqual([])
  })

  test('findings of different kinds are not repaired together, and a kind goes with its own', async () => {
    const rows = await found(LEAK, SLOW, UNUSED)
    const refused = await repair([rows.get(LEAK.title)!, rows.get(SLOW.title)!])
    expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'different_areas'])
    expect((await repair([rows.get(SLOW.title)!, rows.get(UNUSED.title)!])).body.error.details.reason).toBe('different_areas')
    expect((await list('&state=all&area=speed')).map(({ state }) => state)).toEqual(['new'])
    // a weakness and a package with one were always one thread
    const both = await found(LEAK, { area: 'dependencies', cwe: [1321], title: 'lodash changes prototypes', severity: 'high', dependency: { ecosystem: 'npm', name: 'lodash', version: '4.17.20', fixedIn: '4.17.21' }, path: 'package.json' })
    expect((await repair([...both.values()])).status).toBe(202)
  })

  test('the lines that somebody else wrote are named in the task: what is copied in is not changed there', async () => {
    const [row] = (await found({ ...SLOW, path: 'vendor/table/sort.js' })).values()
    await begun([row!])
    expect(threads.starts[0]!.task).toContain('copied in from somebody else')
  })
})

describe('many of one kind', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i): IncomingFinding => ({ ...SLOW, title: `Slow place ${i}`, path: `src/f${i}.ts`, code: { startLine: 11, lines: [`for (const one${i} of rows${i}) {`, `  one${i}.x = await db.ask${i}(one${i}.id)`, '}'] } }))
  const offer = async (query = ''): Promise<RepairGroups> => (await ask(P().editor, 'GET', `/repair-groups${query}`)).body

  test('small pull requests, offered beside their own area alone', async () => {
    await found(...many(12), LEAK, { ...LEAK, path: 'src/b.ts' })
    expect((await offer()).items.map(({ key }) => key)).toEqual(['security:sql_injection'])
    expect((await offer('?area=speed')).items).toEqual([expect.objectContaining({ key: 'speed:query_in_loop', area: 'speed', kind: 'query_in_loop', findings: 12, pullRequests: 3 })])
    expect((await offer('?area=tests')).items).toEqual([])
  })

  test('each of them proves its repair with numbers, and stands in the list of its area', async () => {
    await found(...many(7))
    const answer = await ask(P().editor, 'POST', '/batches', { key: 'speed:query_in_loop', note: 'Use the loader of src/db.ts.' })
    expect([answer.status, answer.body.pieces.length]).toEqual([202, 2])
    const env = { app: { config: f.w.config, db: f.w.t.db }, queue: { enqueue: async () => 'x' } as never, logger: f.w.deps.logger, now: () => f.w.clock.now, findings: f.env, openFor: async () => ({ ids: null, problem: null }), mayRepair: async () => true }
    expect(await beginNext(env, f.org)).toBe(2)
    await threads.jobs(WORK_JOB)
    expect(threads.starts.map(({ tellMeasured, context }) => [tellMeasured, context!.length]).sort()).toEqual([[true, 2], [true, 5]])
    for (const { task, title } of threads.starts) {
      expect(task).toContain('MEASURED <number> <unit>')
      expect(task).toContain('Use the loader of src/db.ts.')
      expect(title).toContain('A question to the database for each entry')
    }
    const batches = async (query = ''): Promise<RepairBatch[]> => (await ask(P().editor, 'GET', `/batches${query}`)).body.items
    expect([(await batches()).length, (await batches('?area=speed')).map(({ area, kind }) => [area, kind])]).toEqual([0, [['speed', 'query_in_loop']]])
  })

  test('a wrong area is refused with its name, and one that nobody knows holds nothing', async () => {
    await found(SLOW)
    for (const path of ['/repair-groups', '/batches', '/numbers', '/findings']) {
      const wrong = await ask(P().editor, 'GET', `${path}?area=${encodeURIComponent("x'; drop")}`)
      expect([path, wrong.status, wrong.text.includes('area')]).toEqual([path, 400, true])
    }
    expect([(await offer('?area=nothing')).items, (await list('&area=nothing'))]).toEqual([[], []])
  })
})
