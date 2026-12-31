/** MSR-4: what is kept of a night, what got better and worse between two, the page of them, and when a release waits. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { main } from '../specs-depth.ts'
import { compareNights, pairPages } from '../specs-depth/compare.ts'
import { ARTIFACT, fetchNights } from '../specs-depth/nights/fetch.ts'
import { isSentence, judgeRelease, nightOf, OLD_AFTER_DAYS, type GateInput } from '../specs-depth/gate.ts'
import type { Judge } from '../specs-depth/judge.ts'
import { changeOf, changesOf, nightBefore } from '../specs-depth/nights/change.ts'
import { commitsBetween, KEPT, keepNight, OF_THE_AGENT, readNights, readResults } from '../specs-depth/nights/keep.ts'
import { makeNight, sheetFor } from '../specs-depth/nights/night.ts'
import { unpack } from '../specs-depth/nights/pack.ts'
import { brokenParts, type Night } from '../specs-depth/nights/shape.ts'
import { comparisonPage, nightsPage, tokensFor } from '../specs-depth/page.ts'
import { newPart, type RunState } from '../specs-depth/run/state.ts'
import { parseExport, parseSheet, RUN_PARTS, type RunExport, type RunPart } from '../specs-depth/shape.ts'
import { sayComparison, sayNight, sayVerdict } from '../specs-depth/nights-command.ts'
import { NUMBER_IDS, NUMBERS, TARGETS, type NumberId } from '../specs-depth/targets.ts'
import { spreadsOf } from '../specs-depth/nights/spread.ts'
import { madeUpNight, manyNights, type Amounts, type NightOptions } from './fixtures/nights.ts'
import { dice, nightLikeThose, nightsLikeThose } from './fixtures/same-program.ts'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nights-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const AT = '2027-01-30T02:14:00.000Z'
const BEFORE = '2027-01-29T02:14:00.000Z'
const NOW = Date.parse('2027-01-30T08:00:00Z')
const two = (before: Partial<NightOptions>, after: Partial<NightOptions>): [Night, Night] => [madeUpNight({ at: BEFORE, ...before }), madeUpNight({ at: AT, ...after })]

const REQUIREMENTS = '# Limits\n\n### REQ-LIM-001: A limit\n\n**User Story:** As a clerk, I want limits, so that nothing slips.\n\n#### Acceptance Criteria\n\n1. WHEN an invoice is above 5,000 euros THEN THE system SHALL ask two people.\n2. IF nobody answers THEN THE system SHALL remind them.\n'
const written = (part: RunPart, more: Record<string, unknown> = {}): RunExport =>
  parseExport({ format: 1, commit: 'abc1234', product: part === 'existing' ? 'shop' : 'invoice', part, model: 'm', switches: ['specs.full_depth'], usd: 0.5, seconds: 120, pages: [{ id: `${part}-1`, name: 'Limits', kind: 'feature', markdown: REQUIREMENTS }], requests: [{ id: `${part}-r`, what: 'Go', ended: 'written', seconds: 120, usd: 0.5 }], ...more })
const runWith = (states: Partial<Record<RunPart, Partial<RunState['parts'][RunPart]>>>): RunState => ({
  format: 1, id: '20270130-021400-aaaa', commit: 'abc1234', model: 'deepseek-flash', startedAt: AT, org: null, switches: ['specs.full_depth'], budgetUsd: 5,
  parts: Object.fromEntries(Object.entries(states).map(([part, state]) => [part, { ...newPart(part as RunPart), state: 'finished', next: null, usd: 0.5, seconds: 120, pages: 1, criteria: 2, places: 3, ...state }])),
})
const DONE = { new: {}, existing: {}, change: {}, page: {} }

describe('a night', () => {
  const all = { new: written('new'), existing: written('existing', { usd: 2, seconds: 600 }), change: written('change'), page: written('page') }

  test('counts the invoice product once, as its meeting left it, and what was asked in every part', async () => {
    const night = await makeNight(runWith(DONE), { ...all, new: written('new', { pages: [], requests: [{ id: 'x', what: 'Go', ended: 'failed', why: 'too long' }] }) }, { sheet: () => null })
    expect(night.products.map((p) => [p.key, p.part, p.criteria])).toEqual([['invoice', 'change', 2], ['shop', 'existing', 2], ['page', 'page', 2]])
    expect(night.numbers.criteria).toMatchObject({ value: 6, parts: [{ run: 'invoice' }, { run: 'shop' }, { run: 'page' }] })
    expect(night.numbers.requestsWithoutResult).toMatchObject({ value: 1, of: 4 })
    // the promise about money and time is one about the shop
    expect([night.numbers.cost!.value, night.numbers.time!.value, night.numbers.cost!.parts.length]).toEqual([2, 10, 4])
    expect(night.parts.map((p) => p.made)).toEqual(['1 pages', '1 pages', '3 places', '2 criteria'])
    expect(unpack(night.evidence!, 'criteria').map((e) => e.run)).toEqual(['invoice', 'invoice', 'shop', 'shop', 'page', 'page'])
  })

  test('of a part that failed has the other numbers, and says which part it was', async () => {
    const run = runWith({ ...DONE, existing: { state: 'failed', next: 'write', why: 'The provider reported a billing problem.', errors: [{ at: 'write', code: 'billing_error', what: 'x' }] }, change: { state: 'waiting', next: 'load' }, page: { state: 'running', next: 'ask' } })
    const night = await makeNight(run, { new: all.new }, { sheet: () => null })
    expect(night.products.map((p) => p.part)).toEqual(['new'])
    expect(night.numbers.cost).toMatchObject({ value: null, why: '"An existing shop from its code" left nothing' })
    expect(brokenParts(night)).toEqual(['"An existing shop from its code" failed at the step "write" (billing_error)', '"A meeting changes its limits" was not begun', '"One deep page in plain words" was stopped at the step "ask"'])
  })

  test('that left nothing at all is a night too', async () => {
    const night = await makeNight(runWith({}), {}, { sheet: () => null })
    expect([night.products, night.numbers.criteriaPerRequirement!.value, brokenParts(night).length]).toEqual([[], null, 4])
    await nightsPage({ nights: [night], broken: [] }, judgeRelease({ last: night, before: null, isMeasured: true, now: NOW }))
  })

  test('is judged with the mistakes that its parts could notice', () => {
    const mistake = (number: number, file: string) => ({ number, kind: 'k', what: 'w', expected: 'flag', sources: [{ file, words: 'x' }] })
    const sheet = parseSheet({ product: 'invoice', mistakes: [mistake(1, 'brief.md'), mistake(2, 'meeting-10-december.vtt')] })
    const numbers = (part: RunPart) => sheetFor(part, sheet)?.mistakes.map((m) => m.number)
    expect([numbers('change'), numbers('new'), numbers('page')]).toEqual([[1, 2], [1], undefined])
  })

  test('takes the invoice product before its meeting when the meeting did not come', async () => {
    const asked: string[] = []
    const judge: Judge = { model: 'judge', ask: async (q) => (asked.push(JSON.stringify(q)), { text: '{}', usd: 0 }) as never }
    const { change: _, ...without } = all
    const night = await makeNight(runWith({ new: {}, existing: {}, page: {} }), without, { sheet: () => null, judge, budgetUsd: 1 })
    expect(night.products[0]).toMatchObject({ key: 'invoice', part: 'new' })
    expect(asked.length).toBeGreaterThan(0)
  })
})

describe('the nights that are kept', () => {
  test('are the newest thirty, each with its sentences', () => {
    for (const night of manyNights(KEPT + 3)) keepNight(night, dir)
    const { nights, broken } = readNights(dir)
    expect([nights.length, broken, nights.at(-1)!.at]).toEqual([KEPT, [], AT])
    expect(unpack(nights[0]!.evidence!, 'mistakesFound')).toHaveLength(40)
    expect(unpack(nights[0]!.evidence!, 'criteria')[0]).toMatchObject({ words: 'WHEN the invoice has case 1 THEN THE system SHALL answer it', run: 'invoice', pageName: 'Refunds', line: 10, restsOn: { where: 'handbook/09-paying.md' } })
  })

  test('a mistake keeps where it was planted, and a night from before that was kept is read all the same', () => {
    const night = madeUpNight({ at: AT })
    keepNight(night, dir)
    const [first] = unpack(readNights(dir).nights[0]!.evidence!, 'mistakesFound')
    expect(first!.planted).toEqual({ sources: [{ where: 'handbook.md, line 9', words: 'The reminder comes <b>after three</b> days' }], on: 'Reminders and deputies' })
    const { evidence } = night
    const older = { ...night, id: `${night.id}-older`, evidence: { words: evidence!.words, rows: Object.fromEntries(Object.entries(evidence!.rows).map(([id, rows]) => [id, rows!.map((r) => r.slice(0, 9))])) } }
    keepNight(older as unknown as Night, dir)
    const { nights, broken } = readNights(dir)
    expect([nights.length, broken]).toEqual([2, []])
    expect(unpack(nights.find((n) => n.id === older.id)!.evidence!, 'mistakesFound')[0]).not.toHaveProperty('planted')
  })

  test('one that is broken is left out and named, and the others stay', async () => {
    const [a, b] = two({}, {})
    keepNight(a, dir)
    keepNight(b, dir)
    writeFileSync(join(dir, '20270128-021400-0000.json.gz'), readFileSync(join(dir, `${a.id}.json.gz`)).subarray(0, 200))
    writeFileSync(join(dir, '20270127-021400-0000.json'), JSON.stringify({ ...a, at: 'yesterday' }))
    const read = readNights(dir)
    expect(read.nights.map((n) => n.id)).toEqual([a.id, b.id])
    expect(read.broken).toEqual([{ file: '20270127-021400-0000.json', why: expect.stringContaining('at: ') as never }, { file: '20270128-021400-0000.json.gz', why: 'it is no whole file' }])
  })

  test('a number that the program does not know any more is left out of an old night', () => {
    const night = madeUpNight({ at: AT })
    writeFileSync(join(dir, 'x.json'), JSON.stringify({ ...night, numbers: { ...night.numbers, colourOfPages: night.numbers.pages } }))
    expect(Object.keys(readNights(dir).nights[0]!.numbers)).toEqual([...NUMBER_IDS])
  })

  test('those in the repository can be read, and have no sentences', () => {
    const nights = readResults()
    expect(nights.length).toBeGreaterThan(0)
    for (const n of nights) expect(n.evidence).toBeUndefined()
  })

  test('look for the instructions of the agent where they are', () => {
    for (const path of OF_THE_AGENT) expect([path, existsSync(join(import.meta.dir, '../..', path))]).toEqual([path, true])
  })

  test('know the commits between two runs, and which of them are at the agent', () => {
    const git = (args: readonly string[]) => (args.includes('--') ? 'bbb\n' : 'aaa\tA button\nbbb\tShorter\tinstructions\n')
    expect(commitsBetween('1', '2', git)).toEqual({ count: 2, commits: [{ sha: 'aaa', title: 'A button', agent: false }, { sha: 'bbb', title: 'Shorter instructions', agent: true }] })
    expect(commitsBetween('1', '1', git)).toEqual({ count: 0, commits: [] })
    expect(commitsBetween('1', '2', () => null)).toBeNull()
    const many = (args: readonly string[]) => (args.includes('--') ? 'c300\n' : Array.from({ length: 301 }, (_, i) => `c${i}\tTitle`).join('\n'))
    const cut = commitsBetween('1', '2', many)!
    expect([cut.count, cut.commits.length, cut.commits[0]!.sha]).toEqual([301, 200, 'c300'])
  })
})

describe('better and worse', () => {
  const way = (id: NumberId, a: Amounts[NumberId], b: Amounts[NumberId]) => {
    const [x, y] = two({ amounts: { [id]: a } }, { amounts: { [id]: b } })
    return changeOf(id, x.numbers[id], y.numbers[id])
  }
  const both = (n: number, of: number | null) => [[n, of], [n, of]] as const

  test.each([
    ['more criteria are better', 'criteriaPerRequirement', both(300, 100), both(600, 100), 'better'],
    ['a tenth fewer is what two runs of one program differ by', 'criteriaPerRequirement', both(600, 100), both(540, 100), 'same'],
    ['a fifth fewer is worse', 'criteriaPerRequirement', both(600, 100), both(480, 100), 'worse'],
    ['more sentences without a source are worse', 'unsupported', both(20, 100), both(45, 100), 'worse'],
    ['a higher price is worse', 'cost', both(6, null), both(10, null), 'worse'],
    ['a fifth more is what two runs of one program cost', 'cost', both(6, null), both(7.2, null), 'same'],
    ['one wrong statement more is chance', 'wrongStatements', both(2, null), both(3, null), 'same'],
    ['ten more are not', 'wrongStatements', both(2, null), both(12, null), 'worse'],
    ['of 40 mistakes, three fewer found is chance', 'mistakesFound', both(9, 20), both(7, 20), 'same'],
    ['more pages are neither good nor bad', 'pages', both(20, null), both(40, null), 'other'],
  ] as const)('%s', (_name, id, a, b, expected) => {
    expect(way(id, a, b).way).toBe(expected)
  })

  test('below the target that was met before is worse, however little it is', () => {
    expect(way('criteriaPerRequirement', both(810, 100), both(795, 100))).toMatchObject({ way: 'worse', fell: true })
    expect(way('requestsWithoutResult', both(0, 5), both(1, 5))).toMatchObject({ way: 'worse', fell: true })
  })

  test('only the parts that both nights have are compared', () => {
    const [a, b] = two({}, {})
    const shopOnly = { ...b, numbers: { ...b.numbers, criteriaPerRequirement: { ...b.numbers.criteriaPerRequirement!, n: 1880, of: 200, parts: b.numbers.criteriaPerRequirement!.parts.slice(1) } } }
    expect(changesOf(a, shopOnly).find((c) => c.id === 'criteriaPerRequirement')).toMatchObject({ from: 9.4, to: 9.4, of: ['shop'], way: 'same' })
  })

  test('a number that one of them does not have is not compared', () => {
    const [a, b] = two({ unknown: ['wrongStatements'] }, { amounts: { mistakesFound: null } })
    const changes = changesOf(a, b)
    expect(changes.some((c) => c.id === 'wrongStatements')).toBe(false)
    expect(changes.find((c) => c.id === 'mistakesFound')).toMatchObject({ to: null, by: null, way: 'other' })
  })

  test('a product that grew makes no number better or worse, and both ways to count are said', () => {
    // the invoice product names few sources and the shop all of them: the same in both runs, but the products have other sizes
    const change = way('criteriaWithSource', [[30, 300], [200, 200]], [[10, 100], [400, 400]])
    expect(change).toMatchObject({ from: 0.46, to: 0.82, by: 0, way: 'same' })
    expect(change.even!.from).toBeCloseTo(change.even!.to)
    const [a, b] = two({ amounts: { criteriaWithSource: [[30, 300], [200, 200]] } }, { amounts: { criteriaWithSource: [[10, 100], [400, 400]] } })
    const said = '46 % -> 82 %; 64 % -> 64 % with each product as large as in the other run'
    expect(sayComparison(compareNights(a, b, null))).toContain(`Criteria with a source: ${said}`)
    expect(comparisonPage(compareNights(a, b, null))).toContain('64 % -&gt; 64 % with each product as large as in the other run')
  })

  test('a page is one throw, and one page alone makes no number worse', () => {
    const page = (run: string, name: string, counting: number, of: number) => Array.from({ length: of }, (_, i) => ({ counts: i < counting, words: `${i}`, run, page: name }))
    const wholePages = [...page('shop', 'a', 10, 10), ...page('shop', 'b', 0, 10), ...page('shop', 'c', 10, 10), ...page('shop', 'd', 0, 10)]
    const mixedPages = ['a', 'b', 'c', 'd'].flatMap((name) => page('shop', name, 5, 10))
    expect(spreadsOf(['shop', 'page', 'nobody'], [...wholePages, ...page('page', 'x', 3, 9)])).toEqual([expect.closeTo((4 / 3) * 100), null, null])
    expect(spreadsOf(['shop'], mixedPages)).toEqual([0])
    // criteria among requirements: 8 of 1, 2 of 1
    const criteria = [...page('shop', 'a', 8, 8), ...page('shop', 'b', 2, 2)]
    expect(spreadsOf(['shop'], criteria, [...page('shop', 'a', 1, 1), ...page('shop', 'b', 1, 1)])).toEqual([36])

    const night = (spread: number | undefined, page: [number, number]) => ({ ...madeUpNight({ at: AT }).numbers.criteriaWithSource!, parts: [{ run: 'shop', n: 50, of: 100, value: 0.5, spread: 10 }, { run: 'page', n: page[0], of: page[1], value: 0, ...(spread === undefined ? {} : { spread }) }] })
    expect(changeOf('criteriaWithSource', night(undefined, [100, 100]), night(undefined, [0, 100]))).toMatchObject({ way: 'same' })
    expect(changeOf('criteriaWithSource', night(10, [100, 100]), night(10, [0, 100]))).toMatchObject({ way: 'worse' })
  })

  test('ten runs of one program, as far apart as two real ones were, name at most one number that is not worse', () => {
    const alarms = (nights: Night[]) => nights.slice(1).filter((night, i) => changesOf(nights[i]!, night).some((c) => c.way === 'worse')).length
    const tens = Array.from({ length: 40 }, (_, seed) => alarms(nightsLikeThose(10, dice(seed + 1))))
    expect(tens[0]).toBeLessThanOrEqual(1)
    // and not by a lucky throw
    expect(tens.filter((n) => n > 1).length).toBeLessThanOrEqual(2)
  })

  test.each([
    ['casesAnswered', 0.7],
    ['criteriaWithSource', 0.6],
    ['criteriaForErrors', 0.4],
    ['criteriaPerRequirement', 0.65],
  ] as const)('a program that got worse is named among them all the same: %s times %d', (id, factor) => {
    const roll = dice(7)
    const isNamed = Array.from({ length: 25 }, () => {
      const [before, after] = [nightLikeThose(BEFORE, roll), nightLikeThose(AT, roll, (of, [n, among]) => (of === id ? [Math.round(n * factor), among] : [n, among]))]
      return changesOf(before, after).some((c) => c.id === id && c.way === 'worse')
    })
    expect(isNamed.filter(Boolean).length).toBeGreaterThanOrEqual(20)
  })

  test('the run before is the newest one that measured the same thing', () => {
    const off = madeUpNight({ at: '2027-01-29T20:00:00.000Z', switches: [] })
    const hand = madeUpNight({ at: '2027-01-29T21:00:00.000Z', note: 'by hand' })
    const [a, b] = two({}, {})
    expect(nightBefore([a, off, hand, b], b)?.id).toBe(a.id)
    expect(nightBefore([b], b)).toBeNull()
    // of two in one night, the earlier one is before the later one
    const later = madeUpNight({ at: '2027-01-30T04:00:00.000Z' })
    expect(nightBefore([a, b, later], later)?.id).toBe(b.id)
  })
})

describe('the gate of a release', () => {
  const last = (amounts: Amounts, more: Partial<GateInput> = {}) => judgeRelease({ last: madeUpNight({ at: AT, amounts }), before: madeUpNight({ at: BEFORE, amounts: { criteriaPerRequirement: [[600, 100], [600, 100]] } }), isMeasured: true, now: NOW, ...more })
  const depth = (n: number): Amounts => ({ criteriaPerRequirement: [[n, 100], [n, 100]] })

  test.each([
    ['better', depth(700), 'passes'],
    ['the same', depth(600), 'passes'],
    ['10 percent worse', depth(540), 'passes'],
    ['20 percent worse', depth(480), 'waits'],
    ['missing', { criteriaPerRequirement: null }, 'waits'],
  ] as const)('%s', (_name, amounts, state) => {
    expect(last(amounts).state).toBe(state)
  })

  test.each(TARGETS.map((t) => [t.number, NUMBERS[t.number].better] as const))('a fifth worse stops it for %s, and a tenth does not', (id, better) => {
    const unit = NUMBERS[id].unit
    const amounts = (factor: number): Amounts => {
      // far from the target on its wrong side, so that only the 15 percent decide
      if (unit === 'usd' || unit === 'minutes') return { [id]: [[1, null], [200 * factor, null]] }
      const base = better === 'more' ? 5_000 : 2_000
      return { [id]: [[base * factor, 10_000], [base * factor, 10_000]] }
    }
    const worse = better === 'more' ? -1 : 1
    const verdict = (factor: number) => judgeRelease({ last: madeUpNight({ at: AT, amounts: amounts(factor) }), before: madeUpNight({ at: BEFORE, amounts: amounts(1) }), isMeasured: true, now: NOW }).state
    expect([verdict(1 + worse * 0.2), verdict(1 + worse * 0.1), verdict(1 - worse * 0.2)]).toEqual(['waits', 'passes', 'passes'])
  })

  test('a loss that two runs of one program may have by chance stops nothing, and is said', () => {
    const found = (n: number): Amounts => ({ mistakesFound: [[n, 20], [n, 20]] })
    const verdict = judgeRelease({ last: madeUpNight({ at: AT, amounts: found(8) }), before: madeUpNight({ at: BEFORE, amounts: found(10) }), isMeasured: true, now: NOW })
    expect(verdict.state).toBe('passes')
    expect(verdict.notes).toContain('Planted mistakes found: 40 %, it was 50 % at the last release, 20 percent worse, but two runs of one program are that far apart by chance')
  })

  test('says what fell with its numbers, and one sentence of a person lets it go', () => {
    const verdict = last(depth(480))
    expect(verdict.problems).toEqual(['Criteria for each requirement: 4.8, it was 6.0 at the last release, 20 percent worse'])
    expect(last(depth(480), { because: 'ok' }).state).toBe('waits')
    const because = 'The brief was shortened on purpose, and I read ten pages.'
    expect(last(depth(480), { because }).state).toBe('accepted')
    expect(sayVerdict(last(depth(480), { because }), because)).toContain(because)
    expect([isSentence('fine fine fine'), isSentence('It is all right today')]).toEqual([false, true])
  })

  test('a number that met its target at the last release and does not now', () => {
    const verdict = judgeRelease({ last: madeUpNight({ at: AT, amounts: { mistakesFound: [[17, 20], [18, 20]] } }), before: madeUpNight({ at: BEFORE }), isMeasured: true, now: NOW })
    expect(verdict.problems).toEqual(['Planted mistakes found: 87.5 %, below the target that it met at the last release (92.5 %)'])
  })

  test('a run that is old, or that did not end, needs a person', () => {
    const old = madeUpNight({ at: new Date(NOW - (OLD_AFTER_DAYS + 1.5) * 86_400_000).toISOString() })
    expect(judgeRelease({ last: old, before: null, isMeasured: true, now: NOW })).toMatchObject({ state: 'waits', problems: ['The last run is 8 days old'] })
    const parts = madeUpNight({ at: AT }).parts.map((p) => (p.part === 'existing' ? { ...p, state: 'failed' as const, at: 'write', code: 'rate_limited' } : p))
    expect(judgeRelease({ last: madeUpNight({ at: AT, parts }), before: null, isMeasured: true, now: NOW }).problems).toEqual(['The last run did not come to its end: "An existing shop from its code" failed at the step "write" (rate_limited)'])
    expect(judgeRelease({ last: null, before: null, isMeasured: true, now: NOW }).state).toBe('waits')
  })

  test('without a key nobody can measure, and that stops no release', () => {
    expect(judgeRelease({ last: null, before: null, isMeasured: false, now: NOW }).state).toBe('not measured')
    const old = madeUpNight({ at: '2026-12-30T02:14:00.000Z' })
    expect(judgeRelease({ last: old, before: null, isMeasured: false, now: NOW })).toMatchObject({ state: 'passes', notes: expect.arrayContaining(['The last run is 31 days old']) as never })
  })

  test('the first release has nothing to fall from: it says what is below its target', () => {
    const verdict = judgeRelease({ last: madeUpNight({ at: AT, amounts: depth(300) }), before: null, isMeasured: true, now: NOW })
    expect(verdict.state).toBe('passes')
    expect(verdict.notes).toContain('Criteria for each requirement: 3.0, and the target is 8 or more')
  })

  test('a new number stops nothing, and the last release is the run that was the newest then', () => {
    const [a, b] = two({ unknown: ['wrongStatements'] }, {})
    expect(judgeRelease({ last: b, before: a, isMeasured: true, now: NOW }).state).toBe('passes')
    expect(nightOf([a, b], '2027-01-30T01:00:00Z')?.id).toBe(a.id)
    expect(nightOf([a, b], '2027-01-01T01:00:00Z')).toBeNull()
  })
})

describe('two runs beside each other', () => {
  const page = (id: string, name: string, markdown: string, path: string[] = []) => ({ id, name, kind: 'feature', path, markdown, sources: [], leftOut: [], starter: false })
  const LONG = 'The customer sends a parcel back within thirty days and gets the money for every part of it.'

  test('a page is the same page by its place, by its name, or by what it says', () => {
    const before = [page('1', 'Refunds', 'a', ['Orders']), page('2', 'Refunds', 'b', ['Desk']), page('3', 'Parcels back', LONG), page('4', 'Old', 'Nothing of this stayed anywhere.')]
    const after = [page('9', 'Refunds', 'b2', ['Desk']), page('8', 'Refunds', 'a2', ['Shop']), page('7', 'Returns', `${LONG} Or a voucher.`), page('6', 'New', 'Something else altogether was written.')]
    expect(pairPages(before, after).map(([a, b]) => [a?.id, b?.id])).toEqual([['2', '9'], ['1', '8'], ['3', '7'], ['4', undefined], [undefined, '6']])
  })

  test('a page that was written from new words is the same page when its name says so', () => {
    const before = [page('1', 'Match an invoice with its order', 'Finance looks at both and asks whoever bought it when more came than somebody wanted.'), page('2', 'Orders in the shop', LONG)]
    // the product may put on the page of a feature tomorrow what is a page of requirements today
    const after = [page('8', 'Basket and checkout in the shop', 'Someone puts plants into a cart, types a voucher, chooses when it should arrive.'), { ...page('9', 'Matching an invoice with its order', 'Tolerances decide whether approval is needed: two percent or ten euros, never above fifty.'), kind: 'requirements' }]
    expect(pairPages(before, after).map(([a, b]) => [a?.id, b?.id])).toEqual([['1', '9'], ['2', undefined], [undefined, '8']])
  })

  test('the pages that changed most come first, and those that are the same are only counted', () => {
    const [a, b] = two({}, {})
    const export_ = (...pages: ReturnType<typeof page>[]) => written('change', { pages })
    const result = compareNights(a, b, [
      { invoice: export_(page('1', 'Same', LONG), page('2', 'Little', 'One two three.'), page('3', 'Much', REQUIREMENTS)), shop: written('existing') },
      { invoice: export_(page('1', 'Same', LONG), page('2', 'Little', 'One two four.'), page('3', 'Much', '# Limits <script>alert(1)</script>')) },
    ])
    expect(result.pages!.map((p) => [p.after!.name, p.criteria, p.changed])).toEqual([['Much', [2, 0], expect.any(Number)], ['Little', [0, 0], 2]] as never)
    // the shop was written by one of them only: its pages did not go away
    expect([result.same, result.pages!.some((p) => p.product === 'shop')]).toEqual([1, false])
    const html = comparisonPage(result)
    expect(html).toContain('# Limits &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert')
  })

  test('without the pages the numbers are compared', () => {
    const [a, b] = two({}, { amounts: { mistakesFound: [[10, 20], [10, 20]] } })
    const result = compareNights(a, b, null)
    expect(result.changes.filter((c) => c.way === 'worse').map((c) => c.id)).toEqual(['mistakesFound'])
    expect(comparisonPage(result)).toContain('only the numbers are compared')
  })
})

describe('the page', () => {
  const verdict = judgeRelease({ last: null, before: null, isMeasured: false, now: NOW })

  test('is one file that asks nobody for anything, and no word of a model can end a script', async () => {
    const [a, b] = two({}, { since: { run: 'x', commit: 'y', count: 1, commits: [{ sha: 'abc', title: 'Say </script><script>alert(1)</script>', agent: true }] } })
    const html = await nightsPage({ nights: [a, b], broken: [{ file: '</script><b>', why: 'x' }] }, verdict)
    expect(html.match(/<script/g)).toHaveLength(4)
    expect(html).not.toContain('</script><script>alert')
    expect(html).not.toMatch(/(?:src|@import|url\()\s*=?\s*["']?https?:/)
    expect(html).toContain("default-src 'none'")
  })

  test('takes its colours from the application, and says when one of them is gone', () => {
    expect(tokensFor('a { color: var(--accent-text) }')).toMatch(/--accent-text: #[0-9a-f]{6};.*prefers-color-scheme: dark.*--accent-text: #[0-9a-f]{6};/s)
    expect(() => tokensFor('a { color: var(--not-there) }')).toThrow('--not-there')
  })
})

describe('the commands', () => {
  const quiet = async (argv: string[]) => {
    const said: string[] = []
    const [log, error] = [console.log, console.error]
    console.log = console.error = (line: string) => void said.push(line)
    try {
      return { code: await main(argv), said: said.join('\n') }
    } finally {
      Object.assign(console, { log, error })
    }
  }
  const SECRET = 'Zanzibar'
  function putRun(name: string, states: Parameters<typeof runWith>[0], markdown = REQUIREMENTS): string {
    const folder = join(dir, name)
    mkdirSync(folder)
    writeFileSync(join(folder, 'run.json'), JSON.stringify({ ...runWith(states), id: name }))
    for (const part of RUN_PARTS) {
      if (states[part]?.state === 'waiting' || !states[part]) continue
      mkdirSync(join(folder, part))
      writeFileSync(join(folder, part, 'export.json'), JSON.stringify(written(part, { pages: [{ id: 'p', name: SECRET, kind: 'feature', markdown: `${markdown}\n${SECRET} is written here.` }] })))
    }
    return folder
  }

  test('night: keeps it, writes the page, and puts numbers and no word of a page into the summary', async () => {
    const folder = putRun('20270130-021400-aaaa', DONE)
    const nights = join(dir, 'nights')
    const summary = join(dir, 'summary.md')
    expect((await quiet(['night', folder, '--no-judge', `--nights=${nights}`, `--summary=${summary}`, '--by=night'])).code).toBe(0)
    expect(readdirSync(nights).toSorted()).toEqual(['20270130-021400-aaaa.json.gz', 'index.html'])
    const text = readFileSync(summary, 'utf8')
    expect(text).toContain('| Criteria for each requirement | 2.0 | 8 or more | not met |')
    expect(text).not.toContain(SECRET)
    expect(readNights(nights).nights[0]!.by).toBe('night')
  })

  test('night: a part that failed makes it end with 1, and is named', async () => {
    const folder = putRun('20270130-021400-bbbb', { ...DONE, existing: { state: 'failed', next: 'plan', errors: [{ at: 'plan', code: 'timeout', what: `${SECRET} took too long` }] } })
    const summary = join(dir, 'summary.md')
    const before = process.env.GITHUB_ACTIONS
    try {
      for (const [where, start] of [['', 'specs:depth: '], ['true', '::error title=Specs in depth::']] as const) {
        process.env.GITHUB_ACTIONS = where
        const { code, said } = await quiet(['night', folder, '--no-judge', `--nights=${join(dir, 'nights')}`, `--summary=${summary}`])
        expect([code, said]).toEqual([1, expect.stringContaining(`${start}"An existing shop from its code" failed at the step "plan" (timeout)`) as never])
        expect(said).not.toContain(SECRET)
      }
    } finally {
      if (before === undefined) delete process.env.GITHUB_ACTIONS
      else process.env.GITHUB_ACTIONS = before
    }
    expect(readFileSync(summary, 'utf8')).not.toContain(SECRET)
  })

  test('compare: two folders, with the pages side by side in a file', async () => {
    const [a, b] = [putRun('20270129-021400-aaaa', DONE), putRun('20270130-021400-aaaa', DONE, REQUIREMENTS.replace('two people', 'three people'))]
    const out = join(dir, 'c.html')
    const { code, said } = await quiet(['compare', a, b, `--out=${out}`, `--nights=${dir}`])
    expect([code, said]).toEqual([0, expect.stringMatching(/Pages that changed most \(\d changed, \d the same\)/) as never])
    expect(readFileSync(out, 'utf8')).toContain('three people')
    expect((await quiet(['compare', a])).code).toBe(2)
    expect((await quiet(['compare', a, join(dir, 'nothing')])).code).toBe(2)
  })

  test('gate: 1 when it waits, 0 with a sentence, and it writes the same into the summary', async () => {
    const nights = join(dir, 'nights')
    const today = new Date().toISOString()
    keepNight(madeUpNight({ at: today, amounts: { criteriaPerRequirement: [[300, 100], [300, 100]] } }), nights)
    const since = new Date(Date.now() - 86_400_000).toISOString()
    // a second before the release: the gate reads the runs of results.json too, and none of them may lie between
    keepNight(madeUpNight({ at: new Date(Date.parse(since) - 1_000).toISOString() }), nights)
    const summary = join(dir, 'summary.md')
    const run = (...more: string[]) => quiet(['gate', `--nights=${nights}`, `--since=${since}`, `--summary=${summary}`, ...more])
    expect((await run()).code).toBe(1)
    expect((await run('--because=We cut the brief to one page for this test.')).code).toBe(0)
    expect(readFileSync(summary, 'utf8')).toContain('Criteria for each requirement: 3.0, below the target that it met at the last release')
    expect((await quiet(['gate', `--nights=${nights}`, '--since=no-such-tag'])).code).toBe(2)
  })

  test('report: makes the page of what is there, also of nothing', async () => {
    const out = join(dir, 'index.html')
    expect((await quiet(['report', `--nights=${join(dir, 'none')}`, `--out=${out}`])).code).toBe(0)
    expect(existsSync(out)).toBe(true)
  })

  test('the summary of a night names what is worse', () => {
    const [a, b] = two({}, { amounts: { criteriaPerRequirement: [[300, 100], [300, 100]] } })
    expect(sayNight(b, a)).toContain('- Criteria for each requirement: 3.0, it was 9.4 (2027-01-29)')
    expect(sayNight(b, null)).toContain('There is no run before to compare with.')
  })
})

describe('the nights that GitHub keeps', () => {
  const REPO = 'acme/app'
  const artifact = (id: number, more: object = {}) => ({ id, expired: false, created_at: `2027-01-${10 + id}T03:00:00Z`, workflow_run: { head_branch: 'main', repository_id: 1, head_repository_id: 1 }, ...more })

  /** A GitHub that keeps these artifacts, and one zip for whoever asks for the right one. */
  const github = (artifacts: object[], zip: Uint8Array<ArrayBuffer> = new Uint8Array(), status = 200) => {
    const asked: string[] = []
    const ask = (url: string) => {
      asked.push(url.replace(`https://api.github.com/repos/${REPO}/actions/artifacts`, ''))
      return Promise.resolve(url.endsWith('/zip') ? new Response(zip, { status }) : Response.json({ artifacts }, { status }))
    }
    return { asked, ask }
  }

  test('the newest one of main, and none that a pull request of somebody else left', async () => {
    const kept = new Uint8Array(readFileSync(keepNight(madeUpNight({ at: AT }), join(dir, 'made'))))
    const name = `${madeUpNight({ at: AT }).id}.json.gz`
    const { ask, asked } = github(
      [
        artifact(1),
        artifact(3),
        artifact(2),
        artifact(4, { expired: true }),
        artifact(5, { workflow_run: { head_branch: 'main', repository_id: 1, head_repository_id: 2 } }),
        artifact(6, { workflow_run: { head_branch: 'try', repository_id: 1, head_repository_id: 1 } }),
        artifact(7, { workflow_run: null }),
      ],
      zipSync({ [name]: kept, 'index.html': new TextEncoder().encode('the page'), '../outside.json.gz': kept }) as Uint8Array<ArrayBuffer>,
    )
    const out = join(dir, 'fetched')
    expect(await fetchNights({ repo: REPO, token: 't', dir: out, ask })).toBe('2027-01-13T03:00:00Z')
    expect(asked).toEqual([`?name=${ARTIFACT}&per_page=100`, '/3/zip'])
    expect(readdirSync(out)).toEqual([name])
    expect(existsSync(join(dir, 'outside.json.gz'))).toBe(false)
    expect(readNights(out).nights).toHaveLength(1)
  })

  test('none yet is no mistake, and a refusal or a broken archive is one', async () => {
    const out = join(dir, 'fetched')
    expect(await fetchNights({ repo: REPO, token: 't', dir: out, ask: github([]).ask })).toBeNull()
    await expect(fetchNights({ repo: REPO, token: 't', dir: out, ask: github([], undefined, 403).ask })).rejects.toThrow('GitHub did not give the list of kept nights: 403')
    await expect(fetchNights({ repo: REPO, token: 't', dir: out, ask: github([artifact(1)], new Uint8Array([1, 2, 3])).ask })).rejects.toThrow('the kept nights cannot be opened')
  })
})
