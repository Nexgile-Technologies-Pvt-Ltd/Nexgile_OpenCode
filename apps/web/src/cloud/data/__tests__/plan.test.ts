/** How an answer over several sources was worked out (ACR-3), as steps: their order, how each ended, and what is said of it. */
import { describe, expect, test } from 'bun:test'
import type { DataAcross, DataAcrossPart } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import i18next from 'i18next'
import { aboutPart, beforeWords, costsOf, costWords, endOfPart, endOfTogether, inOneLine, puttingBy, stepsOf, timeOf, tookOf } from '../plan'

const words = i18next.createInstance()
await words.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
const t = words.t
const part = (id: string, more: Partial<DataAcrossPart> = {}): DataAcrossPart => ({
  id, connection: { id: `c-${id}`, name: `Source ${id}` }, title: 'Invoice', waitsFor: null, by: null, isAddedUp: false, isFirstLines: false, state: 'ok', reason: null, message: null,
  rows: 1_084, keys: null, questions: 1, bytes: 38_000_000, usd: null, calls: null, ms: 900, places: null, dayBytes: null, before: null, ...more,
})
const order = (...parts: DataAcrossPart[]) => stepsOf(parts).map(({ id }) => id)

describe('the steps', () => {
  test('have each part after the one whose rows it waits for, and else the order of the plan', () => {
    expect(order(part('p0', { waitsFor: 'p1' }), part('p1'))).toEqual(['p1', 'p0'])
    expect(order(part('p0', { waitsFor: 'p2' }), part('p1', { waitsFor: 'p0' }), part('p2'), part('p3'))).toEqual(['p2', 'p0', 'p1', 'p3'])
    expect(order(part('p0'), part('p1'))).toEqual(['p0', 'p1'])
    expect(order()).toEqual([])
  })
  test('are all there, whatever came', () => {
    expect(order(part('p0', { waitsFor: 'p1' }), part('p1', { waitsFor: 'p0' })).toSorted()).toEqual(['p0', 'p1'])
    expect(order(part('p0', { waitsFor: 'p7' }))).toEqual(['p0'])
    expect(order(part('p0', { waitsFor: 'p0' }))).toEqual(['p0'])
  })
  test('say whether a part will still be asked', () => {
    const waits = part('p0', { state: 'waiting' })
    expect([endOfPart(waits, true).key, endOfPart(waits, false).key]).toEqual(['web.data.plan.waits', 'web.data.plan.notAsked'])
    expect(endOfPart(part('p0'), true)).toEqual({ key: 'web.data.end.ok', tone: 'good' })
    expect(endOfPart(part('p0', { state: 'over_limit', reason: 'bytes' }), false).key).toBe('web.data.reason.bytes')
  })
})

describe('putting together', () => {
  const of = (state: DataAcross['state'], parts: DataAcrossPart[], together: DataAcross['together'] = null) => endOfTogether({ state, parts, together })?.key ?? null
  const [crm, erp] = [part('p0'), part('p1', { state: 'running' })]
  test('is a step where more than one source was asked', () => {
    expect(of('ok', [crm, part('p1')], { ms: 4, bytes: 1, memoryBytes: 2 })).toBe('web.data.end.ok')
    // each of them has added up its own sum: nothing went through the closed process, and the answer is there
    expect(of('ok', [crm, part('p1')])).toBe('web.data.end.ok')
    expect(of('ok', [crm])).toBeNull()
    expect(of('refused', [])).toBeNull()
  })
  test('waits for the sources, runs when they are done, and was not done when one of them said no', () => {
    expect(of('running', [crm, erp])).toBe('web.data.plan.waits')
    expect(of('running', [crm, part('p1')])).toBe('web.data.end.running')
    expect(of('failed', [crm, part('p1', { state: 'failed' })])).toBe('web.data.plan.notDone')
    expect(of('over_limit', [crm, part('p1')])).toBe('web.data.end.failed')
    expect(of('stopped', [crm, erp])).toBe('web.data.reason.stopped')
  })
  test('names each field once, and none of a source that is closed', () => {
    expect(puttingBy([part('p0'), part('p1', { by: 'Customer number' }), part('p2', { by: 'Customer number' }), part('p3', { by: 'Order, Line' })])).toEqual(['Customer number', 'Order, Line'])
  })
})

describe('the words of a step', () => {
  test('say for how many it was asked, and by what', () => {
    expect(aboutPart(part('p0'), null, t)).toBe('Invoice')
    expect(aboutPart(part('p0', { waitsFor: 'p1', by: 'Customer number', keys: 1_087 }), 1, t)).toBe('Invoice, for the 1,087 values of “Customer number” that step 1 found')
    expect(aboutPart(part('p0', { waitsFor: 'p1', by: 'Customer number', keys: 1 }), 2, t)).toBe('Invoice, for the one value of “Customer number” that step 2 found')
    expect(aboutPart(part('p0', { waitsFor: 'p1', by: 'Customer number', keys: 0 }), 1, t)).toContain('the 0 values')
    // not known yet, or of a source that is closed for whoever looks
    expect(aboutPart(part('p0', { waitsFor: 'p1' }), 1, t)).toBe('Invoice, for what step 1 found')
    expect(aboutPart(part('p0', { isFirstDay: true }), null, t)).toBe('first day of Invoice')
    expect(aboutPart(part('p0', { title: null, isFirstDay: true }), null, t)).toBe('')
    expect(aboutPart(part('p0', { title: null, waitsFor: 'p1' }), 1, t)).toBe('')
  })
  test('say what it took, and nothing that is not known', () => {
    expect(inOneLine(tookOf(part('p0', { questions: 2 }), t))).toBe('1,084 rows, 0.9 s, 38 MB read, in 2 questions')
    expect(inOneLine(tookOf(part('p0', { rows: 1, isAddedUp: true, ms: 0, bytes: null, calls: 12, usd: 0.25 }), t))).toBe('1 row, added up there, 1 ms, $0.25, 12 calls')
    expect(inOneLine(tookOf(part('p0', { rows: null, ms: null, bytes: null, questions: 0 }), t))).toBe('')
    expect(tookOf(part('p0', { rows: 0 }), t)[0]).toBe('0 rows')
  })
  test('never say that something took no time', () => {
    expect([0, 4, 99, 100, 249, 9_960, 47_400, 125_000].map((ms) => timeOf(ms, t))).toEqual(['1 ms', '4 ms', '99 ms', '0.1 s', '0.2 s', '10 s', '47 s', '125 s'])
  })
})

describe('what an answer cost its sources (ACR-9)', () => {
  const erp = { connection: { id: 'erp', name: 'ERP' } }
  test('each source once, in the order in which it was asked, with all of its parts', () => {
    const costs = costsOf([
      part('p1', { ...erp, waitsFor: 'p0', bytes: 30, ms: 700, dayBytes: 2_000, places: { taken: 1, of: 3 } }),
      part('p0', { bytes: null, ms: 40, calls: 2 }),
      part('p2', { ...erp, waitsFor: 'p0', bytes: 10, ms: 300, dayBytes: 2_000, places: { taken: 2, of: 3 } }),
    ])
    expect(costs).toEqual([
      { name: 'Source p0', ofDay: null, places: null, calls: 2, ms: 40 },
      { name: 'ERP', ofDay: 2, places: { taken: 2, of: 3 }, calls: null, ms: 1_000 },
    ])
  })
  test('one that was never asked is not among them, and neither is one that only waited', () => {
    expect(costsOf([part('p0', { state: 'over_limit', questions: 0, ms: null }), part('p1', { state: 'refused', questions: 1, ms: null })])).toEqual([])
    expect(costsOf([])).toEqual([])
  })
  test('two sources with one name are two, and one that was deleted has its name alone', () => {
    const named = (id: string | null) => part(`p-${id}`, { connection: { id, name: 'CRM' } as never })
    expect(costsOf([named('a'), named('b'), named(null), named(null)]).map(({ name, ms }) => [name, ms])).toEqual([['CRM', 900], ['CRM', 900], ['CRM', 1_800]])
  })
  test.each([
    [{ ofDay: 2, places: { taken: 1, of: 3 } }, true, '2% of your day, 1 of 3 places'],
    [{ ofDay: 0.1 }, true, '0.1% of your day'],
    [{ ofDay: 0.004 }, true, 'less than 0.1% of your day'],
    [{ ofDay: 0 }, true, 'less than 0.1% of your day'],
    [{ ofDay: 0.96 }, false, "1% of this person's day"],
    [{ ofDay: 140 }, false, "140% of this person's day"],
    [{ ofDay: null, ms: 2_100, calls: 3 }, true, '2.1 s of work, 3 calls'],
    [{ ofDay: null, ms: null, places: { taken: 1, of: 1 } }, true, '1 of 1 place'],
  ] as const)('%j says it in a line', (cost, isMine, said) => {
    expect(costWords({ name: 'ERP', places: null, calls: null, ms: 900, ...cost }, isMine, t as never)).toBe(said)
  })
  test('how many come before one that waits', () => {
    expect([0, 1, 3, 1_200].map((n) => beforeWords(n, t as never))).toEqual(['waits for its turn, and is the next', 'waits for its turn, 1 before you', 'waits for its turn, 3 before you', 'waits for its turn, 1,200 before you'])
  })
})
