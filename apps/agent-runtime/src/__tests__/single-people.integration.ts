/** An area that does not say what one person has used (`usage.byPerson: false`, docs/agents/single-people.md): somebody's runs are found, and neither counted nor saved as a file that says whose they are. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { knownRuns } from './found-runs.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const FINANCE = '/api/v1/areas/finance'
let t: TestInstallation
let program: Program
let ada: TestCaller
let vera: TestCaller
let mia: TestCaller
let leo: TestCaller
let key: TestCaller

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs', 'usage', 'settings', 'quality'))
  program = await t.start({ parts: ({ runFiles }) => [runFiles], runFileTimes: { rowsOfPart: 20, roundMs: 20 } })
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'builder', 'operator'] })
  vera = await addPerson(program, 'Vera', { finance: ['auditor'] })
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  leo = await addPerson(program, 'Leo', { finance: ['employee'] })
  key = await addKey(program, 'finance', 'auditor')
  await knownRuns(t, program, { person: leo.id })
  for (const startedBy of [{ kind: 'person', id: leo.id }, { kind: 'person', id: vera.id }, { kind: 'person', id: leo.id }, { kind: 'api', id: key.id }] as const) {
    await recordedRun(program, { startedBy, events: [{ type: 'run.started', v: 1, workflow: 'refund', startedBy, input: {} }], at: new Date(Date.now() - 60_000) })
  }
}, 60_000)
afterAll(() => t?.drop())

const get = async (caller: TestCaller, path: string) => call(program, caller, 'GET', `${FINANCE}${path}`)
const statusOf = async (caller: TestCaller, path: string) => {
  const { status, body } = await get(caller, path)
  return status === 200 ? 200 : [status, body.error.details?.reason ?? body.error.reason]
}
let change: number | null = null
async function say(byPerson: boolean): Promise<void> {
  const made = await call(program, ada, 'PUT', `${FINANCE}/settings/usage`, { value: { byPerson }, replaces: change, reason: 'The works council wants it' })
  expect(made).toMatchObject({ status: 200, body: { state: 'changed' } })
  change = made.body.number
}
async function saved(caller: TestCaller, body: object): Promise<string> {
  const made = await call(program, caller, 'POST', `${FINANCE}/run-files`, body)
  expect([made.status, made.body.error]).toEqual([201, undefined])
  for (const last = Date.now() + 20_000; Date.now() < last; await Bun.sleep(10)) if ((await get(caller, `/run-files/${made.body.id}`)).body.state === 'done') return made.body.id
  throw new Error('The file was not ready in time')
}
const textOf = async (caller: TestCaller, id: string) => (await fetch(`${program.url}${FINANCE}/run-files/${id}/content`, { headers: caller.headers })).text()
const WHOSE = { columns: ['started_by', 'person'] }
const ofLeo = () => `who=person:${leo.id}`

test('as long as the area says it, an auditor counts the runs of one person and saves them', async () => {
  for (const path of ['numbers', 'uses', 'rows', '']) expect([path, await statusOf(vera, `/runs${path && `/${path}`}?${ofLeo()}`)]).toEqual([path, 200])
  expect(await textOf(vera, await saved(vera, { ...WHOSE, filter: { who: `person:${leo.id}` } }))).toContain('Leo')
})

describe('from the moment on at which nobody is to see it', () => {
  let before: string
  beforeAll(async () => {
    before = await saved(vera, WHOSE)
    await say(false)
  })

  test('the runs of a person are found, and nobody counts them: not of one, not of two, and not of all but one', async () => {
    for (const caller of [ada, vera, mia, key]) {
      for (const who of [`who=person:${leo.id}`, `who=person:${leo.id},person:${vera.id}`, `who=person:${leo.id}&not=who`, `who=person:${leo.id},api:some-key`, 'who=person:nobody-here']) {
        for (const path of ['numbers', 'numbers?with=people', 'uses']) {
          const answer = await get(caller, `/runs/${path}${path.includes('?') ? '&' : '?'}${who}`)
          expect([who, path, answer.status, answer.body.error?.reason ?? answer.body.error?.details?.reason]).toEqual([who, path, 403, 'people'])
        }
        expect(await statusOf(caller, `/runs/rows?${who}`)).toBe(200)
        expect(await statusOf(caller, `/runs?${who}`)).toBe(200)
      }
      expect(await statusOf(caller, '/runs/numbers')).toBe(200)
      expect(await statusOf(caller, '/runs/numbers?startedBy=person')).toBe(200)
      expect(await statusOf(caller, '/runs/numbers?who=api:some-key')).toBe(200)
    }
    const { body } = await get(vera, `/runs/rows?${ofLeo()}`)
    expect(body.rows.length).toBeGreaterThan(0)
  })

  test('everybody counts their own, and all but their own', async () => {
    const [mine, others, all] = await Promise.all([`?who=person:${leo.id}`, `?who=person:${leo.id}&not=who`, ''].map(async (query) => (await get(leo, `/runs/numbers${query}`)).body.runs))
    expect(mine).toBeGreaterThan(0)
    expect(mine + others).toBe(all)
  })

  test('no file is made of the runs of one person, also not of some of them by lot', async () => {
    for (const more of [{}, { lot: { count: 3, word: 'x' } }, { columns: ['name'] }]) {
      const made = await call(program, vera, 'POST', `${FINANCE}/run-files`, { ...WHOSE, filter: { who: `person:${leo.id}` }, ...more })
      expect([made.status, made.body.error.reason ?? made.body.error.details?.reason]).toEqual([403, 'people'])
    }
  })

  test('a file says that a person has started a run, and not who. Programs keep their names', async () => {
    for (const rows of ['run', 'conversation', 'case']) {
      const objects = (await textOf(vera, await saved(vera, { ...WHOSE, rows, format: 'jsonl' }))).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
      const starters = new Set(objects.flatMap((one) => one.started_by as string[]))
      // the talks of these runs were begun by an event
      expect([rows, [...starters].filter((one) => one.startsWith('person'))]).toEqual([rows, rows === 'conversation' ? [] : ['person']])
      expect(new Set(objects.flatMap((one) => one.person))).toEqual(new Set())
      if (rows === 'run') expect([...starters].some((one) => /^(?:api|schedule|event):./.test(one))).toBe(true)
    }
    const german = await textOf(vera, await saved(vera, { ...WHOSE, language: 'de' }))
    expect(german).toContain('Eine Person')
    for (const text of [german, await textOf(vera, await saved(vera, WHOSE)), await textOf(vera, await saved(vera, { ...WHOSE, lot: { count: 50, word: 'x' } }))]) {
      for (const one of ['Leo', leo.id]) expect(text).not.toContain(one)
    }
  })

  test('nobody finds out how many runs of a person there are by wanting to judge them, test them or look at them again', async () => {
    for (const path of ['rechecks/look', 'quality/rounds/look', 'case-sets/look']) {
      const look = (filter: object) => call(program, ada, 'POST', `${FINANCE}/${path}`, { filter })
      const [ofOne, ofAllButOne, ofAda, ofAll] = await Promise.all([look({ who: `person:${leo.id}` }), look({ who: `person:${leo.id}`, not: 'who' }), look({ who: `person:${ada.id}` }), look({})])
      expect([path, ofOne.status, ofOne.body.error?.reason, ofAllButOne.status, ofAda.status, ofAll.status]).toEqual([path, 403, 'people', 403, 200, 200])
    }
    const begun = await call(program, ada, 'POST', `${FINANCE}/rechecks`, { name: 'Runs of Leo', why: 'To count them', filter: { who: `person:${leo.id}` } })
    expect([begun.status, begun.body.error?.reason]).toEqual([403, 'people'])
  })

  test('the list of the people says on which day somebody was here last, and not at what time', async () => {
    const { body } = await get(vera, '/people')
    expect(body.people.length).toBeGreaterThan(3)
    const { body: found } = await get(ada, `/find-person?email=${encodeURIComponent(`${leo.id}@acme.test`)}`)
    expect(found.people).toHaveLength(1)
    for (const { lastSeenAt, lastSeenOn } of [...body.people, ...found.people]) expect([lastSeenAt, lastSeenOn]).toEqual([null, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)])
  })

  test('a file from before, which names them, does not open any more', async () => {
    const answer = await get(vera, `/run-files/${before}/content`)
    expect([answer.status, answer.body.error.reason ?? answer.body.error.details?.reason]).toEqual([403, 'people'])
  })
})

describe('a limit for each person', () => {
  const BUDGETS = '/api/v1/areas/finance/budgets'
  let own: TestInstallation
  let runtime: Program
  const people = {} as Record<'ada' | 'vera' | 'mia' | 'nina' | 'otto' | 'reader', TestCaller>
  const set = async (id: string, value: object, replaces: number | null = null): Promise<number> => {
    const made = await call(runtime, people.ada, 'PUT', `/api/v1/areas/finance/settings/${id}`, { value, replaces, reason: 'For a test' })
    expect(made).toMatchObject({ status: 200, body: { state: 'changed' } })
    return made.body.number
  }
  const start = async (caller: TestCaller, order: string) => (await call(runtime, caller, 'POST', '/api/v1/areas/finance/workflows/claims/runs', { input: { order }, inMyName: true })).status
  const each = async (caller: TestCaller) => {
    const { count, those, unnamed } = (await call(runtime, caller, 'GET', BUDGETS)).body.budgets[0].each
    return { count, unnamed, those: those.map(({ subject }: any) => subject.name).sort() }
  }

  beforeAll(async () => {
    own = await createInstallation(withFeatures('budgets', 'usage', 'settings'))
    runtime = await own.start()
    people.ada = await addPerson(runtime, 'Ada', { finance: ['administrator'] })
    people.vera = await addPerson(runtime, 'Vera', { finance: ['auditor'] })
    for (const name of ['mia', 'nina', 'otto'] as const) people[name] = await addPerson(runtime, name, { finance: ['operator'] })
    people.reader = await addKey(runtime, 'finance', 'auditor')
    const releaseId = await installedRelease(runtime, { files: packageOf(workflow({ id: 'claims' }), 'claims') }, 'finance')
    expect((await runtime.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })).kind).not.toBe('refused')
    await set('budgets.each', { for: 'person', per: 'month', runs: 2, atEnd: 'refuse' })
    expect([await start(people.nina, 'A-1'), await start(people.otto, 'B-1'), await start(people.otto, 'B-2')]).toEqual([201, 201, 201])
  }, 60_000)
  afterAll(() => own?.drop())

  test('administrators and auditors read who has used how much, and an operator only whom it holds back', async () => {
    for (const caller of [people.ada, people.vera, people.reader]) expect(await each(caller)).toEqual({ count: 2, unnamed: 0, those: ['nina', 'otto'] })
    expect(await each(people.mia)).toEqual({ count: 2, unnamed: 1, those: ['otto'] })
  })

  test('where nobody is to see it, everybody reads only whom it holds back, and who got more', async () => {
    await set('usage', { byPerson: false })
    for (const caller of Object.values(people)) expect(await each(caller)).toEqual({ count: 2, unnamed: 1, those: ['otto'] })
    const { end, each: now } = (await call(runtime, people.ada, 'GET', BUDGETS)).body.budgets[0]
    expect((await call(runtime, people.ada, 'POST', `${BUDGETS}/each/more`, { subject: now.those[0].subject.id, amount: '5', reason: 'The end of the month', limit: '2', until: end })).status).toBe(200)
    expect(await each(people.ada)).toEqual({ count: 2, unnamed: 1, those: ['otto'] })
  })
})
