/**
 * WRK-3: the tests at the lines of an item: the words of each chip, what a passed test offers, which lines the agent is asked for
 * and which are named before Done, and what stands there for whom. What needs a browser (linking, ticking, a run that goes on):
 * `apps/web/e2e/specs/specs-item-lines.e2e.ts`; what a line's state is: `line-tests.integration.ts` of the platform.
 */
import { describe, expect, test } from 'bun:test'
import type { LineTest, LineTests, LineTestState, WorkItemDetail } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ItemLines, type ItemLinesProps } from '../ItemLines'
import { draftRequest, lineChip, linesToDraft, openLinesOf, passedWords, tickOf, triedWords } from '../line-tests'
import { historyWords } from '../model'
import type { LineTestsState } from '../use-line-tests'
import { ME, workItem } from './fixtures'

const NOW = Date.parse('2026-12-01T12:00:00.000Z')
const none = { active: 0, drafts: 0, failed: 0, blocked: 0, toCheck: 0, notRun: 0, passed: 0 }
const aTest = (n: number, more: Partial<LineTest> = {}): LineTest => ({
  id: `t${n}`, key: `TC-${n}`, title: `Case ${n}`, status: 'active', changed: false,
  last: { result: 'pass', finishedAt: '2026-12-01T10:00:00.000Z', executionId: 'e1', runId: 'r1', runName: 'Before the release', environment: 'Staging, 2.4.1', evidence: 0 },
  ...more,
})
const aLine = (state: LineTestState, more: Partial<LineTests> = {}): LineTests => ({ criterion: null, text: 'Every item is there', state, ticked: false, counts: none, tests: [], ...more })
const aTry = (result: 'holds' | 'does_not_hold', at = '2026-12-01T10:00:00.000Z'): LineTests['tried'] => ({ result, sentence: 'Both devices show one basket.', at, runId: 'run-1' })
const words = (state: LineTestState, counts: Partial<LineTests['counts']>) => lineChip(aLine(state, { counts: { ...none, ...counts } }), en, 'en')

describe('the chip of a line', () => {
  test('says how many tests there are and the worst that is known, never a zero', () => {
    expect(words('none', {})).toEqual({ tone: 'missing', words: 'No test' })
    expect(words('draft', { drafts: 1 })).toEqual({ tone: 'plain', words: '1 draft' })
    expect(words('draft', { drafts: 3 })).toEqual({ tone: 'plain', words: '3 drafts' })
    expect(words('passed', { active: 1, passed: 1 })).toEqual({ tone: 'good', words: '1 test' })
    expect(words('passed', { active: 2, passed: 2, drafts: 1 })).toEqual({ tone: 'good', words: '2 tests' })
    expect(words('failed', { active: 2, passed: 1, failed: 1 })).toEqual({ tone: 'bad', words: '2 tests, 1 failed' })
    expect(words('blocked', { active: 1, blocked: 1 })).toEqual({ tone: 'bad', words: '1 test, 1 blocked' })
    expect(words('to_check', { active: 3, toCheck: 2 })).toEqual({ tone: 'missing', words: '3 tests, 2 to check' })
    expect(words('not_run', { active: 1, notRun: 1 })).toEqual({ tone: 'plain', words: '1 test, 1 not run yet' })
    // Somebody with a part of the project sees no result
    expect(words('hidden', { active: 1 })).toEqual({ tone: 'plain', words: '1 test' })
  })

  test('a line whose tests all passed says when the last one did', () => {
    const passed = (at: string | null, active = 1) => passedWords(aLine('passed', { counts: { ...none, active, passed: active }, tests: Array.from({ length: active }, (_, n) => aTest(n, { last: { ...aTest(1).last!, finishedAt: at } })) }), en, NOW, 'en')
    expect(passed('2026-12-01T10:00:00.000Z')).toBe('Test passed today')
    expect(passed('2026-12-01T10:00:00.000Z', 2)).toBe('Tests passed today')
    expect(passed('2026-11-28T10:00:00.000Z')).toStartWith('Test passed ')
    expect(passed('2026-11-28T10:00:00.000Z')).not.toContain('today')
    expect(passed(null)).toBe('Test passed')
    for (const state of ['none', 'draft', 'failed', 'blocked', 'to_check', 'not_run', 'hidden'] as const) expect(passedWords(aLine(state), en, NOW, 'en')).toBeNull()
  })
})

describe('a line that Cowork tried in the running application', () => {
  const said = (state: LineTestState, result: 'holds' | 'does_not_hold', isTicked = false) => triedWords(aLine(state, { tried: aTry(result) }), isTicked, en, NOW, 'en')

  test('says that it held and offers the tick, until a person ticked it or a test says so too', () => {
    expect(said('none', 'holds')).toEqual({ holds: true, words: 'Held when Cowork tried it in the app, 2 hours ago', offersTick: true })
    expect(said('draft', 'holds')?.offersTick).toBe(true)
    expect(said('none', 'holds', true)).toBeNull()
    expect(said('passed', 'holds')).toBeNull()
  })

  test('offers no tick beside a test that failed, and says that it did not hold whatever else is known', () => {
    for (const state of ['failed', 'blocked'] as const) expect(said(state, 'holds')).toMatchObject({ holds: true, offersTick: false })
    for (const [state, isTicked] of [['none', false], ['none', true], ['passed', false], ['passed', true], ['failed', false]] as const) {
      expect(said(state, 'does_not_hold', isTicked), `${state} ${isTicked}`).toEqual({ holds: false, words: 'Did not hold when Cowork tried it in the app, 2 hours ago', offersTick: false })
    }
  })

  test('says nothing when nobody tried it, or the server is older', () => {
    expect(triedWords(aLine('none', { tried: null }), false, en, NOW, 'en')).toBeNull()
    expect(triedWords(aLine('none'), false, en, NOW, 'en')).toBeNull()
  })

  test('of a criterion that other items do the rest of, it says that this part held; the whole still has no test', () => {
    const part = (result: 'holds' | 'does_not_hold') => aLine('none', { criterion: '1.1', text: 'whole', tried: { ...aTry(result)!, part: true } })
    expect(triedWords(part('holds'), false, en, NOW, 'en')).toEqual({ holds: true, words: "This item's part held when Cowork tried it in the app, 2 hours ago", offersTick: true })
    expect(triedWords(part('does_not_hold'), false, en, NOW, 'en')?.words).toBe("This item's part did not hold when Cowork tried it in the app, 2 hours ago")
    expect(lineChip(part('holds'), en, 'en').words).toBe('Tried in the app')
    // nobody is held up by the part of another item, and a test of the whole can still be drafted
    expect([openLinesOf([part('holds')]), linesToDraft([part('holds')]).length]).toEqual([[], 1])
  })

  test('is no warning when it held, and "No test" does not stand beside it as if nothing had been tried', () => {
    expect(lineChip(aLine('none', { tried: aTry('holds') }), en, 'en')).toEqual({ tone: 'plain', words: 'Tried in the app' })
    expect(lineChip(aLine('none', { tried: aTry('does_not_hold') }), en, 'en')).toEqual({ tone: 'missing', words: 'Tried in the app' })
    expect(lineChip(aLine('none', { tried: null }), en, 'en').words).toBe('No test')
    expect(lineChip(aLine('draft', { counts: { ...none, drafts: 1 }, tried: aTry('holds') }), en, 'en').words).toBe('1 draft')
    expect(lineChip(aLine('failed', { counts: { ...none, active: 1, failed: 1 }, tried: aTry('holds') }), en, 'en').tone).toBe('bad')
  })

  test('is none of the rest when it held, and is named before Done only when it did not', () => {
    const lines = [aLine('none', { text: 'held', tried: aTry('holds') }), aLine('none', { text: 'wrong', tried: aTry('does_not_hold') }), aLine('none', { text: 'open' }), aLine('draft', { text: 'draft, held', tried: aTry('holds') }), aLine('passed', { text: 'passed, wrong', ticked: true, tried: aTry('does_not_hold') }), aLine('failed', { text: 'failed, held', tried: aTry('holds') })]
    expect(linesToDraft(lines).map((line) => line.text)).toEqual(['wrong', 'open'])
    expect(openLinesOf(lines)).toEqual([{ text: 'wrong', why: 'wrong' }, { text: 'open', why: 'none' }, { text: 'passed, wrong', why: 'wrong' }, { text: 'failed, held', why: 'failed' }])
  })
})

describe('the agent is asked for a draft of each line without a test', () => {
  test('not for one with a draft, nor for a criterion that is gone; a criterion is named by its number', () => {
    const lines = linesToDraft([aLine('none'), aLine('draft'), aLine('passed'), aLine('none', { criterion: '1.9', text: null }), aLine('none', { criterion: '1.2', text: 'WHEN a user\n signs in' })])
    expect(lines.map((line) => line.criterion)).toEqual([null, '1.2'])
    expect(draftRequest({ key: 'NEX-3', title: 'Merge the baskets' }, lines, en)).toBe('Draft one test case for each of these lines of NEX-3, "Merge the baskets", which have no test yet:\n- Every item is there\n- 1.2: WHEN a user signs in')
    expect(draftRequest({ key: 'NEX-3', title: 'Merge the baskets' }, lines.slice(0, 1), en)).toStartWith('Draft one test case for this line of NEX-3')
  })

  test('at most what one proposal takes, and a long line is cut between letters', () => {
    const many = Array.from({ length: 40 }, (_, n) => aLine('none', { text: `${n} ${'😀'.repeat(300)}` }))
    const asked = draftRequest({ key: 'NEX-3', title: 'T' }, many, en).split('\n')
    expect(asked).toHaveLength(21)
    expect([...asked[1]!].length).toBeLessThanOrEqual(162)
    expect(asked[1]).toEndWith('😀…')
  })
})

describe('what is named before Done', () => {
  test('a line without a test that nobody ticked, and a failed test whoever ticked it', () => {
    expect(openLinesOf([
      aLine('none', { text: 'a' }), aLine('none', { text: 'b', ticked: true }), aLine('draft', { text: 'c' }), aLine('failed', { text: 'd', ticked: true }),
      aLine('blocked', { text: 'e' }), aLine('to_check', { text: 'f' }), aLine('not_run', { text: 'g' }), aLine('passed', { text: 'h' }), aLine('hidden', { text: 'i' }),
      aLine('none', { criterion: '1.9', text: null }), aLine('failed', { criterion: '1.8', text: null }),
    ])).toEqual([{ text: 'a', why: 'none' }, { text: 'c', why: 'none' }, { text: 'd', why: 'failed' }, { text: '1.8', why: 'failed' }])
  })
})

describe('the lines of an item', () => {
  const tick = { criterion: null, text: 'Every item is there', by: { id: ME, name: 'Dana Owner' }, at: '2026-12-01T09:00:00.000Z' }
  const item = (more: Partial<WorkItemDetail> = {}) => workItem({ description: { purpose: '', acceptance: ['Every item is there', 'The higher number wins'], outOfScope: '' }, criteria: [{ id: '1.2', text: 'WHEN a user signs in' }, { id: '1.9', text: null }] as never, ticks: [], ...more })
  const state = (all: LineTests[], more: Partial<LineTestsState> = {}): LineTestsState => ({ status: 'ready', all, of: (line) => all.find((one) => one.criterion === line.criterion && (one.criterion !== null || one.text === line.text)) ?? null, runs: true, mayWrite: true, retry: () => {}, change: async () => null, ...more })
  const lines = (more: Partial<ItemLinesProps> = {}) => render(<ItemLines item={item()} orgSlug="acme-dev" projectKey="NEX" withOwn tests={{ state: null, onDraft: null, find: async () => ({ items: [], isMore: false }) }} onTick={async () => {}} now={NOW} locale="en" {...more} />)
  const with3 = state([aLine('passed', { counts: { ...none, active: 1, passed: 1 }, tests: [aTest(1)] }), aLine('failed', { text: 'The higher number wins', counts: { ...none, active: 2, failed: 1, passed: 1 } }), aLine('none', { criterion: '1.2', text: 'WHEN a user signs in' })])

  test('stand alone while tests are off: no chip, no gap, and a person can tick them all the same', () => {
    const html = lines()
    expect(html).not.toContain('item-chip')
    expect(html).not.toContain('aria-busy')
    expect(html.match(/role="checkbox"/g)).toHaveLength(3)
    // A criterion that is gone from its document cannot be ticked
    expect(textOf(html)).toContain(en('specs.workItems.page.criterionGone'))
  })

  test('say what a run found, with the way to it: the tick is offered where it held', () => {
    const all = state([aLine('none', { tried: aTry('holds') }), aLine('none', { text: 'The higher number wins', tried: aTry('does_not_hold') }), aLine('none', { criterion: '1.2', text: 'WHEN a user signs in' })])
    const html = lines({ tests: { state: all, onDraft: null, find: async () => ({ items: [], isMore: false }) } })
    expect([...html.matchAll(/data-item-tried="([a-z_]+)"/g)].map((m) => m[1])).toEqual(['holds', 'does_not_hold'])
    expect(html.match(/href="\/o\/acme-dev\/specs\/NEX\/items\/NEX-\d+\/runs\/run-1"/g)).toHaveLength(2)
    expect(html.split(en('specs.workItems.lines.tickNow'))).toHaveLength(2)
    expect(html).not.toContain('data-item-passed')
    // Somebody who may not tick reads it too
    expect(textOf(lines({ onTick: null, tests: { state: all, onDraft: null, find: async () => ({ items: [], isMore: false }) } }))).toContain('Held when Cowork tried it in the app, 2 hours ago')
    expect(lines({ onTick: null, tests: { state: all, onDraft: null, find: async () => ({ items: [], isMore: false }) } })).not.toContain(en('specs.workItems.lines.tickNow'))
  })

  test('of an item that is done: what held has its check mark and asks for nothing; what did not, and what nobody checked, keeps its circle', () => {
    const all = state([aLine('none', { tried: aTry('holds') }), aLine('none', { text: 'The higher number wins', tried: aTry('does_not_hold') }), aLine('passed', { criterion: '1.2', text: 'WHEN a user signs in', counts: { ...none, active: 1, passed: 1 } })])
    const of = (status: WorkItemDetail['status']) => lines({ item: item({ status }), tests: { state: all, onDraft: null, find: async () => ({ items: [], isMore: false }) } })
    const count = (html: string) => [html.match(/data-item-held/g)?.length ?? 0, html.match(/role="checkbox"/g)?.length ?? 0, html.split(en('specs.workItems.lines.tickNow')).length - 1]
    expect(count(of('in_review'))).toEqual([0, 3, 2])
    // the third is a criterion that is gone from its document
    expect(count(of('done'))).toEqual([2, 1, 0])
    expect(textOf(of('done'))).toContain('Held when Cowork tried it in the app, 2 hours ago')
  })

  test('have their chips, and a passed one offers the tick', () => {
    const html = lines({ tests: { state: with3, onDraft: null, find: async () => ({ items: [], isMore: false }) } })
    expect([...html.matchAll(/data-line-tests="([a-z_]+)"/g)].map((m) => m[1])).toEqual(['passed', 'failed', 'none'])
    expect(html.match(/data-item-passed/g)).toHaveLength(1)
    expect(textOf(html)).toContain('Test passed today')
    expect(textOf(html)).toContain(en('specs.workItems.lines.tickNow'))
    // Ticked: nothing is offered any more, and it says who did it
    const ticked = lines({ item: item({ ticks: [tick] }), tests: { state: with3, onDraft: null, find: async () => ({ items: [], isMore: false }) } })
    expect(ticked).not.toContain('data-item-passed')
    expect(ticked).toContain('aria-checked="true"')
    expect(textOf(ticked)).toContain('Ticked by Dana Owner')
  })

  test('a Viewer sees the chips and the ticks and has nothing to press but the chips', () => {
    const html = lines({ item: item({ ticks: [{ ...tick, by: null }] }), onTick: null, tests: { state: { ...with3, mayWrite: false }, onDraft: null, find: async () => ({ items: [], isMore: false }) } })
    expect(html).not.toContain('role="checkbox"')
    expect(html).not.toContain(en('specs.workItems.lines.tickNow'))
    expect(html.match(/<button/g)).toHaveLength(3)
    expect(textOf(html)).toContain(en('specs.workItems.lines.ticked'))
    expect(html).toContain(en('specs.workItems.formerMember'))
  })

  test('while they are read a place is kept for each chip; when they cannot be read one sentence says so', () => {
    const reading = lines({ tests: { state: state([], { status: 'loading' }), onDraft: null, find: async () => ({ items: [], isMore: false }) } })
    expect(reading.match(/<button[^>]*data-waiting=""[^>]*aria-busy="true"[^>]*aria-expanded="false"/g)).toHaveLength(4)
    const failed = lines({ tests: { state: state([], { status: 'error' }), onDraft: null, find: async () => ({ items: [], isMore: false }) } })
    expect(failed).not.toContain('item-chip')
    expect(failed.match(/data-item-tests-failed/g)).toHaveLength(1)
  })

  test('a tick is of the words that were ticked, and of that criterion', () => {
    expect(tickOf({ ticks: [tick] }, { criterion: null, text: 'Every item is there' })).toEqual(tick)
    expect(tickOf({ ticks: [tick] }, { criterion: null, text: 'Every item is there, in order' })).toBeNull()
    expect(tickOf({ ticks: [tick] }, { criterion: '1.2', text: 'Every item is there' })).toBeNull()
  })

  test('the history says who ticked which line', () => {
    const said = (old: unknown, now: unknown) => {
      const { key, values } = historyWords({ field: 'ticked', old, new: now } as never, en, () => null)
      return en(key, values)
    }
    expect(said(null, '#2')).toBe('ticked line 2 of Done when')
    expect(said('#2', null)).toBe('took the tick off line 2 of Done when')
    expect(said(null, '1.2')).toBe('ticked criterion 1.2')
    expect(said('1.2', null)).toBe('took the tick off criterion 1.2')
  })
})
