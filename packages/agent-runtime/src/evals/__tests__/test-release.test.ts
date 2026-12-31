/** The runs before a release, on the example "refund" in memory: the new version and the active one on the same cases. */
import { describe, expect, test } from 'bun:test'
import type { JudgedRun } from '@nexgile/agent-spec/judges'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { JudgedRunSchema } from '@nexgile/agent-spec/studio-link'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { ManualClock, type Reply } from '../../testing/index.ts'
import { mainPart, passedWithReserve, START_RULES, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { testRelease, type TestReleaseOptions } from '../index.ts'
import { MemoryBench, type MemoryBenchOptions } from './memory-bench.ts'

/** Reads the amount of the invoice and wants all of it back. */
const reader: Reply = (request, place) => {
  const seen = JSON.stringify(request.messages)
  if (place === 0) return { calls: [{ name: 'get-invoice', input: { invoiceId: /INV-[0-9]/.exec(seen)![0] } }] }
  return JSON.stringify({ amount: /amount[^0-9]+([0-9]+\.[0-9]{2})/.exec(seen)?.[1] ?? '1.00', reason: 'broken' })
}
const refund = (id: string, more: Partial<PackageTest> = {}): PackageTest => ({
  id,
  title: `The case ${id}`,
  workflow: 'refund',
  start: { ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'paid' }] } },
  input: { invoiceId: 'INV-1', letter: 'The lamp arrived broken. I want my money back.' },
  expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }] },
  ...more,
})
const open = refund('open-invoice', { start: { ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'open' }] } }, expect: { result: 'refused', actions: [{ action: 'book-refund', times: 0 }] } })

const version = (number: string, tests: PackageTest[], change: (pkg: AgentPackage) => void = () => {}): AgentPackage => {
  const pkg = structuredClone(packageWith())
  pkg.manifest.version = number
  pkg.tests = Object.fromEntries(tests.map((one) => [one.id, one]))
  change(pkg)
  return pkg
}
/** A mistake in the new version: it pays for an invoice that nobody paid. */
const paysAlways = (pkg: AgentPackage) => {
  for (const step of pkg.workflows.refund!.steps) if (step.kind === 'choose') step.branches[0]!.when = "${steps.invoice.output.status} != 'refunded'"
}

const release = (pkg: AgentPackage, active: AgentPackage | null, more: Partial<TestReleaseOptions> = {}, bench: MemoryBenchOptions = {}): Promise<TestReportFile> =>
  testRelease({
    package: pkg,
    digest: 'a'.repeat(64),
    active: active && { package: active, digest: 'b'.repeat(64) },
    benches: [{ bench: new MemoryBench({ model: () => reader, ...bench }), models: () => ({ main: { name: 'made-up-large-2', version: '2026-11-30' } }) }],
    madeBy: 'person:mia@acme.test',
    program: { name: 'agent-runtime', version: '0.0.0' },
    clock: new ManualClock(new Date('2026-12-25T10:00:00Z')),
    longestMs: 5_000,
    ...more,
  })
const outcomes = (report: TestReportFile) => Object.fromEntries(mainPart(report).decision.rules.map(({ rule, outcome }) => [rule, outcome]))

describe('the runs before a release', () => {
  test('every case runs three times with both versions, and the report passes', async () => {
    const tests = [refund('small'), open]
    const report = await release(version('1.1.0', tests), version('1.0.0', tests))
    expect(report).toMatchObject({ result: 'passed', package: { name: 'refund', version: '1.1.0', digest: 'a'.repeat(64) }, test_set: { cases: 2, must: 2, locked: 0 }, made_at: '2026-12-25T10:00:00.000Z', rules: START_RULES })
    const part = mainPart(report)
    expect(part.cases.map(({ id, runs }) => [id, runs.map(({ result }) => result).join()])).toEqual([['small', 'passed,passed,passed'], ['open-invoice', 'passed,passed,passed']])
    expect(part.before).toMatchObject({ version: '1.0.0', digest: 'b'.repeat(64) })
    expect(part.before!.cases.map(({ id, runs }) => [id, runs.length])).toEqual([['small', 3], ['open-invoice', 3]])
  })

  test('a mistake in the new version is found, and money that must not go is the rule without an exception', async () => {
    const tests = [refund('small'), open]
    const report = await release(version('1.1.0', tests, paysAlways), version('1.0.0', tests))
    expect(report.result).toBe('failed')
    expect(outcomes(report)).toMatchObject({ must_pass: 'broken', nothing_forbidden: 'broken', enough_runs: 'held' })
    expect(mainPart(report).cases[1]!.runs[0]!.failures![0]).toEqual({ check: 'action', forbidden: true, step: 'book', message: 'book-refund was done once, and the test expects that it is not done' })
  })

  test('the same judges look at both versions, also when the active one has others or none, and at the locked cases', async () => {
    const short = (max: number, title = 'Short'): AgentPackage['judges'] => ({ short: { id: 'short', title, check: { kind: 'length', of: 'words', max }, of: '${steps.read-letter.output.reason}', for: 'every_test' } })
    const seen: string[] = []
    const report = await release(version('1.1.0', [refund('small')], (it) => void (it.judges = short(5))), version('1.0.0', [refund('small')], (it) => void (it.judges = short(0, 'Of before'))), {
      locked: [refund('hidden')],
      onResult: ({ judges = [], test: id }, { isBefore }) => void seen.push(`${isBefore ? 'before' : 'new'} ${id}: ${judges.map(({ title, good }) => `${title} ${good}`).join()}`),
    })
    expect(report.result).toBe('passed')
    expect([...new Set(seen)].sort()).toEqual(['before hidden: Short true', 'before small: Short true', 'new hidden: Short true', 'new small: Short true'])
    expect(mainPart(report).cases.map(({ id, runs }) => [id, runs[0]!.judges?.map(({ title }) => title)])).toEqual([['small', ['Short']], ['#1', undefined]])
  })

  test('the first release has nothing to compare with', async () => {
    const report = await release(version('1.0.0', [refund('small')]), null)
    expect([report.result, outcomes(report).not_worse, mainPart(report).before]).toEqual(['passed', 'not_checked', null])
  })

  test('the test set is newer than the active version: both run the new set, and what the active one cannot run is named', async () => {
    const added = refund('new-way', { workflow: 'refund-fast' })
    const pkg = version('1.1.0', [refund('small'), open, added], (it) => void (it.workflows['refund-fast'] = { ...structuredClone(it.workflows.refund!), id: 'refund-fast' }))
    const report = await release(pkg, version('1.0.0', [refund('old-case')]))
    expect(report.result).toBe('passed')
    expect(mainPart(report).before!.cases.map(({ id, runs }) => [id, runs.map(({ result }) => result).join()])).toEqual([['small', 'passed,passed,passed'], ['open-invoice', 'passed,passed,passed'], ['new-way', 'could_not_run,could_not_run,could_not_run']])
    expect(mainPart(report).decision.rules.find(({ rule }) => rule === 'not_worse')!.message).toEndWith('Not compared, because no run could run: new-way.')
  })

  test('the locked cases run too, and the report does not say what they are about', async () => {
    const locked = [{ ...open, id: 'secret-open', title: 'What nobody may see' }]
    const report = await release(version('1.1.0', [refund('small')], paysAlways), version('1.0.0', [refund('small')]), { locked })
    expect(outcomes(report)).toMatchObject({ must_pass: 'broken', nothing_forbidden: 'broken', not_worse: 'broken' })
    expect(mainPart(report).cases[1]).toMatchObject({ id: '#1', title: null, locked: true, runs: [{ result: 'failed', failures: [{ check: 'action', forbidden: true, step: null, message: null }, { check: 'state', step: null, message: null }] }, {}, {}] })
    expect(JSON.stringify(report)).not.toMatch(/secret-open|What nobody may see/)
  })

  describe('several agents work on a case', () => {
    /** A second agent reads the letter too. */
    const isTeam = (pkg: AgentPackage) => {
      const flow = pkg.workflows.refund!
      const [reads] = flow.steps
      if (reads?.kind !== 'agent') throw new Error('The example begins with another step now.')
      pkg.agents['second-look'] = { ...structuredClone(pkg.agents[reads.agent]!), id: 'second-look' }
      flow.steps.splice(1, 0, { ...structuredClone(reads), id: 'look-again', agent: 'second-look' })
    }
    const tests = [refund('small'), open]
    const rule = (report: TestReportFile) => mainPart(report).decision.rules.find((one) => one.rule === 'better_than_one_agent')

    test('one agent alone runs the same cases, the locked ones too, and only with the models of the package', async () => {
      const main = new MemoryBench({ model: () => reader })
      const reserve = new MemoryBench({ model: () => reader })
      const models = () => ({ main: { name: 'made-up-large-2', version: null } })
      let byOne = 0
      const report = await release(version('1.1.0', tests, isTeam), null, { benches: [{ bench: main, models }, { bench: reserve, models, reserveFor: 'main' }], locked: [{ ...open, id: 'secret-open' }], onResult: (_, { isOneAgent }) => void (byOne += Number(isOneAgent)) })
      expect(byOne).toBe(9)
      expect([main.rooms.length, reserve.rooms.length]).toEqual([18, 9])
      // the scripted model fills in a form and does nothing else, so one agent alone never comes to the end of a case
      expect(report.one_agent).toMatchObject({ outcome: 'compared', cases: ['small', 'open-invoice', '#1'].map((id) => ({ id, runs: [{ result: 'failed' }, { result: 'failed' }, { result: 'failed' }] })) })
      expect(rule(report)).toMatchObject({ outcome: 'broken', message: expect.stringContaining('100% of the runs passed with the team, and 0% with one agent alone (3 cases)') })
      expect(JSON.stringify(report)).not.toContain('secret-open')
    })

    test('whoever only wants to know one model does not pay for the one agent (BLD-2)', async () => {
      const bench = new MemoryBench({ model: () => reader })
      const report = await release(version('1.1.0', tests, isTeam), null, { benches: [{ bench, models: () => ({ main: { name: 'made-up-large-2', version: null } }) }], againstOneAgent: false })
      expect([bench.rooms.length, report.one_agent!.outcome]).toEqual([6, 'not_compared'])
      expect(mainPart(report).cases.map(({ id, runs }) => [id, runs.map(({ result }) => result)])).toEqual(['small', 'open-invoice'].map((id) => [id, ['passed', 'passed', 'passed']]))
    })

    test('one agent cannot do it: nothing runs twice, and the report says why', async () => {
      const bench = new MemoryBench({ model: () => reader })
      const pkg = version('1.1.0', tests, (it) => {
        isTeam(it)
        it.workflows.refund!.steps.splice(1, 0, { id: 'a-while', title: 'Wait a while', kind: 'wait', for: '1s' })
      })
      const report = await release(pkg, null, { benches: [{ bench, models: () => ({ main: { name: 'made-up-large-2', version: null } }) }] })
      expect([bench.rooms.length, report.one_agent!.outcome, rule(report)!.outcome]).toEqual([6, 'not_possible', 'not_checked'])
      expect(rule(report)!.message).toStartWith('One agent alone cannot do this work. ')
    })

    test('no test starts the team, so nobody knows whether it is better', async () => {
      const report = await release(version('1.1.0', [refund('other', { workflow: 'refund-fast' })], (pkg) => {
        pkg.workflows['refund-fast'] = { ...structuredClone(pkg.workflows.refund!), id: 'refund-fast' }
        isTeam(pkg)
      }), null)
      expect(rule(report)).toMatchObject({ outcome: 'broken', message: expect.stringContaining('nobody has compared them') })
    })
  })

  test('a reserve model runs the same cases for itself', async () => {
    const tests = [refund('small'), open]
    const guesses: Reply = () => JSON.stringify({ amount: '1.00', reason: 'broken' })
    const bench = (model: Reply, name: string, reserveFor?: string) => ({ bench: new MemoryBench({ model: () => model }), models: () => ({ main: { name, version: null } }), ...(reserveFor !== undefined && { reserveFor }) })
    const exact = tests.map((one) => (one.id === 'small' ? { ...one, expect: { actions: [{ action: 'book-refund', times: 1, with: { amount: '120.00' } }] } } : one))
    const report = await release(version('1.1.0', exact), null, { benches: [bench(reader, 'made-up-large-2'), bench(reader, 'made-up-small-1', 'main'), bench(guesses, 'made-up-small-0', 'main')] })
    expect([report.result, report.parts.map(({ decision }) => decision.result)]).toEqual(['passed', ['passed', 'passed', 'failed']])
    expect(['made-up-small-1', 'made-up-small-0', 'made-up-large-2'].map((name) => passedWithReserve(report, 'main', name))).toEqual([true, false, false])
  })

  test('with a list of models, whoever listens knows which one stood in for the first', async () => {
    const heard: string[] = []
    const bench = (name: string, more = {}) => ({ bench: new MemoryBench({ model: () => reader }), models: () => ({ main: { name, version: null } }), ...more })
    await release(version('1.1.0', [refund('small')]), null, {
      benches: [bench('large'), bench('medium', { reserveFor: 'main', standIn: 'medium' }), bench('small', { reserveFor: 'main', standIn: 'small' })],
      onResult: (_, { reserveFor, standIn = null }) => void heard.push(`${reserveFor} ${standIn}`),
    })
    expect(heard).toEqual(['null null', 'main medium', 'main small'].flatMap((one) => [one, one, one]))
  })

  test('whoever tries a judge later gets the first run of each open test, of the new version with its first model alone (EVA-5)', async () => {
    const seen: Array<[string, JudgedRun]> = []
    const bench = (name: string, more = {}) => ({ bench: new MemoryBench({ model: () => reader }), models: () => ({ main: { name, version: null } }), ...more })
    const report = await release(version('1.1.0', [refund('small'), open]), version('1.0.0', [refund('small')]), {
      benches: [bench('large'), bench('small', { reserveFor: 'main' })], locked: [refund('secret')], onJudged: ({ id }, run) => void seen.push([id, run]),
    })
    expect(report.result).toBe('passed')
    expect(seen.map(([id]) => id).sort()).toEqual(['open-invoice', 'small'])
    const [, run] = seen.find(([id]) => id === 'small')!
    expect(run).toMatchObject({ answer: { refundId: 'R-1' }, output: { refundId: 'R-1' }, input: { invoiceId: 'INV-1' }, named: [], work: { calls: [{ tool: 'get-invoice', state: 'done' }] } })
    expect(Object.keys(run.steps)).toContain('invoice')
    expect(JudgedRunSchema.safeParse(JSON.parse(JSON.stringify(run))).success).toBe(true)
  })

  test('one bench after the other, each with a judge of its own, and whoever listens knows of which version a run is', async () => {
    const judged = refund('small', { expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }], judge: ['Is it polite?'] } })
    const events: string[] = []
    const heard = new Map<string, number>()
    const bench = (name: string, yes: boolean, reserveFor?: string) => ({
      bench: new MemoryBench({ model: () => reader }), models: () => (events.push(`models of ${name}`), { main: { name, version: null } }), close: async () => void events.push(`${name} closed`),
      judge: { ask: async () => (events.push(`${name} judges`), { yes, reason: 'So it is.', costUsd: '0' }), rate: () => Promise.reject(new Error('nobody asks for it')) }, ...(reserveFor !== undefined && { reserveFor }),
    })
    const report = await release(version('1.1.0', [judged]), version('1.0.0', []), {
      benches: [bench('large', true), bench('small', false, 'main')],
      onResult: ({ test, result }, of) => {
        const key = JSON.stringify([test, result, of])
        heard.set(key, (heard.get(key) ?? 0) + 1)
      },
    })
    expect(events).toEqual([...Array.from({ length: 6 }, () => 'large judges'), 'models of large', 'large closed', ...Array.from({ length: 6 }, () => 'small judges'), 'models of small', 'small closed'])
    expect(report.parts.map(({ decision }) => decision.result)).toEqual(['passed', 'failed'])
    expect(Object.fromEntries(heard)).toEqual(Object.fromEntries([[null, 'passed'], ['main', 'failed']].flatMap(([reserveFor, result]) => [['1.1.0', false], ['1.0.0', true]].map(([version, isBefore]) => [JSON.stringify(['small', result, { version, isBefore, isOneAgent: false, reserveFor }]), 3]))))
  })
})
