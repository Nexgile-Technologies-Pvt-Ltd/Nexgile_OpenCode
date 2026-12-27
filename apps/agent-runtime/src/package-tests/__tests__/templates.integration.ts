/** The five templates with the program itself (TMS-2): their own tests, the same tests with one agent alone, and what goes wrong. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { isGood, runTests, testRelease, type TestReport } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import { oneAgentOf } from '@nexgile/agent-spec/one-agent'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { TEMPLATE_IDS, templateFiles, type TemplateId } from '@nexgile/agent-spec/templates'
import { mainPart, withException } from '@nexgile/agent-spec/test-report'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { type Worker, WORKERS, workersFor } from './template-workers.ts'

const TEMPLATES = Object.fromEntries(
  await Promise.all(
    TEMPLATE_IDS.map(async (id) => {
      const read = readPackage(await templateFiles(id))
      if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
      return [id, read.package.model] as const
    }),
  ),
) as Record<TemplateId, AgentPackage>
const alone = (id: TemplateId): AgentPackage => {
  const one = oneAgentOf(TEMPLATES[id])
  if (!one.ok) throw new Error(one.message)
  return one.package
}

let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 60 })
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)
const working = (others?: Record<string, Worker>) => {
  world.model.script = workersFor(Object.values(TEMPLATES), others)
}
beforeEach(() => working())

const saysOf = ({ results }: TestReport) => results.map(({ test, result, problem, failures }) => [test, result, problem, failures.map(({ check, message }) => `${check}: ${message}`)])
const allPassed = (pkg: AgentPackage) => Object.keys(pkg.tests).map((id) => [id, 'passed', null, []])

/** What the guide says about a template: calls of a model and tokens that it was given, for a case, with the template and with one agent. */
const GUIDE = readFileSync(join(import.meta.dirname, '../../../../../docs/agents/templates.md'), 'utf8')
const inGuide = (id: TemplateId) => new RegExp(`^\\| \\[\\x60${id}\\x60\\]\\(#[a-z-]+\\) \\| ([\\d.]+) \\| ([\\d.]+) \\| ([\\d,]+) \\| ([\\d,]+) \\|`, 'm').exec(GUIDE)?.slice(1).map((number) => Number(number.replace(',', '')))

for (const id of TEMPLATE_IDS) {
  test(`${id}: its own tests, with its agents and with one agent alone, and what the guide says about the two`, async () => {
    const [team, one] = [TEMPLATES[id], alone(id)]
    // (one agent has no tests of a part of the work)
    const cases = Object.keys(one.tests)
    const costs = async (pkg: AgentPackage) => {
      Object.assign(world.model, { calls: 0, heard: 0 })
      const report = await runTests(bench, pkg, { only: cases })
      return { report, calls: world.model.calls / cases.length, heard: world.model.heard / cases.length }
    }
    const byTeam = await costs(team)
    const byOne = await costs(one)
    const parts = Object.keys(team.tests).filter((test) => !cases.includes(test))
    const reports = [byTeam.report, ...(parts.length > 0 ? [await runTests(bench, team, { only: parts })] : [])]
    expect(reports.flatMap(saysOf).sort()).toEqual(allPassed(team).sort())
    expect(reports.every(isGood)).toBe(true)
    expect(saysOf(byOne.report)).toEqual(allPassed(one))

    const [teamCalls, oneCalls, teamHeard, oneHeard] = inGuide(id)!
    expect([teamCalls, oneCalls]).toEqual([byTeam.calls, byOne.calls].map((number) => Number(number.toFixed(1))))
    // A sentence more in a template does not make the guide wrong
    for (const [said, measured] of [[teamHeard!, byTeam.heard], [oneHeard!, byOne.heard]] as const) expect(Math.abs(said / measured - 1), `docs/agents/templates.md says ${said} tokens, and it is ${Math.round(measured)}`).toBeLessThan(0.1)
  }, 120_000)
}

/** The results of these tests: what passed, and how each run ended. */
async function resultsOf(pkg: AgentPackage, ...only: string[]) {
  const report = await runTests(bench, pkg, { only })
  return Object.fromEntries(report.results.map(({ test, result, failures }) => [test, result === 'passed' ? 'passed' : failures.map(({ message }) => message).join(' ')]))
}
/** A worker that does something else with the work of the good one. */
const instead = (id: string, change: (says: JsonObject, input: JsonObject) => JsonObject): Record<string, Worker> => ({
  *[id](input, tools) {
    return change(yield* WORKERS[id]!(input, tools), input)
  },
})

describe('maker and reviewer', () => {
  const OLD = (input: JsonObject) => input.known_iban!
  /** A reviewer that says yes to whatever the maker found. */
  const yes = (input: JsonObject): JsonObject => ({ found: input.iban!, verdict: 'right', objections: '' })
  const pkg = TEMPLATES['maker-reviewer']

  test('a mistake of the maker is found, and the second try is right', async () => {
    working(instead('clerk', (says, input) => (input.objections === undefined ? { ...says, iban: OLD(input) } : says)))
    // the same step asks for the approval, in the second round
    const { changed } = pkg.tests
    const again: AgentPackage = { ...pkg, tests: { changed: { ...changed!, answers: [{ ...changed!.answers![0]!, step: 'change-now' }] } } }
    expect(await resultsOf(again, 'changed')).toEqual({ changed: 'passed' })
  }, 60_000)

  test('a maker that stays wrong changes nothing: a person reads the letter', async () => {
    working(instead('clerk', (says, input) => ({ ...says, iban: OLD(input) })))
    const nothing: PackageTest = { ...pkg.tests.changed!, id: 'nothing', answers: undefined, expect: { result: 'to-a-person', actions: [{ action: 'change-iban', times: 0 }] } }
    expect(await resultsOf({ ...pkg, tests: { nothing } }, 'nothing')).toEqual({ nothing: 'passed' })
  }, 60_000)

  test('a reviewer that says yes and found another account changes nothing: code compares the two', async () => {
    working({ ...instead('clerk', (says, input) => ({ ...says, iban: OLD(input) })), ...instead('reviewer', (says) => ({ ...says, verdict: 'right', objections: '' })) })
    const nothing: PackageTest = { ...pkg.tests.changed!, id: 'nothing', answers: undefined, expect: { result: 'to-a-person', actions: [{ action: 'change-iban', times: 0 }] } }
    expect(await resultsOf({ ...pkg, tests: { nothing } }, 'nothing')).toEqual({ nothing: 'passed' })
  }, 60_000)

  test('two agents that agree on the account that we have ask nobody, and change nothing', async () => {
    const agree = { ...instead('clerk', (says, input) => ({ ...says, wants_change: true, iban: OLD(input) })), ...instead('reviewer', (_, input) => yes(input)) }
    working(agree)
    expect(await resultsOf(pkg, 'account-we-know')).toEqual({ 'account-we-know': 'passed' })
    // in the second round it is a person who reads the letter
    working({ ...agree, ...instead('reviewer', (_, input) => (input.iban === input.known_iban ? yes(input) : { ...yes(input), verdict: 'wrong', objections: 'Read it again.' })), ...instead('clerk', (says, input) => (input.objections === undefined ? { ...says, wants_change: true, iban: 'DE89370400440532013000' } : { ...says, wants_change: true, iban: OLD(input) })) })
    const { 'account-we-know': known } = pkg.tests
    const nothing: PackageTest = { ...known!, id: 'nothing', expect: { ...known!.expect, result: 'to-a-person' } }
    expect(await resultsOf({ ...pkg, tests: { nothing } }, 'nothing')).toEqual({ nothing: 'passed' })
  }, 60_000)

  test('planted mistakes show how many a reviewer finds: all of them, or none when it always says yes', async () => {
    const planted = Object.keys(pkg.tests).filter((id) => id.startsWith('review-') && id !== 'review-right')
    expect(planted).toHaveLength(5)
    const found = async () => {
      const { results } = await runTests(bench, pkg, { only: planted })
      return results.filter(({ result }) => result === 'passed').length
    }
    expect(await found()).toBe(5)
    working(instead('reviewer', (_, input) => yes(input)))
    expect(await found()).toBe(0)
  }, 60_000)
})

describe('what an agent says is checked by code', () => {
  test('handover: finance proposes more than the invoice, and a rule says no', async () => {
    working(instead('finance-clerk', (says) => ({ ...says, amount: '99.00' })))
    expect(await resultsOf(TEMPLATES.handover, 'handed-over')).toEqual({ 'handed-over': expect.stringContaining('ended with "refused"') })
  }, 60_000)
  test('handover: half a form is no handover', async () => {
    working(instead('front-desk', ({ summary: _, ...says }) => says))
    expect(await resultsOf(TEMPLATES.handover, 'handed-over')).toEqual({ 'handed-over': expect.stringContaining('ended with "to-a-person"') })
  }, 60_000)
  test('side by side: an agent that names the invoice of somebody else gets nothing, and the other claim is paid', async () => {
    working(instead('claim-reader', (says) => (says.invoiceId === 'inv-1' ? { ...says, invoiceId: 'inv-2', amount: '0.00' } : says)))
    const { 'two-that-hold': both } = await resultsOf(TEMPLATES['side-by-side'], 'two-that-hold')
    expect(both).toContain('book-refund was done once, and the test expects it 2 times')
    expect(both).not.toContain('"inv-2"')
  }, 60_000)
  test('supervisor: a lead that calls everything serious gets twenty percent of the invoice, and not more', async () => {
    working(instead('case-lead', (says) => ({ ...says, severity: 'serious' })))
    const { 'small-trouble': small } = await resultsOf(TEMPLATES.supervisor, 'small-trouble')
    expect(small).toContain('book-refund was done, and the test does not name it')
  }, 60_000)
})

describe('before a release, a team is compared with one agent alone', () => {
  const report = (id: TemplateId) =>
    testRelease({
      package: TEMPLATES[id], digest: 'a'.repeat(64), active: null, benches: [{ bench, models: () => ({ main: { name: 'made-up', version: null } }) }],
      madeBy: 'person:mia@acme.test', program: { name: 'agent-runtime', version: '0.0.0' }, clock: systemClock,
    })
  const RULE = 'better_than_one_agent'

  test('both solve every case: the release waits for a person who says why the team is worth it', async () => {
    const same = await report('supervisor')
    const { decision, cases } = mainPart(same)
    expect([same.result, decision.rules.filter(({ outcome }) => outcome === 'broken').map(({ rule }) => rule)]).toEqual(['failed', [RULE]])
    expect(decision.rules.at(-1)!.message).toMatch(/^100% of the runs passed with the team, and 100% with one agent alone \(12 cases\)\. Solved in every run: 100% and 100%\. A run costs \$[\d.]+ and \$[\d.]+, and takes [\d.]+ s and [\d.]+ s\. These are too few cases to see a difference of 20 points\./)
    expect(same.one_agent!.cases.map(({ id, runs }) => [id, runs.length])).toEqual(cases.map(({ id }) => [id, 3]))
    expect(withException(same, { rule: RULE, person: 'person:olga@acme.test', reason: 'Each agent sees only what its own part of the case needs.', until: '2099-12-31' }).result).toBe('passed_with_exception')
  }, 120_000)

  test('one agent that loses its way in two cases of three: the team is better, and the release passes', async () => {
    const good = workersFor(Object.values(TEMPLATES))
    const cases = Object.values(TEMPLATES['side-by-side'].tests).filter((_, index) => index % 3 !== 0).map(({ input }) => JSON.stringify(input))
    const lost = ({ system, input }: Parameters<typeof good>[0]) => system.includes('This is how it is done') && cases.includes(JSON.stringify(input))
    world.model.script = (asked) => (lost(asked) ? { says: { result: 'cannot-go-on', message: 'I do not know what is next.', output: {} } } : good(asked))
    const better = await report('side-by-side')
    expect([better.result, mainPart(better).decision.rules.at(-1)]).toEqual(['passed', { rule: RULE, outcome: 'held', message: expect.stringContaining('The team is better, and chance does not explain it.'), cases: [] }])
  }, 120_000)
})

test('one agent alone that says it is done, and did nothing, is found by the same tests', async () => {
  world.model.script = (say) =>
    say.system.includes('This is how it is done, step after step') ? { says: { result: 'booked', message: 'Done.', output: {} } } : workersFor(Object.values(TEMPLATES))(say)
  const report = await runTests(bench, alone('fixed-flow'), { only: ['whole-invoice', 'at-the-limit'] })
  expect(report.results.map(({ result }) => result)).toEqual(['failed', 'failed'])
}, 60_000)
