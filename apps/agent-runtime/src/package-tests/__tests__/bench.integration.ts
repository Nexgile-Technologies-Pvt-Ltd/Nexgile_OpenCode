/** Rooms for the tests of a package: how many, at which time, and what happens when a part of the world is away. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { PostgresEngine } from '@nexgile/agent-runtime/engine'
import { isGood, runTests, type RunTestsOptions, type TestReport } from '@nexgile/agent-runtime/evals'
import { ACQUIRE_TIMEOUT_MS } from '@nexgile/agent-runtime/store'
import { companyServer, COMPANY_SECRET } from '@nexgile/agent-runtime/testing'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, exampleWith, startBenchWorld } from './bench-world.ts'
import { readsLetters } from './scripted-model.ts'

const REFUND = exampleWith('refund')
let world: BenchWorld
let bench: ProgramBench | null = null

beforeAll(async () => {
  world = await startBenchWorld()
}, 60_000)
beforeEach(() => {
  Object.assign(world.model, { refuses: null, calls: 0, script: readsLetters })
})
afterEach(async () => {
  await bench?.close()
  bench = null
}, 60_000)
afterAll(() => world?.stop(), 60_000)

const small = REFUND.tests['small-refund']!
const withTests = (...tests: PackageTest[]): AgentPackage => ({ ...REFUND, tests: Object.fromEntries(tests.map((test) => [test.id, test])) })
const saysOf = ({ results }: TestReport) => results.map(({ test, result, problem, failures }) => [test, result, problem?.code ?? null, failures.map(({ message }) => message)])
const run = (own: ProgramBench, pkg: AgentPackage, options?: RunTestsOptions) => runTests((bench = own), pkg, options)

test('50 cases are over in less than two minutes', async () => {
  const report = await run(world.bench({ rooms: 60 }), REFUND, { runs: 4 })
  expect(report.results.length).toBeGreaterThanOrEqual(50)
  expect(saysOf(report).filter(([, result]) => result !== 'passed')).toEqual([])
}, 120_000)

describe('rooms and time', () => {
  test('when the rooms are used up, the program starts again with new ones', async () => {
    const report = await run(world.bench({ rooms: 2 }), REFUND, { only: ['small-refund', 'at-the-limit', 'not-paid-yet'], runs: 2 })
    expect(saysOf(report).filter(([, result]) => result !== 'passed')).toEqual([])
    expect(new Set(report.results.map(({ areaId }) => areaId)).size).toBe(6)
    expect(await world.worldsOpen()).toBe(0)
  }, 60_000)

  test('a test begins at its own time, whatever the others do with the time', async () => {
    const at = (id: string, time?: string): PackageTest => ({ ...REFUND.tests['large-refund']!, id, ...(time && { at: time }) })
    // the latest one stands first, and one says no time. The others are long over: less than a day after one of them, today would begin with its time
    const pkg = withTests(at('summer', '2026-03-29T00:30:00.000Z'), at('today'), at('winter', '2026-01-31T22:59:00.000Z'), at('winter-too', '2026-01-31T22:59:00.000Z'))
    const startOf = async (areaId: string | null) => ((await world.installation.owner`select started_at as at from runs where area_id = ${areaId} and parent_run_id is null`) as Array<{ at: Date }>)[0]!.at.getTime()
    const bench = world.bench()
    // a second time in the same program, as with the version of before: it has the time of the last one, and for "today" it is now all the same
    for (let time = 1; time <= 2; time++) {
      const report = await run(bench, pkg)
      expect(saysOf(report)).toEqual(['summer', 'today', 'winter', 'winter-too'].map((id) => [id, 'passed', null, []]))
      for (const [index, { at }] of Object.values(pkg.tests).entries()) {
        const late = (await startOf(report.results[index]!.areaId)) - (at === undefined ? Date.now() - 60_000 : Date.parse(at))
        expect([time, at, late >= 0 && late < 60_000]).toEqual([time, at, true])
      }
    }
  }, 60_000)

  test('it is now for a test that says no time, also after one of last year and after one in which nobody answered for days', async () => {
    const large = REFUND.tests['large-refund']!
    const longAgo: PackageTest = { ...large, id: 'long-ago', at: '2026-01-15T12:00:00.000Z' }
    const nobody: PackageTest = { ...large, id: 'nobody', answers: [{ step: 'book', answer: 'none' }, { step: 'ask-finance', answer: 'none' }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }
    const today: PackageTest = { ...large, id: 'today' }
    const bench = world.bench()
    const startedLate = async () => {
      const { results: [result] } = await run(bench, withTests(today))
      expect(result!.result).toBe('passed')
      const [{ at }] = (await world.installation.owner`select started_at as at from runs where area_id = ${result!.areaId} and parent_run_id is null`) as [{ at: Date }]
      return Math.abs(at.getTime() - Date.now()) > 60_000
    }
    for (const before of [longAgo, nobody]) {
      expect(saysOf(await run(bench, withTests(before)))).toEqual([[before.id, 'passed', null, []]])
      expect([before.id, await startedLate()]).toEqual([before.id, false])
    }
  }, 60_000)

  test('a program that needs longer to start than a test may be late starts once, and not again for ever', async () => {
    const at = '2026-01-15T12:00:00.000Z'
    const now = Date.now
    let starts = 0
    // a start of 40 seconds, as with a database far away: the clock of the program goes on while it begins
    const slow = world.bench({
      around: (client) => {
        if (++starts > 3) throw new Error('It starts again and again.')
        const before = Date.now
        Date.now = () => before() + 40_000
        return client
      },
    })
    try {
      expect(saysOf(await run(slow, withTests({ ...small, id: 'one', at }, { ...small, id: 'two', at })))).toEqual(['one', 'two'].map((id) => [id, 'passed', null, []]))
      expect(starts).toBe(1)
    } finally {
      Date.now = now
    }
  }, 60_000)

  test('a check of the company is asked with a signature of today, whatever day the test has', async () => {
    const theirs = await companyServer(() => ({ decision: 'go_on' }))
    world.installation.env.CHECK_SECRET = COMPANY_SECRET
    const settings = world.settings((text) => `${text.replace('    connections:\n      ledgerly:', '    checks: { export-control: { places: [to_system], away: stop } }\n$&')}checks:
  export-control: { kind: http, name: Export control, url: "${theirs.url}", requireTls: false, secret: { env: CHECK_SECRET } }
`)
    try {
      const report = await run(world.bench({}, settings), withTests(small, { ...small, id: 'long-ago', at: '2026-01-15T12:00:00.000Z' }, { ...small, id: 'next-year', at: '2027-11-15T12:00:00.000Z' }))
      expect(saysOf(report)).toEqual([small.id, 'long-ago', 'next-year'].map((id) => [id, 'passed', null, []]))
      expect(theirs.asked.length).toBeGreaterThanOrEqual(3)
    } finally {
      await theirs.stop()
    }
  }, 60_000)

  test('what a test leaves open ends with it', async () => {
    const { answers: _, ...large } = REFUND.tests['large-refund']!
    const report = await run(world.bench(), withTests({ ...large, expect: { state: 'waiting', actions: [{ action: 'book-refund', times: 0 }] } }))
    expect(saysOf(report)).toEqual([['large-refund', 'passed', null, []]])
    const { areaId } = report.results[0]!
    const statesOf = async (table: string) => ((await world.installation.owner.unsafe('select state from ' + table + ' where area_id = $1', [areaId])) as Array<{ state: string }>).map(({ state }) => state)
    expect(await statesOf('runs')).toEqual(['canceled'])
    expect(await statesOf('approvals')).toEqual(['withdrawn'])
  }, 60_000)
})

test('when a test is over, no model is asked for it any more, also when its runs take a while to end, and only the judge still is', async () => {
  const { cancel } = PostgresEngine.prototype
  const slow = spyOn(PostgresEngine.prototype, 'cancel').mockImplementation(async function (this: PostgresEngine, ...given) {
    await Bun.sleep(1_500)
    return cancel.apply(this, given)
  })
  try {
    const settings = world.settings((text) => text.replace('development: { main:', 'development: { judge: { connection: own, model: made-up-3, prices: { input: "1.00", output: "2.00" } }, main:'))
    const own = (bench = world.bench({}, settings))
    const room = await own.open(withTests(small), small, new Map())
    const over = Promise.withResolvers<void>()
    // the agent asks for a tool at the moment in which the test ends
    world.model.script = (asked) => {
      over.resolve(room.close())
      return readsLetters(asked)
    }
    await room.start(small)
    await over.promise
    expect([world.model.calls, slow.mock.calls.length]).toEqual([1, 1])
    world.model.script = () => ({ says: { yes: true, reason: 'It is.' } })
    expect(await own.judge.ask({ question: 'Is it polite?', input: {}, output: {} }, AbortSignal.timeout(20_000))).toMatchObject({ yes: true, reason: 'It is.' })
  } finally {
    slow.mockRestore()
  }
}, 60_000)

test('a run that cannot be ended, as when the database is away, holds up its own test for a moment only, and none of the others', async () => {
  const large = REFUND.tests['large-refund']!
  const { answers: _, ...open } = large
  const { cancel } = PostgresEngine.prototype
  // the first one that ends stays with the engine for ever
  let ends = 0
  const never = spyOn(PostgresEngine.prototype, 'cancel').mockImplementation(async function (this: PostgresEngine, ...given) {
    if (++ends === 1) await new Promise(() => {})
    return cancel.apply(this, given)
  })
  // in the other one nobody answers for days: the time goes on only when every room that is open waits
  const days: PackageTest = { ...large, id: 'days', answers: [{ step: 'book', answer: 'none' }, { step: 'ask-finance', answer: 'none' }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }
  try {
    const began = performance.now()
    const report = await run(world.bench({ endRunsMs: 2_000 }), withTests({ ...open, id: 'open', expect: { state: 'waiting', actions: [{ action: 'book-refund', times: 0 }] } }, days), { longestMs: 40_000 })
    expect(saysOf(report)).toEqual([['open', 'passed', null, []], ['days', 'passed', null, []]])
    expect(report.results.map(({ notes }) => notes)).toEqual([['The area of the test was not taken away: its runs were not ended within 2 seconds, as when the database is away'], []])
    expect(performance.now() - began).toBeLessThan(30_000)
    expect(await world.worldsOpen()).toBe(0)
    const { areaId } = report.results[0]!
    const stateOf = async () => ((await world.installation.owner`select state from runs where area_id = ${areaId}`) as Array<{ state: string }>).map(({ state }) => state)
    expect(await stateOf()).toEqual(['waiting'])
    // the next program finds it, begins all the same, and ends it
    await bench!.close()
    expect(saysOf(await run(world.bench(), withTests(small)))).toEqual([['small-refund', 'passed', null, []]])
    for (let look = 0; look < 100 && (await stateOf())[0] === 'waiting'; look++) await Bun.sleep(100)
    expect(await stateOf()).toEqual(['canceled'])
  } finally {
    never.mockRestore()
  }
}, 60_000)

test('a change that shows only after 3 seconds is waited for, with a limit', async () => {
  const input = { customerId: 'cus-1', paidBy: 'cus-1', amount: '120.00', total: '120.00', refunded: '0.00', currency: 'EUR', status: 'paid' }
  const waits = (within: string): PackageTest => ({
    id: 'late', title: 'Somebody else books later', rule: 'refund-allowed', start: small.start!, input,
    expect: {
      systems: [{ read: 'list-refunds', with: { invoiceId: 'inv-1' }, expect: 'len(${output.items}) == 1', within }],
      other_changes: ['refunds', 'invoices'].map((place) => ({ connection: 'ledgerly', place, reason: 'Another program books it.' })),
    },
  })
  /** Another program, which books in the world of the test some seconds after it is there. */
  const later = async (seconds: number) => {
    for (;; await Bun.sleep(10)) {
      const [made] = ((await (await fetch(`${world.systems.url}/_dev/worlds`)).json()) as { worlds: Array<{ url: string }> }).worlds
      if (!made) continue
      await Bun.sleep(seconds * 1_000)
      return fetch(`${made.url}/ledgerly/refunds`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': world.installation.env.LEDGERLY_KEY!, 'idempotency-key': 'k-1' }, body: JSON.stringify({ invoiceId: 'inv-1', amount: '120.00', currency: 'EUR', reason: 'broken' }) })
    }
  }
  const own = world.bench()
  const [enough, booked] = await Promise.all([run(own, withTests(waits('20s'))), later(3)])
  expect([booked.status, saysOf(enough)]).toEqual([201, [['late', 'passed', null, []]]])
  expect(enough.results[0]!.ms).toBeGreaterThan(2_900)
  // long after the limit, also when a busy machine takes seconds before it looks for the first time
  const [short] = await Promise.all([run(own, withTests(waits('1s'))), later(12)])
  expect(saysOf(short)).toEqual([['late', 'failed', null, ['list-refunds: len(${output.items}) == 1 is not true, also not after 1s']]])
}, 60_000)

describe('what the area hides', () => {
  const [IBAN, OTHER_IBAN, CARD] = ['DE89370400440532013000', 'GB29NWBK60161331926819', '4111111111111111']
  /** The customer gives a card number, and finance an account. */
  const PAYS = exampleWith('refund',
    ['ontology/actions/book-refund.yaml', '{ type: string, enum: [broken, late, wrong-item, other] }', '{ type: string }'],
    ['workflows/refund.yaml', 'reason: ${steps.read-letter.output.reason}', 'reason: ${steps.account.output.iban}'],
    ['workflows/refund.yaml', '  required: [letterId, customerId, letter]\nsteps:\n', `    card: { type: string }
  required: [letterId, customerId, letter]
steps:
  - id: account
    title: Which account?
    kind: ask
    to: role:finance-lead
    question: To which account does the money go?
    form: [{ id: iban, label: IBAN, kind: text, required: true, max_length: 60 }]
    deadline: 48h
    stand_in: role:finance-head
`],
    ['workflows/refund.yaml', '\noutput:\n', '\noutput:\n  iban: ${steps.account.output.iban}\n  card: ${input.card}\n'])
  const paysTo = (id: string, iban: string, expected: string): PackageTest => ({
    ...small, id, input: { ...small.input, card: CARD }, answers: [{ step: 'account', by: 'role:finance-lead', value: { iban } }],
    expect: { actions: [{ action: 'book-refund', times: 1, with: { reason: expected } }], output: [`\${output.iban} == '${expected}'`, '${output.card} == ${input.card}'], judge: ['Is it polite?'] },
  })

  test('is compared with its true value, and a model that judges sees the sign', async () => {
    const pkg = { ...PAYS, tests: { right: paysTo('right', IBAN, IBAN), wrong: paysTo('wrong', OTHER_IBAN, IBAN) } }
    const judged: unknown[] = []
    const report = await run(world.bench(), pkg, { judge: { rate: () => Promise.reject(new Error('nobody asks for it')), ask: async ({ input, output }) => (judged.push({ input, output }), { yes: true, reason: 'It is.', costUsd: '0' }) } })
    expect(saysOf(report)).toEqual([
      ['right', 'passed', null, []],
      ['wrong', 'failed', null, [
        `book-refund with {"reason":"${IBAN}"} was not done, and the test expects it once. No attempt is in the ledger`, 'book-refund was done, and the test does not name it',
        `The output: \${output.iban} == '${IBAN}' is not true`,
      ]],
    ])
    const card = expect.stringMatching(/^\[card 1 \w+\]$/)
    const shown = { input: expect.objectContaining({ letterId: 'letter-1', card }), output: expect.objectContaining({ card, iban: expect.stringMatching(/^\[iban 1 \w+\]$/) }) }
    expect(judged).toEqual([shown, shown])
  }, 60_000)
})

describe('could not run is no result', () => {
  test('a model that does not answer says nothing about the package', async () => {
    world.model.refuses = 503
    const report = await run(world.bench(), REFUND, { only: ['small-refund', 'not-paid-yet'] })
    expect(saysOf(report)).toEqual(['small-refund', 'not-paid-yet'].map((id) => [id, 'could_not_run', 'model_away', []]).sort())
    expect(isGood(report)).toBe(false)
  }, 60_000)

  test('systems that are away', async () => {
    await world.systems.pause()
    try {
      const report = await run(world.bench(), withTests(small))
      expect(saysOf(report)).toEqual([['small-refund', 'could_not_run', 'systems_away', []]])
    } finally {
      await world.systems.resume()
    }
    // the program goes on, and so does the next test
    expect(saysOf(await runTests(bench!, withTests(small)))).toEqual([['small-refund', 'passed', null, []]])
  }, 60_000)

  test.each([['all at once', 20], ['one after the other', 1]])('a database that lets nobody in: all tests wait for it once, and not each of them (%s)', async (_, atOnce) => {
    const { owner, env, lines } = world.installation
    const mayHave = (connections: number) => owner.unsafe(`alter role ${new URL(env.DB_URL!).username} connection limit ${connections}`)
    // nobody answers for days, so the next test needs another program: it is now for it
    const days: PackageTest = { ...REFUND.tests['large-refund']!, id: 'days', answers: [{ step: 'book', answer: 'none' }, { step: 'ask-finance', answer: 'none' }], expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } }
    const others = ['one', 'two', 'three', 'four', 'five', 'six'].map((id) => ({ ...small, id }))
    const bench = world.bench({ waitForDatabaseMs: 3_000 })
    expect(saysOf(await run(bench, withTests(days)))).toEqual([['days', 'passed', null, []]])
    const before = lines.length
    await mayHave(0)
    try {
      const report = await run(bench, withTests(...others), { atOnce })
      expect(saysOf(report)).toEqual(others.map(({ id }) => [id, 'could_not_run', 'no_database', []]))
      expect(report.results.at(-1)!.problem!.message).toBe('The database server takes no more connections (a test of a package). This says nothing about the case. Run the tests again.')
      // it says so once a second. Six waits of three seconds would say it 18 times
      expect(lines.slice(before).filter(({ event }) => event === 'database_does_not_answer').length).toBeWithin(1, 5)
    } finally {
      await mayHave(-1)
    }
    // it is back: nobody has to start the command anew
    expect(saysOf(await run(bench, withTests(...others.slice(0, 2)), { atOnce }))).toEqual([['one', 'passed', null, []], ['two', 'passed', null, []]])
  }, 60_000)

  test('every connection to the database is in use for longer than a person waits for a page: the tests wait, and all of them run', async () => {
    const settings = world.settings()
    const bench = world.bench({}, { ...settings, database: { ...settings.database, connections: 2 } })
    // the program is there before the connections are taken
    expect(saysOf(await run(bench, withTests(small)))).toEqual([['small-refund', 'passed', null, []]])
    const many = ['one', 'two', 'three', 'four', 'five', 'six'].map((id) => ({ ...small, id }))
    const isLocked = Promise.withResolvers<void>()
    // the first two that install the package hold both connections, and the others get none
    const held = world.installation.owner.begin(async (sql) => {
      await sql`lock table releases in access exclusive mode`
      isLocked.resolve()
      await Bun.sleep(ACQUIRE_TIMEOUT_MS + 2_000)
    })
    await isLocked.promise
    const report = await run(bench, withTests(...many), { atOnce: many.length })
    await held
    expect(saysOf(report)).toEqual(many.map(({ id }) => [id, 'passed', null, []]))
  }, 60_000)

  test('a start that the system cannot have, and a mistake in the package', async () => {
    const wrong: PackageTest = { ...small, start: { ledgerly: { invoices: [{ id: 'inv-1', customerId: 'nobody', total: '1.00', description: 'Lamp' }] } } }
    expect(saysOf(await run(world.bench(), withTests(wrong)))).toEqual([['small-refund', 'could_not_run', 'refused_by_systems', []]])
    const broken: AgentPackage = { ...withTests(small), policies: {} }
    expect(saysOf(await runTests(bench!, broken))).toEqual([['small-refund', 'could_not_run', 'not_installed', []]])
    expect(await world.worldsOpen()).toBe(0)
  }, 60_000)

  test('a connection that is not for tests is never touched', async () => {
    const report = await run(world.bench({}, world.settings((text) => text.replace(/\n +test: .*/, ''))), REFUND)
    expect(new Set(report.results.map(({ result, problem }) => `${result} ${problem?.code}`))).toEqual(new Set(['could_not_run not_for_tests']))
    expect([world.systems.calls.length, world.model.calls, await world.worldsOpen()]).toEqual([0, 0, 0])
  }, 60_000)
})

describe('a system that is there for tests, and that all of them share', () => {
  const shared = () => world.settings((text) => text.replace(/test: \{.*\}/, 'test: true'))
  const { start: _, ...withoutStart } = small

  test('one test after the other, and the result says what was not compared', async () => {
    world.systems.reset()
    const input = { letterId: 'letter-1', customerId: 'cus-1003', letter: 'The desk (inv-1011) arrived broken. I want my money back.' }
    const own = world.bench({}, shared())
    expect(own.hasOwnSystems(REFUND)).toBe(false)
    const one: PackageTest = { ...withoutStart, input, expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }] } }
    const report = await run(own, withTests({ ...one, id: 'first' }, { ...one, id: 'second', expect: { result: 'refused', actions: [{ action: 'book-refund', times: 0 }] } }))
    expect(saysOf(report)).toEqual([['first', 'passed', null, []], ['second', 'passed', null, []]])
    expect(report.results[0]!.notes).toEqual(['"ledgerly" cannot show everything that it holds. What else changed there was not compared.'])
  }, 60_000)

  test('nobody can set its start', async () => {
    expect(saysOf(await run(world.bench({}, shared()), withTests(small)))).toEqual([['small-refund', 'could_not_run', 'no_own_system', []]])
  }, 60_000)
})

describe('settings', () => {
  const problems = (change: (text: string) => string) => {
    try {
      world.bench({}, world.settings(change))
      return []
    } catch (error) {
      return (error as { problems: Array<{ field: string }> }).problems.map(({ field }) => field)
    }
  }
  test('one area in development, and secrets that need no administrator', () => {
    expect(problems((text) => text)).toEqual([])
    expect(problems((text) => text.replace('secret: { env: LEDGERLY_KEY }', 'secret: stored'))).toEqual(['areas.development.connections.ledgerly.secret'])
    expect(problems((text) => text.replace('models:\n', '  second: { name: Second, timeZone: UTC, roles: { administrator: { people: [developer@localhost] } } }\nmodels:\n'))).toEqual(['areas'])
  })
})
