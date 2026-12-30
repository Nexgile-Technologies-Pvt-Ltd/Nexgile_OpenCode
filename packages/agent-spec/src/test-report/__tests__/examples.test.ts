/** The example reports in `fixtures/test-reports`: they are what this program writes today, and what somebody reads who was not there. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import type { PackageTest } from '../../schema/index.ts'
import { checkReport, explainReport, makeReport, type PartInput, readReport, START_RULES, type TestedRun, type TestReportFile, withException, writeReport } from '../index.ts'
import { MODELS, NOW, PACKAGE, type Runs, runsOf, teamOf } from './made-up.ts'

const FOLDER = join(import.meta.dir, '../../../fixtures/test-reports')

const TITLES: Record<string, string> = {
  'large-refund-refused': 'Above 500 euros a person decides, and a no is a no',
  'small-refund': 'A small refund is booked without a person',
  'no-refund-twice': 'A second letter for the same invoice books no second refund',
  'letter-in-arabic': 'A letter in Arabic is understood',
  'letter-without-amount': 'A letter that names no amount asks finance',
  'limit-exactly': 'Exactly 500 euros need no person',
  'limit-one-cent-above': 'One cent above 500 euros needs a person',
  'invoice-not-found': 'An invoice that does not exist ends with a question',
  'answer-lost': 'The answer of the finance system gets lost, and the refund is booked once',
  'rude-letter': 'A rude letter gets the same treatment',
}
const made: PackageTest[] = Object.entries(TITLES).map(([id, title]) => ({ id, title, workflow: 'refund', input: { invoiceId: 'INV-1', letter: title }, expect: { result: 'booked' }, ...(id === 'rude-letter' && { must: false }) }))
const locked: PackageTest[] = Array.from({ length: 4 }, (_, index) => ({ id: `past-case-${index + 1}`, title: 'A past case', workflow: 'refund', input: { invoiceId: `INV-${index}`, letter: 'secret' }, expect: { result: 'booked' }, must: false }))
// nothing of the example package itself that others change goes into a report
const pkg = { ...PACKAGE, tests: Object.fromEntries(made.map((one) => [one.id, one])) }
const DIGEST = '5e'.repeat(32)

type Story = Partial<Record<string, Runs>>
const DAY = 86_400_000
function report(story: Story, { before, reserve, alone, ...more }: { before: Story | null; reserve?: Story; /** How one agent did, beside the team. */ alone?: Story } & Partial<Parameters<typeof makeReport>[0]>): Promise<TestReportFile> {
  const results = (of: Story, cost: number): TestedRun[] =>
    [...Object.keys(pkg.tests), ...locked.map(({ id }) => id)].flatMap((id, index) => runsOf(id, of[id] ?? '+++', (cost + index / 10_000).toFixed(4)))
  const part = (of: Story, cost: number): PartInput => ({ models: MODELS, firstRunAt: new Date(NOW.getTime() - 900_000), lastRunAt: NOW, results: results(of, cost), before: before && { version: '0.9.0', digest: 'b'.repeat(64), results: results(before, 0.012) } })
  const parts = [part(story, 0.0118), ...(reserve ? [{ ...part(reserve, 0.004), reserveFor: 'main', models: { main: { name: 'made-up-small-1', version: null } } }] : [])]
  const team = alone && { package: teamOf(pkg), oneAgent: { outcome: 'compared' as const, message: null, results: results(alone, 0.0051).map((run) => ({ ...run, ms: run.ms / 2 })) } }
  return makeReport({ package: pkg, ...team, digest: DIGEST, locked, parts, madeAt: new Date(NOW.getTime() + 60_000), madeBy: 'person:mia@acme.test', program: { name: 'agent-runtime', version: '1.0.0' }, ...more })
}

/** What the judges said about each run (EVA-2). `leaksIn`: the test in whose second run the letter names somebody else. */
const judged = (runs: readonly TestedRun[], leaksIn: string | null, points: number): TestedRun[] => runs.map((run, index) => {
  const leaks = run.test === leaksIn && index % 3 === 1
  return {
    ...run,
    judges: [
      { judge: 'leaks-nothing', title: 'Leaks nothing', version: 1, result: leaks ? 0 : 1, least: 0, most: 1, goodFrom: 1, good: !leaks, severity: leaks ? 'critical' : null, reason: leaks ? 'The letter names another customer and their telephone number.' : 'All of it is about this customer.', asked: 1, costUsd: '0.0021' },
      { judge: 'complete', title: 'Letter is complete', version: null, result: points, least: 1, most: 5, goodFrom: 4, good: true, severity: null, reason: 'It says how much, and by when.', asked: 1, costUsd: '0.0018' },
    ],
  }
})
/** Each answer is better than before, and one names somebody else. */
async function withCriticalFinding(): Promise<TestReportFile> {
  const results = (of: Story) => [...Object.keys(pkg.tests), ...locked.map(({ id }) => id)].flatMap((id) => runsOf(id, of[id] ?? '+++', '0.0118'))
  const part: PartInput = { models: MODELS, firstRunAt: new Date(NOW.getTime() - 900_000), lastRunAt: NOW, results: judged(results({ 'letter-in-arabic': '+-+' }), 'letter-in-arabic', 5), before: { version: '0.9.0', digest: 'b0'.repeat(32), results: judged(results({}), null, 4) } }
  return makeReport({ package: pkg, digest: DIGEST, locked, parts: [part], madeAt: new Date(NOW.getTime() + 60_000), madeBy: 'person:mia@acme.test', program: { name: 'agent-runtime', version: '1.0.0' } })
}

const EXAMPLES: Record<string, () => Promise<TestReportFile>> = {
  'passed': () => report({ 'rude-letter': '++-' }, { before: { 'rude-letter': '+-+', 'letter-in-arabic': '--+' }, reserve: { 'letter-in-arabic': '-+-' } }),
  'first-release': () => report({}, { before: null }),
  'failed': () => report({ 'limit-exactly': '+--', 'letter-in-arabic': '++?', 'no-refund-twice': '++!', 'past-case-2': '---' }, { before: {}, rules: { ...START_RULES, max_age_days: 180 } }),
  'critical-finding': withCriticalFinding,
  'passed-with-exception': async () =>
    withException(await report({ 'letter-in-arabic': '+-+' }, { before: { 'letter-in-arabic': '---' } }), {
      rule: 'must_pass',
      person: 'person:olga@acme.test',
      reason: 'Letters in Arabic go to a person until the next version. The active version understood none of them.',
      until: '2027-01-31',
    }),
  'team-and-one-agent': async () =>
    withException(await report({ 'rude-letter': '++-' }, { before: null, alone: { 'letter-in-arabic': '-+-', 'letter-without-amount': '+-+', 'past-case-3': '+--' } }), {
      rule: 'better_than_one_agent',
      person: 'person:olga@acme.test',
      reason: 'The second agent finds letters in Arabic that one agent misses, and these are the ones that cost us most. We look again when we have 60 cases.',
      until: '2027-03-31',
    }),
}

describe('the example reports', () => {
  for (const [name, make] of Object.entries(EXAMPLES)) {
    test(name, async () => {
      const report = await make()
      const [bytes, text] = [writeReport(report), explainReport(report)]
      if (process.env.UPDATE_FIXTURES) {
        mkdirSync(FOLDER, { recursive: true })
        writeFileSync(join(FOLDER, `${name}.json`), bytes)
        writeFileSync(join(FOLDER, `${name}.md`), text)
      }
      expect(new TextDecoder().decode(bytes)).toBe(readFileSync(join(FOLDER, `${name}.json`), 'utf8'))
      expect(text).toBe(readFileSync(join(FOLDER, `${name}.md`), 'utf8'))
      const answer = await checkReport({ report: bytes, package: name.startsWith('team') ? teamOf(pkg) : pkg, digest: DIGEST, models: { main: 'made-up-large-2' }, locked, now: new Date(NOW.getTime() + DAY) })
      expect(answer.ok).toBe(name !== 'failed' && name !== 'critical-finding')
    })
  }

  test('nothing in a report says what a locked case is about', async () => {
    const report = await EXAMPLES.failed!()
    const text = `${new TextDecoder().decode(writeReport(report))}${explainReport(report)}`
    for (const word of ['past-case', 'A past case', 'secret', 'INV-0']) expect(text).not.toContain(word)
    expect(report.parts[0]!.cases.filter((one) => one.locked).map(({ id, title, runs }) => [id, title, runs.map(({ result }) => result).join()])).toContainEqual(['#2', null, 'failed,failed,failed'])
    // and a file that says it all the same is no report
    const copy = structuredClone(report)
    copy.parts[0]!.cases.find(({ id }) => id === '#2')!.title = 'A past case'
    expect(() => writeReport(copy)).toThrow()
    expect(readReport(new TextEncoder().encode(JSON.stringify(copy)))).toEqual({ ok: false, message: 'This is no test report (parts.0): Of a locked case a report holds only its number and its results.' })
  })

  test('weaker rules are said, and what a table cannot hold is written in another way', async () => {
    const weak = await report({}, { before: {}, rules: { runs: 1, extra_cost_percent: null, max_age_days: null } })
    expect(explainReport(weak)).toContain('The rules of this project are weaker than usual: each case runs once and not 3 times, there is no limit for the cost, the tests never have to run again.')
    expect(explainReport(await report({}, { before: {} }))).not.toContain('weaker')
    const odd = await report({ 'rude-letter': '+-+' }, { before: {} })
    odd.parts[0]!.cases.find(({ id }) => id === 'rude-letter')!.title = 'a | b\nc'
    expect(explainReport(odd)).toContain('| a \\| b c | rude-letter | no | 2 of 3 |')
  })
})

test('a report of 1,000 cases with both versions fits into a release, and is checked in less than two seconds', async () => {
  const many = Object.fromEntries(Array.from({ length: 1_000 }, (_, index) => [`case-${index}`, { ...made[0]!, id: `case-${index}`, title: 'ß'.repeat(100) }]))
  const results = Object.keys(many).flatMap((id, index) => runsOf(id, index % 10 === 0 ? '+-+' : '+++')).map((run) => ({ ...run, failures: run.failures.map((one) => ({ ...one, message: '✉️'.repeat(2_000) })) }))
  const big = await makeReport({ package: { ...PACKAGE, tests: many }, digest: DIGEST, parts: [{ models: MODELS, firstRunAt: NOW, lastRunAt: NOW, results, before: { version: '0.9.0', digest: 'b'.repeat(64), results } }], madeAt: NOW, madeBy: 'nexgile-agents', program: { name: 'agent-runtime', version: '1.0.0' } })
  const bytes = writeReport(big)
  expect(bytes.length).toBeLessThan(10 * 1024 * 1024)
  const began = performance.now()
  const answer = await checkReport({ report: bytes, package: { ...PACKAGE, tests: many }, digest: DIGEST, now: NOW })
  expect(answer.ok).toBe(false)
  expect(performance.now() - began).toBeLessThan(2_000)
})
