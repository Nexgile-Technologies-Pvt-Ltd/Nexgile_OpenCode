/** In which order somebody comes to what waits in the graph, what goes together, and how long the rest takes (GRF-3). */
import { describe, expect, test } from 'bun:test'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { belongsTo, firstTogether, inOrder, isProposal, minutesLeft, nextOf, paceOf, sureOnes, TOGETHER, waits, waitsInEntries } from '../proposals'
import { ReadAhead } from '../use-reads'

const entry = (key: string, more: Partial<GraphEntry> = {}): GraphEntry => { const [kind, id] = key.split('/') as [GraphEntry['kind'], string]; return { kind, id, title: id, state: 'draft', sources: [], ...more } }
const customer = entry('thing/customer', { parts: ['object/account', 'object/buyer'] })
const map = [
  entry('link/b-order-of', { from: 'object/order', to: 'thing/customer' }), entry('number/turnover', { about: ['object/order'], keeps: 'money' }), entry('object/buyer'), customer, entry('word/active', { about: ['thing/customer'] }),
  entry('object/order'), entry('object/account'), entry('link/a-region-of', { from: 'object/account', to: 'object/region' }), entry('object/region', { state: 'approved' }), entry('rule/returns', { state: 'outdated' }),
]
const keys = (some: readonly GraphEntry[]): string[] => some.map(graphKey)
const proposals = map.filter(isProposal)

describe('what waits', () => {
  test('a draft is a proposal. What is outdated or is to leave waits too, and is none', () => {
    const states = [entry('word/a'), entry('word/b', { state: 'tested' }), entry('word/c', { state: 'approved' }), entry('word/d', { state: 'outdated' }), entry('word/e', { state: 'approved', leaving: true })]
    expect(states.map((one) => [isProposal(one), waits(one)])).toEqual([[true, true], [true, true], [false, false], [false, true], [false, true]])
  })
  test('what waits and is no proposal is counted apart, so that the number at the top of the page is the sum of both', () => {
    const all = [entry('word/a'), entry('word/c', { state: 'approved' }), entry('word/d', { state: 'outdated' }), entry('word/e', { state: 'approved', leaving: true }), entry('word/f', { state: 'approved', proposed: true }), entry('word/g', { leaving: true })]
    expect(keys(all.filter(waitsInEntries))).toEqual(['word/d', 'word/e', 'word/f', 'word/g'])
    expect(all.filter((one) => isProposal(one) && waitsInEntries(one))).toEqual([])
  })
})

describe('the order', () => {
  test('a thing, its objects, the links between what was seen, then the next one, and what speaks about them last', () => {
    expect(keys(inOrder(proposals, map))).toEqual(['thing/customer', 'object/account', 'object/buyer', 'link/a-region-of', 'object/order', 'link/b-order-of', 'word/active', 'number/turnover'])
  })
  test('a link to a table that counts already comes after the thing that would take the table', () => {
    const shop = [entry('link/asked', { from: 'object/ticket', to: 'object/buyer' }), entry('link/sent', { from: 'object/parcel', to: 'object/ticket' }), entry('thing/customer', { parts: ['object/buyer'] }), ...['buyer', 'ticket', 'parcel'].map((id) => entry(`object/${id}`, { state: 'approved' }))]
    expect(keys(inOrder(shop.filter(isProposal), shop))).toEqual(['link/sent', 'thing/customer', 'link/asked'])
  })
  test('each one comes once, also in a ring of links, an object of two things, and a link to what nobody sees', () => {
    const ring = [entry('link/ab', { from: 'object/a', to: 'object/b' }), entry('link/ba', { from: 'object/b', to: 'object/a' }), entry('link/gone', { from: 'object/a', to: 'object/hidden' }), entry('object/a'), entry('object/b'), entry('thing/one', { parts: ['object/a'] }), entry('thing/two', { parts: ['object/a', 'object/b'] })]
    const order = keys(inOrder(ring, ring))
    expect(order.toSorted()).toEqual(keys(ring).toSorted())
    expect(order.at(-1)).toBe('link/gone')
  })
  test('the next one goes round, and what was put off comes last', () => {
    const order = inOrder(proposals, map)
    expect(nextOf('thing/customer', order, [])).toBe('object/account')
    expect(nextOf('number/turnover', order, [])).toBe('thing/customer')
    expect(nextOf('thing/customer', order, ['object/account', 'object/buyer'])).toBe('link/a-region-of')
    expect(nextOf('thing/customer', order, keys(order).filter((key) => key !== 'thing/customer').toReversed())).toBe('number/turnover')
    expect([nextOf('thing/customer', [customer], []), nextOf('thing/customer', [customer], ['thing/customer']), nextOf('word/decided', [], [])]).toEqual([null, null, null])
    // it was decided, and is not in the list any more
    expect(nextOf('object/x', order, [])).toBe('thing/customer')
  })
})

describe('what goes together', () => {
  test('the sure ones are those of which nobody said why they stand alone, and fifty of them go with one press', () => {
    expect(keys(sureOnes(proposals))).not.toContain('number/turnover')
    expect(sureOnes(proposals)).toHaveLength(7)
    // what this person wrote somebody else approves
    expect(keys(sureOnes(proposals.map((one) => (one.id === 'buyer' ? { ...one, keeps: 'yours' as const } : one))))).not.toContain('object/buyer')
    expect(firstTogether(Array.from({ length: 200 }, (_, at) => entry(`word/w${at}`)))).toHaveLength(TOGETHER)
  })
  test('a thing takes its objects along, and the links to what counts. A link to another proposal waits for that one', () => {
    expect(keys(belongsTo(customer, map).along)).toEqual(['object/account', 'object/buyer', 'link/a-region-of'])
    expect(belongsTo(customer, map).apart).toEqual([])
  })
  test('what needs a look of its own stays behind, and a thing that is high risk takes nothing along. A question in the thing itself is answered by whoever has it open', () => {
    const unsure = map.map((one) => (one.id === 'buyer' ? { ...one, keeps: 'against' as const } : one))
    expect([keys(belongsTo(customer, unsure).along), keys(belongsTo(customer, unsure).apart)]).toEqual([['object/account', 'link/a-region-of'], ['object/buyer']])
    for (const keeps of ['risk', 'against', 'money', 'action', 'more', 'yours'] as const) expect(belongsTo({ ...customer, keeps }, map), keeps).toEqual({ along: [], apart: [] })
    for (const keeps of ['asks', 'unsure'] as const) expect(belongsTo({ ...customer, keeps }, map).along, keeps).toHaveLength(3)
  })
  test('a word, a number and a link take nothing along, and never more than one press can hold', () => {
    for (const kind of ['word', 'number', 'link'] as const) expect(belongsTo(entry(`${kind}/x`, { from: 'object/account', to: 'object/region' }), map)).toEqual({ along: [], apart: [] })
    const many = [customer, ...Array.from({ length: 80 }, (_, at) => entry(`link/l${at}`, { from: 'object/account', to: 'object/region' })), entry('object/region', { state: 'approved' })]
    expect([belongsTo(customer, many).along.length, belongsTo(customer, many).apart.length]).toEqual([TOGETHER - 1, 31])
  })
})

describe('how long the rest takes', () => {
  const ten = Array.from({ length: 9 }, (_, at) => entry(`word/w${at}`, { keeps: 'asks' }))
  test('what is usual, until somebody has decided some: then their own pace', () => {
    expect([paceOf([]), paceOf([1_000])]).toEqual([20_000, 20_000])
    expect(minutesLeft(ten, paceOf([]))).toBe(3)
    const quick = Array.from({ length: 30 }, (_, at) => at * 5_000)
    expect(paceOf(quick)).toBeCloseTo((10 * 5_000 + 20_000) / 11)
    expect(minutesLeft(ten, paceOf(quick))).toBe(1)
  })
  test('a break is no work, and the sure ones take a line each', () => {
    expect(paceOf([0, 10_000, 3_610_000, 3_620_000])).toBeCloseTo((10_000 + 10_000 + 20_000) / 3)
    expect(minutesLeft(Array.from({ length: 60 }, (_, at) => entry(`word/w${at}`)), 20_000)).toBe(4)
    expect(minutesLeft([], 20_000)).toBeNull()
  })
  test('what somebody wrote takes them no time: it waits for another person', () => {
    const own = Array.from({ length: 30 }, (_, at) => entry(`word/own${at}`, { keeps: 'yours' }))
    expect([minutesLeft(own, 20_000), minutesLeft([...own, ...ten], 20_000)]).toEqual([null, 3])
  })
})

describe('what was read for a line', () => {
  const guest = entry('word/guest')
  test('one that could not be read is asked for again by whoever opens it, and the line hears of it', async () => {
    let asked = 0
    const ahead = new ReadAhead({ get: async () => { asked++; if (asked === 1) throw new Error('made up'); return { kind: 'word', id: 'guest', revision: asked } as CompanyMapEntry } })
    const heard: number[] = []
    const stop = ahead.hear((of, is) => { expect(of).toBe(guest); heard.push(is.revision) })
    await expect(ahead.read(guest)).rejects.toThrow('made up')
    expect(heard).toEqual([])
    expect((await ahead.open(guest)).revision).toBe(2)
    expect(heard).toEqual([2])
    // the line shares it, and nobody asks twice
    expect((await ahead.read(guest)).revision).toBe(2)
    expect(asked).toBe(2)
    stop()
    expect((await ahead.open(guest)).revision).toBe(3)
    expect(heard).toEqual([2])
  })
  test('a reason that lay in another entry is not shown any more after that one was changed, and what could be approved is there at once', async () => {
    let asked = 0
    const says: Record<string, Partial<CompanyMapEntry>> = { overdue: { blocks: ['not_complete'], keeps: null }, twin: { blocks: [], keeps: 'against' }, guest: { blocks: [], keeps: null } }
    const ahead = new ReadAhead({ get: async ({ id }) => { asked++; return { revision: asked, ...says[id] } as CompanyMapEntry } })
    const [overdue, twin, guest] = [entry('number/overdue'), entry('word/twin'), entry('word/guest')]
    for (const one of [overdue, twin, guest]) await ahead.look(one)
    expect([asked, ahead.isOld(overdue)]).toEqual([3, false])
    // nothing was decided yet: nobody asks again
    for (const one of [overdue, twin, guest]) await ahead.look(one)
    expect(asked).toBe(3)

    ahead.changed()
    for (const id of ['overdue', 'twin']) says[id] = { blocks: [], keeps: null }
    expect(ahead.isOld(overdue)).toBe(true)
    expect((await ahead.look(overdue)).blocks).toEqual([])
    expect((await ahead.open(twin)).keeps).toBeNull()
    // it is shown as it was read, and whoever shows it learns that it is old
    expect([(await ahead.open(guest)).revision, asked, ahead.isOld(guest)]).toEqual([3, 5, true])
    expect([(await ahead.open(guest)).revision, ahead.isOld(guest)]).toEqual([6, false])
    // one that came anew from the graph, or that nobody has read, is not old
    expect([ahead.isOld(entry('word/guest')), ahead.isOld(entry('word/other'))]).toEqual([false, false])
  })
  test('that somebody wrote it themselves does not change with another entry, so their lines are not read again', async () => {
    let asked = 0
    const ahead = new ReadAhead({ get: async () => { asked++; return { revision: asked, blocks: ['you_wrote'], keeps: 'yours' } as unknown as CompanyMapEntry } })
    for (let at = 0; at < 3; at++) { await ahead.look(guest); ahead.changed() }
    expect(asked).toBe(1)
  })
  test('one that could not be read while something changed is asked for once more', async () => {
    let asked = 0
    const ahead = new ReadAhead({ get: async () => { asked++; if (asked === 1) throw new Error('made up'); return { revision: asked, blocks: [], keeps: null } as unknown as CompanyMapEntry } })
    const first = ahead.read(guest)
    first.catch(() => undefined)
    ahead.changed()
    expect((await ahead.open(guest)).revision).toBe(2)
  })
})
