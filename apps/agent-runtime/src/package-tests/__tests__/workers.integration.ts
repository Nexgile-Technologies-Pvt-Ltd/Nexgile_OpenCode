/** Tests of a package that uses functions of its own: one worker for the areas of all tests, and what happens when it is away. */
import { afterAll, afterEach, beforeAll, expect, describe, test } from 'bun:test'
import { defineFunction, type RunningWorker, startWorker } from '@nexgile/adk/worker'
import { runTests, type RunTestsOptions, type TestReport } from '@nexgile/agent-runtime/evals'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { jsonLog } from '../../log.ts'
import type { Settings } from '../../settings.ts'
import type { ProgramBench, ProgramBenchOptions } from '../bench.ts'
import { TestWorkers, type TestWorkersOptions } from '../workers.ts'
import { until } from '../../__tests__/test-runs.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { type Habits, ledgerFunctions, RETURNS_FILES, returnsPackage } from './returns.ts'

const KEY = `nxr_${'made-up-key-of-the-worker-for-tests'.padEnd(43, '0')}`
const RETURNS = returnsPackage()
let world: BenchWorld
let bench: ProgramBench | null = null
let door: TestWorkers | null = null
const workers: RunningWorker[] = []

beforeAll(async () => {
  world = await startBenchWorld()
  world.installation.env.WORKER_KEY = KEY
}, 60_000)
afterEach(async () => {
  await Promise.all(workers.splice(0).map((worker) => worker.stop({ withinSeconds: 0 })))
  await bench?.close()
  await door?.close()
  bench = door = null
}, 60_000)
afterAll(() => world?.stop(), 60_000)

const OWN = () => `{ worlds: "${world.systems.url}/_dev/worlds", system: ledgerly }`
const settings = (test = OWN()): Settings => world.settings((text) => text.replace(/ {6}ledgerly:\n(?: {8}.*\n)+/, `      ledger: { kind: worker, test: ${test} }\n`).replace('development:\n', 'development:\n  workerKey: { env: WORKER_KEY }\n'))
function open(own = settings(), more: Partial<TestWorkersOptions> = {}, options: ProgramBenchOptions = {}): ProgramBench {
  door = TestWorkers.open({ settings: own, log: jsonLog(() => {}), ...more })
  return (bench = world.bench({ workers: door, ...options }, own))
}
/** A worker in this process, with a connection to the tests as from everywhere else. */
function comes(habits: Habits = {}, more: Partial<Parameters<typeof startWorker>[0]> = {}): RunningWorker {
  const worker = startWorker({ address: door!.address, key: KEY, connection: 'ledger', functions: ledgerFunctions(habits), log: () => {}, stopsAtSignals: false, ...more })
  worker.ended.catch(() => {})
  workers.push(worker)
  return worker
}
const run = (pkg: AgentPackage = RETURNS, options?: RunTestsOptions) => runTests(bench!, pkg, options)
const saysOf = ({ results }: TestReport) => results.map(({ test, result, problem, failures }) => [test, result, problem && `${problem.code}: ${problem.message}`, failures.map(({ message }) => message)])
const passed = (...tests: string[]) => tests.map((id) => [id, 'passed', null, []])
const unknown = (id: string, why: string) => [id, 'could_not_run', why, []]

test('a function that reads, one that calculates and one that changes: every test passes, side by side, with one worker', async () => {
  open()
  const [seen, atOnce] = [new Set<string>(), { now: 0, most: 0 }]
  comes({
    async first(_, __, { system }) {
      seen.add(system!)
      atOnce.most = Math.max(atOnce.most, ++atOnce.now)
      await Bun.sleep(5)
      atOnce.now--
    },
  }, { atOnce: 10 })
  expect(bench!.hasOwnSystems(RETURNS)).toBe(true)
  const report = await run(RETURNS, { runs: 10 })
  expect(saysOf(report)).toEqual(['all', 'half', 'large'].flatMap((id) => Array.from({ length: 10 }, () => passed(id)[0]!)))
  // each test in its own system, several at the same time, and nothing was left out
  expect([seen.size, atOnce.most > 1, report.results.flatMap(({ notes }) => notes)]).toEqual([30, true, []])
  expect([await world.worldsOpen(), world.systems.calls.length]).toEqual([0, 0])
}, 60_000)

test('a function gets the file of a test and gives one back, each test its own', async () => {
  const FILE = '{ type: string, format: file }'
  const stamps = returnsPackage({
    'workflows/stamps.yaml': `id: stamps
title: Stamp a letter
time_zone: Europe/Berlin
case: { key: "\${input.ref}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { ref: { type: string }, letter: ${FILE} }, required: [ref, letter] }
steps:
  - { id: stamp, title: Stamp it, kind: code, connection: ledger, function: stamp, version: "1", with: { letter: "\${input.letter}" }, output: { type: object, properties: { stamped: ${FILE} }, required: [stamped] }, timeout: 1m }
  - { id: again, title: Stamp it again, kind: code, connection: ledger, function: stamp, version: "1", with: { letter: "\${steps.stamp.output.stamped}" }, output: { type: object, properties: { stamped: ${FILE} }, required: [stamped] }, timeout: 1m }
  - { id: done, title: Done, kind: end, result: stamped }
output: { stamped: "\${steps.again.output.stamped}" }
deadline: 3d
`,
    ...Object.fromEntries(['one', 'two'].map((id) => [`tests/${id}.yaml`, `id: ${id}\ntitle: The letter ${id}\nworkflow: stamps\ninput: { ref: ${id}, letter: { name: ${id}.txt, text: Dear ${id} } }\nexpect: { result: stamped }\n`])),
  })
  open()
  const seen: string[] = []
  comes({}, {
    functions: [...ledgerFunctions({}), defineFunction({
      name: 'stamp', version: '1', kind: 'read', input: { letter: 'file' }, output: { stamped: 'file' },
      run: async ({ letter }, { files }) => {
        const { name, bytes } = await files.read(letter)
        const text = new TextDecoder().decode(bytes)
        seen.push(`${name}: ${text}`)
        return { stamped: await files.give({ name: `x-${name}`, bytes: new TextEncoder().encode(`RECEIVED ${text}`) }) }
      },
    })],
  })
  expect(saysOf(await run(stamps, { only: ['one', 'two'] }))).toEqual(passed('one', 'two'))
  expect(seen.sort()).toEqual(['one.txt: Dear one', 'two.txt: Dear two', 'x-one.txt: RECEIVED Dear one', 'x-two.txt: RECEIVED Dear two'])
}, 60_000)

test('a function that does one thing more than its action makes the test fail', async () => {
  open()
  comes({ twice: true })
  expect(saysOf(await run(RETURNS, { only: ['half'] }))).toEqual([['half', 'failed', null, [
    'get-invoice: decimal(${output.refunded}) == 50 is not true',
    'ledger: book-refund is once in the ledger and was done twice: refunds ref-000001 (new) and refunds ref-000002 (new) say the same',
  ]]])
}, 60_000)

test('a function that only reads, and changes something all the same, makes the test fail', async () => {
  open()
  comes({ readsWrite: true })
  const { results } = await run(RETURNS, { only: ['half'] })
  expect(results.map(({ result }) => result)).toEqual(['failed'])
  expect(results[0]!.failures).toContainEqual(expect.objectContaining({ check: 'other_change', forbidden: true, message: 'ledger: refunds ref-000001 (new). No action of this test did it' }))
}, 60_000)

describe('a worker that is not there', () => {
  test('never comes: nobody knows, and the tests wait for it once, not each of them', async () => {
    open(settings(), { comesWithinMs: 1_000 })
    const from = performance.now()
    const why = `worker_away: No worker of the connection "ledger" has come to ${door!.address}. Look into what it wrote.`
    expect(saysOf(await run(RETURNS, { runs: 5, atOnce: 3 }))).toEqual(['all', 'half', 'large'].flatMap((id) => Array.from({ length: 5 }, () => unknown(id, why))))
    expect([performance.now() - from < 5_000, await world.worldsOpen()]).toEqual([true, 0])
  }, 60_000)

  test('offers another version, or a function that takes something else', async () => {
    open()
    const other = comes({ shareVersion: '3' }, { name: 'one' })
    expect(saysOf(await run(RETURNS, { only: ['half'] }))).toEqual([
      unknown('half', 'worker_differs: The test needs the function "shareOf" in the version "2" of the connection "ledger". The workers that are there offer it in the version "3".'),
    ])
    await other.stop()
    await until('it is gone', () => door!.offered('ledger').length === 0)
    // the first one has a moment to come back, and another one comes in this moment
    comes({ percent: 'rate' }, { name: 'two' })
    expect(saysOf(await run(RETURNS, { only: ['half'] }))).toEqual([
      unknown('half', 'worker_differs: No worker takes the function "shareOf" in the version "2" of the connection "ledger". The workers that are there say that it takes another input than the release gives. Give the function another version when its input changes.'),
    ])
  }, 60_000)

  test('ends between two tests, and comes back', async () => {
    open()
    const worker = comes({}, { name: 'one' })
    expect(saysOf(await run(RETURNS, { only: ['half'] }))).toEqual(passed('half'))
    await worker.stop()
    const why = 'worker_away: The worker of the connection "ledger" ("one") does not ask for work any more. Look into what it wrote.'
    expect(saysOf(await run(RETURNS, { only: ['half', 'all'] }))).toEqual([unknown('all', why), unknown('half', why)])
    comes()
    await until('it is back', () => door!.offered('ledger').length > 0)
    expect(saysOf(await run(RETURNS, { only: ['half'] }))).toEqual(passed('half'))
  }, 60_000)

  test('starts again: it has a moment to come back, and nobody says before that it has gone', async () => {
    open(settings(), { betweenMs: 1_500 })
    const functions = [{ name: 'shareOf', version: '2', kind: 'read' as const }]
    const hangsUp = new AbortController()
    const asks = door!.next({ id: 'any', area: '' }, { worker: 'one', connection: 'ledger', functions, waitMs: 20_000 }, hangsUp.signal)
    const seen = () => [door!.offered('ledger').length, door!.isComplete('ledger')]
    await Bun.sleep(1_600)
    // it has said nothing for long, but its request waits here
    expect(seen()).toEqual([1, true])
    hangsUp.abort()
    expect(await asks).toBeNull()
    expect(seen()).toEqual([0, false])
    const waits = run(RETURNS, { only: ['half'] })
    await Bun.sleep(500)
    comes({}, { name: 'one' })
    expect(saysOf(await waits)).toEqual(passed('half'))
    expect(seen()).toEqual([4, true])
  }, 60_000)

  // the read of the step, the one before the action, the action, and the read that finds out what became of it
  test.each([['getInvoice', 1], ['getInvoice', 2], ['bookRefund', 1], ['getInvoice', 3]] as const)('disappears while its function %s runs for the %i. time', async (name, nth) => {
    open(settings(), { silentMs: 1_500 })
    const child = Bun.spawn([process.execPath, `${import.meta.dir}/returns.ts`], { env: { ...process.env, NEXGILE_RUNTIME: door!.address, NEXGILE_ACCESS_KEY: KEY, RETURNS_DIES: `${name} ${nth}` }, stdout: 'ignore', stderr: 'inherit' })
    const [result] = saysOf(await run(RETURNS, { only: ['half'] }))
    expect(result).toEqual(['half', 'could_not_run', expect.stringMatching(/^worker_away: The worker ".+" disappeared while its function ".+" ran\. Look into what it wrote\.$/), []])
    expect(result![2]).toContain(`"${name}"`)
    expect(await child.exited).not.toBe(0)
    // and nothing of it holds up the end
    const from = performance.now()
    await bench!.close()
    expect([performance.now() - from < 5_000, await world.worldsOpen()]).toEqual([true, 0])
  }, 60_000)

  test('ends after an action whose end nobody knows: the look at what became of it waits for nobody', async () => {
    open(settings(), { betweenMs: 1_000 })
    const one: RunningWorker = comes({
      first(name) {
        if (name !== 'bookRefund') return
        void one.stop()
        throw new Error('the answer was lost')
      },
    }, { name: 'one' })
    const from = performance.now()
    expect(saysOf(await run(RETURNS, { only: ['half'] }))).toEqual([unknown('half', 'worker_away: The worker of the connection "ledger" ("one") does not ask for work any more. Look into what it wrote.')])
    const over = performance.now()
    await bench!.close()
    expect([over - from < 20_000, performance.now() - over < 5_000]).toEqual([true, true])
  }, 60_000)
})

test('a step that fails while an action beside it is under way: what the action still does counts too', async () => {
  open()
  comes({
    first: (name) => (name === 'shareOf' ? Promise.reject(new Error('it cannot be computed')) : name === 'bookRefund' ? Bun.sleep(1_500) : undefined),
  })
  const both = returnsPackage({
    'tests/all.yaml': null, 'tests/large.yaml': null,
    'workflows/returns.yaml': RETURNS_FILES['workflows/returns.yaml']!
      .replace(/ {2}- (\{ id: amount.*), retry: .* \}\n {2}- (\{ id: book.*)\$\{steps\.amount\.output\.amount\}(.*)\n/, '  - { id: both, title: Both at once, kind: parallel, branches: [{ id: one, title: One, steps: [$1 }] }, { id: two, title: Two, steps: [$250.00$3] }] }\n')
      .replace(/^output: .*$/m, 'output: { amount: "50.00" }'),
  })
  const { results } = await run(both)
  // the action is in the systems and in the ledger, as the test expects it
  expect(results.map(({ failures }) => failures.map(({ check }) => check))).toEqual([['state', 'output']])
  expect(results[0]!.failures[0]!.message).toEndWith('it cannot be computed')
}, 60_000)

test('with one place for all of them, the calls of many tests wait for each other', async () => {
  open()
  let [now, most] = [0, 0]
  comes({
    async first() {
      most = Math.max(most, ++now)
      await Bun.sleep(20)
      now--
    },
  }, { atOnce: 1 })
  const report = await run(RETURNS, { runs: 4 })
  expect([report.passed, report.results.length, most]).toEqual([12, 12, 1])
}, 60_000)

test('a second bench has the same worker, and a function that fails once is asked again after its wait', async () => {
  open()
  let calls = 0
  comes({
    first(name) {
      if (name === 'shareOf' && ++calls === 1) throw new Error('not now')
    },
  })
  expect(saysOf(await run(RETURNS, { only: ['all'] }))).toEqual(passed('all'))
  expect(calls).toBe(2)
  await bench!.close()
  bench = world.bench({ workers: door }, settings())
  const from = performance.now()
  expect(saysOf(await run(RETURNS, { only: ['large'] }))).toEqual(passed('large'))
  // two hours of the test later, the worker that waits here is still the one that waits
  expect(performance.now() - from).toBeLessThan(20_000)
}, 60_000)

test('a function that does not answer is ended when the time of its step is over, and asked again', async () => {
  open()
  let calls = 0
  comes({
    first: (name, _, { signal }) => (name === 'shareOf' && ++calls === 1 ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))) : undefined),
  })
  const from = performance.now()
  expect(saysOf(await run(returnsPackage({ 'workflows/returns.yaml': RETURNS_FILES['workflows/returns.yaml']!.replace('timeout: 1m', 'timeout: 2s') }), { only: ['half'] }))).toEqual(passed('half'))
  // the clock of the test stands still for a function: these are real seconds
  expect([calls, performance.now() - from > 2_000]).toEqual([2, true])
}, 60_000)

describe('a worker with a system of its own, which all tests share', () => {
  const on = (id: 'half' | 'all', invoice: string, share: number, amount: string): string =>
    RETURNS_FILES[`tests/${id}.yaml`]!.replace(/^start: .*\n/m, '').replaceAll('inv-1', invoice).replace(/share: \d+/, `share: ${share}`).replaceAll(/== \d+/g, `== ${amount}`)
  const files = { 'tests/large.yaml': null, 'tests/half.yaml': on('half', 'inv-1001', 50, '240'), 'tests/all.yaml': on('all', 'inv-1011', 10, '50').replace('refunded}) == 50', 'refunded}) >= 50') }

  test('runs one test after the other, says so, and cannot begin with a state', async () => {
    open(settings('true'))
    let [now, most, named] = [0, 0, 0]
    comes({
      own: world.systems.urls.ledgerly,
      async first(_, __, { system }) {
        if (system !== null) named++
        most = Math.max(most, ++now)
        await Bun.sleep(5)
        now--
      },
    }, { atOnce: 10 })
    expect(bench!.hasOwnSystems(RETURNS)).toBe(false)
    const { results } = await run(returnsPackage(files))
    expect(results.map(({ test, result, notes }) => [test, result, notes])).toEqual(['all', 'half'].map((id) => [id, 'passed', ['"ledger" cannot show everything that it holds. What else changed there was not compared.']]))
    expect([most, named]).toEqual([1, 0])
    expect(saysOf(await run(RETURNS, { only: ['half'] }))).toEqual([
      unknown('half', 'no_own_system: The test says with what "ledger" begins. But this connection leads to a system that all tests share, and nobody can set its state here.'),
    ])
  }, 60_000)

  test('is only asked, and never told to act: the tests run side by side, and there is nothing to say', async () => {
    open(settings('true'))
    let [now, most] = [0, 0]
    comes({
      own: world.systems.urls.ledgerly,
      async first() {
        most = Math.max(most, ++now)
        await Bun.sleep(50)
        now--
      },
    }, { atOnce: 10 })
    const asks = returnsPackage({
      'tests/large.yaml': null, 'tests/half.yaml': null, 'ontology/actions/book-refund.yaml': null,
      'workflows/returns.yaml': RETURNS_FILES['workflows/returns.yaml']!.replace(/ {2}- \{ id: book.*\n/, ''),
      'tests/all.yaml': on('all', 'inv-1001', 10, '48').replace(/ {2}(systems|actions): .*\n/g, ''),
    })
    expect(bench!.hasOwnSystems(asks)).toBe(true)
    const { results } = await run(asks, { runs: 6 })
    expect(results.map(({ result, notes }) => [result, notes])).toEqual(Array.from({ length: 6 }, () => ['passed', []]))
    expect(most).toBeGreaterThan(1)
  }, 60_000)
})

test('no key, no worker: only who has the key of these tests gets work, and settings without one are refused', async () => {
  open()
  const wrong = comes({}, { key: `nxr_${'x'.repeat(43)}` })
  await expect(wrong.ended).rejects.toThrow('key')
  const own = settings()
  expect(() => TestWorkers.open({ settings: { ...own, development: { ...own.development!, workerKey: null } }, log: jsonLog(() => {}) })).toThrow('development.workerKey: is missing: with this key the worker of the connection "ledger" comes to the tests')
}, 60_000)

test('a connection without "test" is never touched, whoever waits for its work', async () => {
  const own = world.settings((text) => text.replace(/ {6}ledgerly:\n(?: {8}.*\n)+/, '      ledger: { kind: worker }\n').replace('development:\n', 'development:\n  workerKey: { env: WORKER_KEY }\n'))
  expect(TestWorkers.open({ settings: own, log: jsonLog(() => {}) })).toBeNull()
  bench = world.bench({}, own)
  expect(saysOf(await run(RETURNS, { only: ['half'] }))).toEqual([unknown('half', 'not_for_tests: The connection "ledger" is not marked as test. A test never touches it.')])
}, 60_000)
