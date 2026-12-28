import { describe, expect, test } from 'bun:test'
import { draftOf, type ModelOfRole, moved, type Role, type Test, testKey, withModel, withValue } from '../draft.ts'
import { linesOf, toneOf } from '../standing.ts'

const good: Test = { at: '2026-12-28T08:00:00.000Z', by: null, ms: 900, leftOut: [], problem: null } as unknown as Test
const bad: Test = { ...good, problem: { code: 'model_gone', message: 'It is gone.' } }
const price = { input: '3.00', output: '15.00', from: 'settings' as const }
const model = (name: string, more: Partial<ModelOfRole> = {}): ModelOfRole =>
  ({ connection: 'house', model: name, when: null, price, contextTokens: null, doesNotTake: [], test: good, isTesting: false, away: null, stopped: null, staysOut: null, notAllowed: null, notFor: [], moreNotFor: false, ...more }) as ModelOfRole
const role = (models: ModelOfRole[]): Role => ({ role: 'main', thinking: 'off', temperature: 0.2, topP: null, models }) as unknown as Role
const value = (names: string[]) => ({ connection: 'house', model: names[0], prices: { input: '3.00', output: '15.00' }, temperature: 0.2, ...(names.length > 1 && { next: names.slice(1).map((name) => ({ connection: 'house', model: name })) }) })
const lines = (models: ModelOfRole[], draft = draftOf(value(models.map(({ model }) => model))), tests = new Map<string, Test>(), running = new Set<string>()) => linesOf(draft, role(models), tests, running)
const key = (name: string) => testKey({ connection: 'house', model: name, temperature: 0.2 })

describe('why a model steps in for nobody', () => {
  test('it was never tested, its last test failed, or it has no price while the first one has', () => {
    const found = lines([model('a'), model('b'), model('c', { test: null }), model('d', { test: bad }), model('e', { price: null })])
    expect(found.map(({ staysOut }) => staysOut)).toEqual([null, null, 'not_tested', 'test_failed', 'no_price'])
    expect(found.map(toneOf)).toEqual(['good', 'good', 'waiting', 'bad', 'waiting'])
  })
  test('the rules of the organisation do not allow it', () => expect(lines([model('a', { notAllowed: { labels: [] } }), model('b', { notAllowed: { labels: ['eu'] } })]).map(toneOf)).toEqual(['bad', 'bad']))
  test('the first one works without a test, so nothing is wrong with it', () => expect(lines([model('a', { test: null })]).map(toneOf)).toEqual(['plain']))
  test('without a price of the first one, nobody needs one', () => expect(linesOf(draftOf({ connection: 'house', model: 'a', temperature: 0.2, next: [{ connection: 'house', model: 'b' }] }), role([model('a', { price: null }), model('b', { price: null })]), new Map(), new Set()).map(({ staysOut }) => staysOut)).toEqual([null, null]))
  test('of a new one, nobody knows here whether it has a price', () => {
    const draft = withModel(draftOf(value(['a'])), 1, { connection: 'house', model: 'new', when: ['away'] })
    expect(lines([model('a')], draft)[1]).toMatchObject({ known: null, test: null, staysOut: 'not_tested' })
    expect(lines([model('a')], draft, new Map([[key('new'), good]]))[1]).toMatchObject({ test: good, staysOut: null })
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
