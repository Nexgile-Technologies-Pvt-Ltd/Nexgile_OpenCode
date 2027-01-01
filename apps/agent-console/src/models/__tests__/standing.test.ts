import { describe, expect, test } from 'bun:test'
import { draftOf, keyOf, type ModelOfRole, moved, type Role, type Test, testKey, withModel, withValue } from '../draft.ts'
import { type Elsewhere, linesOf, toneOf } from '../standing.ts'

const good: Test = { at: '2026-12-28T08:00:00.000Z', by: null, ms: 900, leftOut: [], problem: null, costUsd: '0.000100' } as unknown as Test
const bad: Test = { ...good, problem: { code: 'model_gone', message: 'It is gone.' } }
const listed = { input: '3.00', output: '15.00' }
const price = { ...listed, from: 'list' as const, changed: null }
const model = (name: string, more: Partial<ModelOfRole> = {}): ModelOfRole =>
  ({ connection: 'house', model: name, knownAs: null, when: null, price, listed: more.price === null ? null : listed, limits: { reads: 200_000, writes: 64_000, listed: { reads: 200_000, writes: 64_000 } }, doesNotTake: [], test: good, isTesting: false, away: null, stopped: null, staysOut: null, notAllowed: null, notFor: [], moreNotFor: false, ...more }) as ModelOfRole
const role = (models: ModelOfRole[]): Role => ({ role: 'main', writes: true, thinking: 'off', temperature: 0.2, topP: null, models }) as unknown as Role
const value = (names: string[]) => ({ connection: 'house', model: names[0], prices: { input: '3.00', output: '15.00' }, temperature: 0.2, ...(names.length > 1 && { next: names.slice(1).map((name) => ({ connection: 'house', model: name })) }) })
const lines = (models: ModelOfRole[], draft = draftOf(value(models.map(({ model }) => model))), tests = new Map<string, Test>(), running = new Set<string>()) => linesOf(draft, role(models), tests, running)
const key = (name: string) => testKey({ connection: 'house', model: name, temperature: 0.2 })

describe('why a model steps in for nobody', () => {
  test('it was never tested, its last test failed, or it has no price while the first one has', () => {
    const found = lines([model('a'), model('b'), model('c', { test: null }), model('d', { test: bad }), model('e', { price: null })])
    expect(found.map(({ staysOut }) => staysOut)).toEqual([null, null, 'not_tested', 'test_failed', 'no_price'])
    expect(found.map(toneOf)).toEqual(['good', 'good', 'waiting', 'bad', 'waiting'])
  })
  test('the rules of the organisation do not allow it', () => expect(lines([model('a', { notAllowed: { labels: [], makers: [], places: [] } }), model('b', { notAllowed: { labels: ['eu'], makers: [], places: [] } })]).map(toneOf)).toEqual(['bad', 'bad']))
  test('the first one works without a test, so nothing is wrong with it', () => expect(lines([model('a', { test: null })]).map(toneOf)).toEqual(['plain']))
  const free = (names: string[]) => draftOf({ connection: 'house', model: names[0], temperature: 0.2, ...(names.length > 1 && { next: names.slice(1).map((name) => ({ connection: 'house', model: name })) }) })
  test('without a price of the first one no agent works, and the others are not to blame', () => {
    const found = lines([model('a', { price: null }), model('b', { price: null })], free(['a', 'b']))
    expect(found.map(({ staysOut }) => staysOut)).toEqual(['no_price', null])
    expect(toneOf(found[0]!, 0)).toBe('bad')
    // the one that makes vectors works without a price
    expect(linesOf(free(['a']), { ...role([model('a', { price: null })]), writes: false }, new Map(), new Set())[0]).toMatchObject({ staysOut: null, isPriceOpen: false })
  })
  test('of a new one, a good test shows whether it has a price', () => {
    const draft = withModel(draftOf(value(['a'])), 1, { connection: 'house', model: 'new', when: ['away'] })
    const after = (test?: Test) => lines([model('a')], draft, new Map(test && [[key('new'), test]]))[1]!
    expect(after()).toMatchObject({ known: null, test: null, staysOut: 'not_tested', isPriceOpen: true })
    expect(after(good)).toMatchObject({ test: good, staysOut: null, isPriceOpen: false })
    expect(after({ ...good, costUsd: null })).toMatchObject({ staysOut: 'no_price', isPriceOpen: false })
    // one that failed has cost nothing, so it says nothing about the price
    expect(after({ ...bad, costUsd: null })).toMatchObject({ staysOut: 'test_failed', isPriceOpen: true })
  })
  test('one that the area has tested before is not one that nobody has tested, also when it stands here with nothing', () => {
    const draft = withModel(draftOf(value(['a'])), 1, { connection: 'house', model: 'before', when: ['away'] })
    const there = (from: 'test' | 'list') => new Map([[keyOf({ connection: 'house', model: 'before' }), { knownAs: null, price: null, reads: null, usedIn: [], facts: null, tools: { yes: true, from } }]]) as unknown as Elsewhere
    const second = (elsewhere?: Elsewhere, tests = new Map<string, Test>()) => linesOf(draft, role([model('a')]), tests, new Set(), elsewhere)[1]!
    expect([second().wasTested, second(there('list')).wasTested, second(there('test')).wasTested]).toEqual([false, false, true])
    expect(second(there('test'))).toMatchObject({ test: null, staysOut: 'no_price' })
    // a test of now says more
    expect(second(there('test'), new Map([[key('before'), good]]))).toMatchObject({ test: good, wasTested: false })
  })
  test('with another name at its vendor, the known price and the old test say nothing any more', () => {
    const saved = [model('large', { price: null, staysOut: 'no_price' })]
    const draft = withModel(free(['large']), 0, { connection: 'house', model: 'large', knownAs: 'example-large', when: ['away'] })
    expect(lines(saved, free(['large']))[0]).toMatchObject({ staysOut: 'no_price', isPriceOpen: false })
    expect(lines(saved, draft)[0]).toMatchObject({ test: null, staysOut: 'not_tested', isPriceOpen: true })
    expect(lines([model('large', { knownAs: 'example-large', price })], draft)[0]).toMatchObject({ test: good, staysOut: null, price: { input: '3.00', from: 'list' } })
  })
  test('where the price of a model comes from, also before anybody saves it', () => {
    const own = { ...listed, from: 'settings' as const, changed: { at: good.at, by: { id: 'p-1', name: 'Ada' } } }
    const of = (one: ModelOfRole, prices?: { input: string; output: string }) => lines([one], draftOf({ connection: 'house', model: 'a', temperature: 0.2, ...(prices && { prices }) }))[0]!
    expect(of(model('a')).price).toEqual(price)
    expect(of(model('a', { price: own }), listed).price).toEqual(own)
    expect(of(model('a', { price: own }), { input: '2.50', output: '15.00' }).price).toEqual({ input: '2.50', output: '15.00', from: 'new', changed: null })
    // the same amounts as in the list, written by hand: they stay when the list has others
    expect(of(model('a'), listed).price).toEqual({ ...listed, from: 'new', changed: null })
    // whoever empties the fields gets that of the list, and without one no agent works
    expect(of(model('a', { price: own }))).toMatchObject({ price, staysOut: null })
    expect(of(model('a', { price: own, listed: null }))).toMatchObject({ price: null, staysOut: 'no_price', isPriceOpen: false })
    expect(of(model('a', { price: null }), { input: '0', output: '0' })).toMatchObject({ price: { input: '0', output: '0', from: 'new' }, staysOut: null })
  })
  test('how much it reads at once: what the settings say, and else the list, also when somebody has just emptied the field', () => {
    const of = (one: ModelOfRole, more: object = {}) => lines([one], draftOf({ connection: 'house', model: 'a', temperature: 0.2, ...more }))[0]!.reads
    const own = { limits: { reads: 32_000, writes: null, listed: { reads: 200_000, writes: 64_000 } } }
    expect([of(model('a')), of(model('a', own), { contextTokens: 32_000 }), of(model('a', own)), of(model('a'), { contextTokens: 1 })]).toEqual([200_000, 32_000, 200_000, 1])
    expect([of(model('a', { limits: { reads: null, writes: null, listed: null } })), of(model('a'), { knownAs: 'another' })]).toEqual([null, null])
  })
  test('away, stopped, and not for every agent', () => {
    const away = { reason: 'slow', since: good.at, nextTryAt: good.at, message: 'Too slow.' } as ModelOfRole['away']
    const found = lines([model('a', { away }), model('b', { stopped: { by: null, reason: 'Contract', allowsReserve: true } }), model('c', { notFor: [{ package: 'x', agent: null, why: 'tests', labels: [] }] })])
    expect(found.map(toneOf)).toEqual(['waiting', 'bad', 'waiting'])
  })
})

describe('what is known of a list that is not saved yet', () => {
  test('after another order each model keeps its test', () => {
    const models = [model('a'), model('b', { test: bad })]
    expect(lines(models, moved(draftOf(value(['a', 'b'])), 0, 1)).map(({ one, test }) => [one.model, test])).toEqual([['b', bad], ['a', good]])
  })
  test('after another temperature the tests say nothing any more, and the newest test of this page counts', () => {
    const draft = withValue(draftOf(value(['a', 'b'])), 'temperature', 0.5)
    const models = [model('a'), model('b')]
    expect(lines(models, draft).map(({ test }) => test)).toEqual([null, null])
    const newer = { ...good, at: '2026-12-28T09:00:00.000Z', ms: 100 }
    expect(lines(models, undefined, new Map([[key('a'), newer], [key('b'), { ...bad, at: '2026-12-28T07:00:00.000Z' }]])).map(({ test }) => test)).toEqual([newer, good])
  })
  test('a test that runs is shown, whoever began it', () => {
    const models = [model('a', { isTesting: true }), model('b')]
    const found = lines(models, undefined, new Map(), new Set([key('b')]))
    expect(found.map(({ isTesting }) => isTesting)).toEqual([true, true])
    expect(found.map(toneOf)).toEqual(['waiting', 'waiting'])
    // with other values it is another question
    expect(lines(models, withValue(draftOf(value(['a', 'b'])), 'topP', 0.5)).map(({ isTesting }) => isTesting)).toEqual([false, false])
  })
})
