/** How an answer over several sources was worked out (ACR-3), as steps: their order, how each ended, and what is said of it. */
import { describe, expect, test } from 'bun:test'
import type { DataAcross, DataAcrossPart } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import i18next from 'i18next'
import { aboutPart, endOfPart, endOfTogether, inOneLine, puttingBy, stepsOf, timeOf, tookOf } from '../plan'

const words = i18next.createInstance()
await words.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
const t = words.t
const part = (id: string, more: Partial<DataAcrossPart> = {}): DataAcrossPart => ({
  id, connection: { id: `c-${id}`, name: `Source ${id}` }, title: 'Invoice', waitsFor: null, by: null, isAddedUp: false, isFirstLines: false, state: 'ok', reason: null, message: null,
  rows: 1_084, keys: null, questions: 1, bytes: 38_000_000, usd: null, calls: null, ms: 900, ...more,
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
