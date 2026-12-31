/** Tests out of many runs (EVA-6): the address that says which runs are meant, and the words about a set in both languages. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { CaseSetProblem } from '@nexgile/agent-runtime/case-tests'
import { textsOf } from '../../i18n/all.ts'
import { filterOf } from '../../runs/filter.ts'
import { askedOf, makePath, MOST_RUNS, PLANS, setPath, setsPath } from '../sets/address.ts'
import { whichOf } from '../sets/ChooseTests.tsx'
import { kindOf, nowText } from '../sets/replaced.ts'
import { type CaseSet, LEFT_OUT, leftOutOf, partsOf, problemText, refusedKey, SET_STATES, stateText, whyNotText } from '../sets/words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const askedIn = (path: string) => askedOf(new URL(path, 'http://x').searchParams)
const { paths } = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/runtime-openapi.json'), 'utf8'))
const ROUND = '0f3c2f50-61b1-4a5e-9d3a-1d8a0c1f7a11'

describe('the address of the page that makes tests', () => {
  const filter = filterOf(new URLSearchParams('last=24h&state=failed'))
  test('says which runs: those of a filter, ticked ones, each once, or those of a round of judging, and never two of them', () => {
    expect(makePath('finance', { filter })).toStartWith('areas/finance/quality/make-tests?')
    expect(askedIn(makePath('finance', { filter }))).toEqual({ runs: null, filter, round: null })
    expect(askedIn(makePath('finance', {}))).toEqual({ runs: null, filter: {}, round: null })
    const runs = ['one', 'two']
    expect(makePath('finance', { filter, runs })).not.toContain('failed')
    expect(askedIn(makePath('finance', { runs })).runs).toEqual(runs)
    expect(askedIn('/x?runs=a,b,a, ,').runs).toEqual(['a', 'b'])
    expect(askedIn('/x?runs=,').runs).toBeNull()
    for (const reason of [null, '', 'It says "no", & <more>, + 100 %']) expect(askedIn(makePath('finance', { filter, runs, round: { id: ROUND, reason } }))).toEqual({ runs: null, filter: filterOf(new URLSearchParams()), round: { id: ROUND, reason } })
  })
  test('what somebody typed wrong is as if it were not there', () => {
    for (const round of ['x', '', '0f3c2f50', `${ROUND}0`]) expect(askedIn(`/x?round=${round}`).round).toBeNull()
    expect(askedIn('/x?runs=' + Array.from({ length: 600 }, (_, n) => n).join()).runs).toHaveLength(MOST_RUNS)
  })
  test('is what the Runtime takes, with as many runs and every way to draw them', () => {
    const { runs, plan, most, round } = paths['/api/v1/areas/{area}/case-sets'].post.requestBody.content['application/json'].schema.properties
    expect([runs.maxItems, most.maximum]).toEqual([MOST_RUNS, MOST_RUNS])
    expect(plan.enum.toSorted()).toEqual([...PLANS].toSorted())
    expect(Object.keys(round.properties)).toEqual(['id', 'low', 'reason'])
    expect(whichOf({ runs: null, filter, round: null })).toEqual({ filter: { last: '24h', state: 'failed' } })
    expect(whichOf({ runs: ['one'], filter, round: null })).toEqual({ runs: ['one'] })
    expect(whichOf({ runs: null, filter, round: { id: ROUND, reason: null } })).toEqual({ round: { id: ROUND, low: true } })
    expect(whichOf({ runs: null, filter, round: { id: ROUND, reason: 'cold' } })).toEqual({ round: { id: ROUND, low: true, reason: 'cold' } })
  })
  test('of a set has more in it only when there is more', () => {
    expect([setsPath('a b'), setPath('finance', 'one'), setPath('finance', 'one', { test: 'two', state: 'made' })]).toEqual(['areas/a%20b/quality/test-sets', 'areas/finance/quality/test-sets/one', 'areas/finance/quality/test-sets/one?test=two&state=made'])
  })
})

describe('the words', () => {
  test('why nothing came of it are others for each reason of the Runtime', () => {
    const OF_A_SET = Object.keys({ off: 0, changed: 0, own: 0, nothing_there: 0, nothing_left: 0, look_first: 0, not_looked_at: 0 } satisfies Record<Exclude<CaseSetProblem['problem'], 'gone' | 'not_usable'>, 0>)
    // and those that the routes answer themselves
    const REASONS = [...OF_A_SET, 'nothing', 'taken', 'not_there', 'no_round']
    for (const { t } of [en, de]) expect(new Set(REASONS.map((reason) => t(refusedKey({ reason })!))).size).toBe(REASONS.length)
    for (const reason of [null, 'constructor', 'something_new']) expect(refusedKey({ reason })).toBeNull()
  })
  test('why a run stays out, the most frequent reason first', () => {
    expect(leftOutOf({ canceled: 1, at_work: 3, test: 1 })).toEqual([{ why: 'at_work', count: 3 }, { why: 'test', count: 1 }, { why: 'canceled', count: 1 }])
    expect(leftOutOf({})).toEqual([])
    for (const { t } of [en, de]) for (const count of [1, 2]) expect(new Set(LEFT_OUT.map((why) => t(`caseSets.leftOut.${why}`, { count }))).size).toBe(LEFT_OUT.length)
  })
  test('why a drawn run is no test, also when a rule or a newer Runtime says it', () => {
    const REASONS = ['by_person', 'deleted', 'held', 'has_test', 'broken', 'no_room', 'too_large', 'not_looked_at', 'still_there', 'no_test', 'no_workflow', 'refused']
    for (const texts of [en, de]) expect(new Set(REASONS.map((why) => whyNotText(texts, why))).size).toBe(REASONS.length)
    // too many things in it, or too many bytes: for a person it is the same
    expect(whyNotText(en, 'too_much')).toBe(whyNotText(en, 'too_large'))
    expect(whyNotText(en, 'toString')).toBe('toString')
  })
  test('how far a set is', () => {
    const set = (over: object) => ({ state: 'making', read: 20, runs: 60, there: 0, counts: { waits: 40, made: 1200, double: 0, cannot: 0, left_out: 0 }, ...over }) as unknown as CaseSet
    expect([set({}), set({ state: 'agreed', there: 100 }), set({ state: 'agreed' }), set({ state: 'draft' })].map((one) => stateText(en, one))).toEqual(['20 of 60 runs read', '100 of 1,200 in Studio', 'On its way to Studio', 'Draft'])
    expect(stateText(de, set({ state: 'agreed', there: 100 }))).toContain('1.200')
    for (const texts of [en, de]) expect(new Set(SET_STATES.map((state) => stateText(texts, set({ state })))).size).toBe(SET_STATES.length)
  })
  test('what holds it up, while it is made and on its way', () => {
    const of = (state: string, problem: string | null) => problemText(en, { state, problem } as CaseSet)
    expect(of('making', null)).toBeNull()
    expect(of('making', 'away')).not.toBe(of('agreed', 'away'))
    for (const state of ['making', 'agreed']) expect(new Set(['away', 'broken', 'nothing_left', 'studio_too_old', 'full'].map((problem) => of(state, problem))).size).toBe(5)
  })
  test('what the tests cover leaves out what the package does not have', () => {
    const none = { all: 0, touched: 0, left: [] }
    expect(partsOf({ rules: none, tools: { all: 3, touched: 2, left: [{ id: 'mail', title: 'Send a mail' }] }, results: none } as never)).toEqual([{ what: 'tools', all: 3, touched: 2, left: ['Send a mail'] }])
  })
  test('what stands now in the place of what was replaced', () => {
    const one = (kind: string, made: string[]) => ({ kind, values: 1, places: 2, made }) as CaseSet['replaced'][number]
    expect(nowText(en, one('date', []), -41)).toBe('moved by 41 days, distances stay')
    expect(nowText(en, one('date', []), 1)).toBe('moved by 1 day, distances stay')
    expect(nowText(en, one('name', ['Dario Probe', 'Falk Beispielberg']), 41)).toBe('such as Dario Probe, Falk Beispielberg')
    expect(nowText(en, one('name', []), null)).toBe('')
    expect(new Set(['date', 'id', 'by_hand', 'own', 'name', 'email'].map((kind) => kindOf(de, kind))).size).toBe(6)
  })
})
