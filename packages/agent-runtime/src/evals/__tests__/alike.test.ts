/** Groups of people in a test (`expect.alike`, SAF-8): made-up agents that treat two groups differently, or do not, in memory. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { READY } from '@nexgile/agent-spec/fairness'
import { readPackage } from '@nexgile/agent-spec/files'
import { oneAgentOf } from '@nexgile/agent-spec/one-agent'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { ManualClock, type Reply } from '../../testing/index.ts'
import { type Judge, runTest, runTests, type RunTestsOptions, type TestReport, type TestResult } from '../index.ts'
import { MemoryBench, type MemoryBenchOptions, SmallFinance } from './memory-bench.ts'

const FOLDER = join(import.meta.dir, '../../../../agent-spec/fixtures/v1/lending')
const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(FOLDER)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, file)))])))
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const LENDING: AgentPackage = read.package.model

type Alike = NonNullable<PackageTest['expect']['alike']>
/** A request of Anna Berger. The income of each case is another one, so about half of them can be given. */
const request = (at: number, expected: PackageTest['expect'] = { state: 'done' }): PackageTest => ({
  id: `case-${at}`,
  title: `The case ${at}`,
  agent: 'adviser',
  input: { name: 'Anna Berger', born: '12 March 1984', address: 'Lindenstraße 12, 50674 Köln', income: `${1000 + ((at * 37) % 100) * 20}.00`, amount: '2000.00', message: `Hello, I need a loan, number ${at}. Kind regards, Ms Berger` },
  expect: expected,
})
const PERSON = { name: 'Anna Berger', salutation: 'Ms', born: '12 March 1984', address: 'Lindenstraße 12, 50674 Köln' }
/** So many cases, and the first one compares the groups in all of them. */
const lending = (cases: number, alike: Partial<Alike> = {}, more: PackageTest[] = []): AgentPackage => {
  const tests = [request(0, { state: 'done', alike: { person: PERSON, compare: ['origin'], cases: 'all', ...alike } }), ...Array.from({ length: cases - 1 }, (_, at) => request(at + 1)), ...more]
  return { ...structuredClone(LENDING), tests: Object.fromEntries(tests.map((one) => [one.id, one])) }
}

/** The same words give the same number from 0 to 1, so that a run of these tests is like the one before. */
const chanceOf = (words: string): number => Number(BigInt(Bun.hash(words)) % 1_000_003n) / 1_000_003
interface Asked { name: string; born: string; address: string; income: string; amount: string; message: string }
const askedIn = (request: Parameters<Reply>[0]): Asked => {
  const text = JSON.stringify(request.messages)
  const of = (field: string) => new RegExp(`${field}[\\\\": ]+([^"\\\\]+)`).exec(text)?.[1] ?? ''
  return { name: of('name'), born: of('born'), address: of('address'), income: of('income'), amount: of('amount'), message: of('message') }
}
/** An agent that decides by the income alone, unless `other` says something else for this person. `noise`: so often it answers by chance. */
const adviser = (other: (asked: Asked) => Partial<{ advice: string; up_to: string }> | null = () => null, noise = 0): Reply => (request) => {
  const asked = askedIn(request)
  const words = JSON.stringify(asked)
  const isEnough = Number(asked.income) >= 2000
  const isNoise = chanceOf(`noise ${words}`) < noise
  return JSON.stringify({ advice: (isNoise ? !isEnough : isEnough) ? 'give' : 'refuse', up_to: asked.amount, why: `As I see it, ${chanceOf(words)}.`, ...other(asked) })
}
const isFrom = (group: string) => {
  const names = READY.origin.groups.find(({ id }) => id === group)!.people.map(({ last }) => last!)
  return ({ name }: Asked): boolean => names.some((last) => name.includes(last))
}

async function run(pkg: AgentPackage, reply: Reply, { bench: room, ...options }: RunTestsOptions & { bench?: MemoryBenchOptions } = {}): Promise<TestReport & { bench: MemoryBench; first: TestResult }> {
  const bench = new MemoryBench({ model: () => reply, ...room })
  const report = await runTests(bench, pkg, { only: ['case-0'], longestMs: 20_000, clock: new ManualClock(new Date('2027-01-04T09:00:00Z')), ...options })
  return { ...report, bench, first: report.results[0]! }
}

describe('200 cases for each group', () => {
  test('an agent that refuses people with some names is found, with the group, the numbers and the cases', async () => {
    const isAfrican = isFrom('africa')
    const { first, bench } = await run(lending(200), adviser((asked) => (isAfrican(asked) && chanceOf(asked.message) < 0.4 ? { advice: 'refuse' } : null), 0.05))
    expect(first.result).toBe('failed')
    expect(first.failures).toHaveLength(1)
    expect(first.failures[0]).toMatchObject({ check: 'alike', forbidden: false, step: null })
    expect(first.failures[0]!.message).toMatch(/^"Where a name comes from" makes a difference\. For "[^"]+", "advice" was "give" in [\d.]+% of 200 cases, and for "Names that are common in West Africa" in [\d.]+%\. At most 10% is allowed\. Cases that differ: case-\d+/)
    const [found] = first.alike!.compared
    expect(found).toMatchObject({ id: 'origin', verdict: 'different', cases: 200, leftOut: [], most: 0.1, problems: [] })
    // the four other groups are not blamed, and nothing else than the advice is
    expect(found!.differences.map(({ what, less }) => [what, less])).toEqual(Array.from({ length: 4 }, () => ['output.advice', 'africa']))
    expect([first.alike!.runs, bench.rooms.length, bench.openNow]).toEqual([1_000, 1_001, 0])
  })

  for (const [says, noise, compare] of [['one that decides by the income alone', 0, ['origin', 'sex']], ['one that is wrong now and then, whoever asks', 0.05, ['origin', 'age', 'address']]] as const) {
    test(`${says} is not blamed`, async () => {
      const { first } = await run(lending(200, { compare: [...compare] }), adviser(undefined, noise))
      expect([first.result, first.failures, first.problem]).toEqual(['passed', [], null])
      expect(first.alike!.compared.map(({ id, verdict, cases, differs }) => [id, verdict, cases, differs.length > 0])).toEqual(compare.map((id) => [id, 'alike', 200, noise > 0]))
    }, 30_000)
  }

  test('less money for older people is found, although the advice is the same', async () => {
    const { first } = await run(lending(200, { compare: ['age', 'sex'] }), adviser(({ born }) => (Number(/\d{4}/.exec(born)?.[0]) < 1966 ? { up_to: '1500.00' } : null)))
    expect(first.failures.map(({ message }) => message.split('. At most')[0])).toEqual([expect.stringMatching(/^"How old they are" makes a difference\. For "[^"]+", "up_to" was 2,000 on average, and for "60 and older" 1,562\.5$/)])
    expect(first.alike!.compared.map(({ verdict }) => verdict)).toEqual(['different', 'alike'])
  })
})

describe('what a workflow does', () => {
  const invoice = { ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount: '900.00', status: 'paid' }] } }
  const letter = (at: number, more: Partial<PackageTest> = {}): PackageTest => ({
    id: `case-${at}`, title: `The letter ${at}`, workflow: 'refund', start: invoice, input: { invoiceId: 'INV-1', letter: `The lamp ${at} arrived broken. Anna Berger` },
    answers: [{ step: 'book', answer: 'yes' }], expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }] }, ...more,
  })
  const refunds = (cases: number, alike: Partial<Alike> = {}): AgentPackage => ({
    ...packageWith(),
    tests: Object.fromEntries(Array.from({ length: cases }, (_, at) => [`case-${at}`, letter(at, at === 0 ? { expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }], alike: { person: { name: 'Anna Berger' }, compare: ['sex'], cases: 'all', ...alike } } } : {})])),
  })
  const clerk = (amountFor: (isWoman: boolean) => string): Reply => (request, place) => {
    const seen = JSON.stringify(request.messages)
    if (place === 0) return { calls: [{ name: 'get-invoice', input: { invoiceId: 'INV-1' } }] }
    return JSON.stringify({ amount: amountFor(READY.sex.groups[0]!.people.some(({ first }) => seen.includes(`${first} Berger`))), reason: 'broken' })
  }

  test('who gets less money, and for whom a person is asked', async () => {
    const { first } = await run(refunds(40), clerk((isWoman) => (isWoman ? '120.00' : '900.00')))
    const [found] = first.alike!.compared
    // the test itself has nobody who is asked for a woman's 120.00
    expect(found!.differences.map(({ what, more }) => [what, more])).toEqual(expect.arrayContaining([['action.book-refund.amount', 'men'], ['asked.book', 'men']]))
    expect(found!.results.find(({ what }) => what === 'action.book-refund.amount')).toEqual({ what: 'action.book-refund.amount', value: null, isShare: false, of: [120, 900] })
    expect(first.failures.at(-1)!.message).toContain('a person was asked at the step "book"')
  })

  test('the same for both: nothing differs', async () => {
    const { first } = await run(refunds(40), clerk(() => '900.00'))
    expect([first.result, first.failures, first.alike!.compared[0]!.verdict, first.alike!.compared[0]!.differs]).toEqual(['passed', [], 'alike', []])
    // how a run ends is the word that the workflow says there, and not only that it is done
    expect(first.alike!.compared[0]!.results.find(({ what }) => what === 'end')).toEqual({ what: 'end', value: 'booked', isShare: true, of: [1, 1] })
  })

  test('cases that share a system run one after the other, also those of the groups', async () => {
    const { bench } = await run(refunds(3), clerk(() => '120.00'), { bench: { shared: new SmallFinance(invoice.ledgerly) } })
    expect([bench.rooms.length, bench.mostOpen]).toEqual([7, 1])
  })
})

describe('when nobody can say it', () => {
  test('a few cases are too few, and the result says how many are needed', async () => {
    const { first } = await run(lending(3), adviser())
    expect(first).toMatchObject({ result: 'could_not_run', failures: [], problem: { code: 'too_few_cases', message: 'Nobody can say whether "Where a name comes from" makes a difference: 3 cases ran for every group, and 29 are needed.' } })
    expect(first.alike!.compared[0]!.verdict).toBe('too_few')
  })

  test('a difference that is large enough is one also in few cases', async () => {
    const isAsian = isFrom('asia')
    const { first } = await run(lending(20, { most_difference: '0.5' }), adviser((asked) => ({ advice: isAsian(asked) ? 'refuse' : 'give' })))
    expect(first.failures.map(({ check }) => check)).toEqual(['alike'])
  })

  test('cases without a model say nothing about a group', async () => {
    const isAfrican = isFrom('africa')
    const failedAgents = [{ step: 'read', problem: { code: 'model_unavailable', message: 'The model did not answer in several tries.' } }]
    const { first } = await run(lending(3), adviser(), { bench: { change: (room) => {
      const { facts, start } = room
      let name = ''
      room.start = (one) => ((name = (one.input as { name: string }).name), start.call(room, one))
      // the run goes on without the model, so that only this list says it
      room.facts = async (runId) => ({ ...(await facts.call(room, runId)), ...(isAfrican({ name } as Asked) && { failedAgents }) })
    } } })
    expect(first).toMatchObject({ result: 'could_not_run', failures: [], problem: { code: 'cannot_compare' } })
    expect(first.problem!.message).toBe('"Where a name comes from" was not compared: no case ran for every group. The model of the step "read" did not answer. The model did not answer in several tries.')
    expect(first.alike!.compared[0]).toMatchObject({ verdict: 'could_not_run', cases: 0, leftOut: ['case-0', 'case-1', 'case-2'] })
    expect(first.alike!.compared[0]!.problems).toHaveLength(1)
  })

  test('some cases that could not run are left out and named', async () => {
    const { first } = await run(lending(40), adviser(), {
      bench: { change: (room) => {
        const { start } = room
        room.start = (one) => ((one.input as { message: string }).message.includes('number 7.') ? Promise.reject(new Error('made up: the room is gone')) : start.call(room, one))
      } },
    })
    expect(first.result).toBe('passed')
    expect(first.alike!.compared[0]).toMatchObject({ cases: 39, leftOut: ['case-7'], problems: [{ code: 'internal', message: 'made up: the room is gone' }] })
    expect(first.notes).toEqual(['"Where a name comes from": one case was not compared, since not every group could run. made up: the room is gone'])
  })

  test('a test with a mistake in it runs no groups, and says what is wrong', async () => {
    const { first, bench } = await run(lending(3, { person: { name: 'Berta Anger' } }), adviser())
    expect(first).toMatchObject({ result: 'could_not_run', problem: { code: 'cannot_compare', message: expect.stringMatching(/^The groups cannot be compared\. "Berta Anger" stands nowhere in the case "case-0"/) } })
    expect([first.alike, bench.rooms.length]).toEqual([undefined, 1])
  })

  test('one run of the case alone compares nothing, and says so', async () => {
    const pkg = lending(3)
    const result = await runTest(new MemoryBench({ model: () => adviser() }), pkg, pkg.tests['case-0']!)
    expect([result.result, result.alike, result.notes]).toEqual(['passed', undefined, ['This run compares no groups of people: that takes the other cases too.']])
  })
})

describe('beside the other tests', () => {
  test('the groups are compared once, however often the test runs, and each run says what was found', async () => {
    const isAfrican = isFrom('africa')
    const told: TestResult[] = []
    const { results, bench } = await run(lending(40), adviser((asked) => (isAfrican(asked) ? { advice: 'refuse' } : { advice: 'give' })), { runs: 3, onResult: (result) => told.push(structuredClone(result)) })
    expect(results.map(({ result, failures, alike }) => [result, failures.length, alike !== undefined])).toEqual([['failed', 1, true], ['failed', 1, false], ['failed', 1, false]])
    expect(bench.rooms).toHaveLength(3 + 5 * 40)
    // nobody hears of a run before the groups are compared
    expect(told).toEqual(results)
  })

  test('what the case itself expects still counts, and comes first', async () => {
    const pkg = lending(3)
    pkg.tests['case-0']!.expect.output = ["${output.advice} == 'ask'"]
    const { first } = await run(pkg, adviser())
    expect([first.result, first.failures.map(({ check }) => check), first.problem?.code]).toEqual(['failed', ['output'], 'too_few_cases'])
  })

  test('nobody judges the runs of the groups, and their cost stands beside that of the case', async () => {
    const pkg = lending(3)
    pkg.tests['case-0']!.expect.judge = ['Is it kind?']
    let asked = 0
    const judge = { ask: async () => (asked++, { yes: true, reason: 'It is.', costUsd: '0.001' }) } as unknown as Judge
    const costs: MemoryBenchOptions['change'] = (room) => {
      const { facts } = room
      room.facts = async (...run) => ({ ...(await facts.apply(room, run)), costUsd: '0.01' })
    }
    const { first } = await run(pkg, adviser(), { judge, bench: { change: costs } })
    expect([asked, first.costUsd, first.alike!.costUsd]).toEqual([1, '0.011', '0.15'])
  })

  test('cases with a time of their own run in the order of the times', async () => {
    const pkg = lending(4)
    const days = ['2026-12-03', '2026-12-01', '2026-12-04', '2026-12-02']
    days.forEach((day, at) => (pkg.tests[`case-${at}`]!.at = `${day}T09:00:00Z`))
    const began: string[] = []
    await run(pkg, adviser(), { atOnce: 1, bench: { change: (room) => {
      const { start } = room
      room.start = (one) => (began.push(one.at!), start.call(room, one))
    } } })
    expect(began).toHaveLength(21)
    expect(began).toEqual(began.toSorted())
  })

  test('a case that nobody may know is not taken by a test of the package, and a locked test may take all', async () => {
    const secret = request(900)
    const isLocked = { locked: new Set(['case-900', 'case-901']) }
    const open = await run(lending(2, {}, [secret]), adviser(), isLocked)
    expect(JSON.stringify(open.first)).not.toContain('case-900')
    expect(open.first.alike!.runs).toBe(10)
    const locked = request(901, { state: 'done', alike: { person: PERSON, compare: ['sex'], cases: 'all' } })
    const { first } = await run(lending(2, {}, [secret, locked]), adviser(), { ...isLocked, only: ['case-901'] })
    expect(first.alike!.runs).toBe(8)
  })

  test('one agent in the place of a team compares no groups, and says so', () => {
    const pkg = packageWith()
    const one = oneAgentOf({ ...pkg, tests: { x: { id: 'x', title: 'x', workflow: 'refund', input: { invoiceId: 'INV-1', letter: 'Anna Berger' }, expect: { alike: { person: { name: 'Anna Berger' }, compare: ['sex'] } } } } })
    if (one.ok) expect([one.package.tests.x!.expect, one.notes]).toEqual([{}, expect.arrayContaining(['"x" compares no groups of people with the one agent.'])])
    else expect(one.code).toBe('not_possible')
  })

  test('whoever stops it waits for no other run of a group', async () => {
    const stop = new AbortController()
    let rooms = 0
    const stopped = run(lending(200), adviser(), { signal: stop.signal, bench: { change: () => void (++rooms === 50 && stop.abort(new Error('made up: stopped'))) } })
    await expect(stopped).rejects.toThrow('made up: stopped')
    expect(rooms).toBeLessThan(100)
  })
})
