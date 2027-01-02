import { describe, expect, test } from 'bun:test'
import {
  type AgentToChooseFor, askedIn, byPlace, type Catalogue, comparedPackages, type ConnectionOfCatalogue, endingIn, foundIn, type ModelOfCatalogue, NOTHING_ASKED, type Numbers, pickedIn, placeOf,
  pricesOf, queryOf, readsIn, type ResultOfModel, testsOf, whyNot,
} from '../catalogue.ts'
import { taken } from '../pages/TakeModel.tsx'
import { amountIn } from '../price.ts'
import { type PlaceToTry, choiceToTry, readyIn, roleToTry, studioPath } from '../try.ts'

const cost = (input: string, output: string, from: 'list' | 'settings' = 'list') => ({ input, output, from, changed: null })
const known = (yes: boolean, from: 'list' | 'settings' | 'test' = 'list') => ({ yes, from })
const numbers = (tests: number, right: number): Numbers => ({ tests, right, runs: tests, costUsd: null, ms: null }) as unknown as Numbers
const model = (name: string, more: Partial<ModelOfCatalogue> = {}): ModelOfCatalogue =>
  ({
    connection: 'house', model: name, knownAs: null, title: null, writes: 'writes', price: cost('1.00', '5.00'), perPicture: null, listed: null, reads: 200_000, answers: null, tools: known(true), pictures: known(true), streams: known(true),
    profile: null, ends: null, usedIn: [], notAllowed: null, lacks: [], facts: null, headline: null, results: [], ...more,
  }) as ModelOfCatalogue
const at = (name: string, labels: string[] = []) => ({ name, kind: 'openai-compatible', labels, at: null }) as ConnectionOfCatalogue
const agent = (id: string, more: Partial<AgentToChooseFor> = {}): AgentToChooseFor => ({ package: 'post-room', packageTitle: 'Post room', id, title: id, role: 'main', labels: [], tools: false, talks: true, ...more })
const of = (models: ModelOfCatalogue[], asked: Partial<typeof NOTHING_ASKED> = {}, agents: AgentToChooseFor[] = [], connections = [at('house', ['eu']), at('away')]) => {
  const { models: fit, open } = foundIn({ models, agents, connections }, { ...NOTHING_ASKED, ...asked })
  return [fit, open].map((some) => some.map(({ model: name }) => name))
}

describe('what somebody asks of a model', () => {
  test('a price holds for what goes in, in every role that has the model, and what nobody knows is neither yes nor no', () => {
    const models = [model('cheap', { price: cost('0.25', '1.25') }), model('dear', { price: cost('3.00', '15.00') }), model('nobody-said', { price: null })]
    expect(of(models, { price: '1' })).toEqual([['cheap'], ['nobody-said']])
    expect(of(models, { price: '3,00' })).toEqual([['cheap', 'dear'], ['nobody-said']])
    // it costs more in another role than in the list
    expect(of([model('two', { usedIn: [{ role: 'main', as: 'first', price: cost('0.50', '1') }, { role: 'small', as: 'first', price: cost('2.00', '4') }] as never })], { price: '1' })).toEqual([[], []])
    // no amount at all asks nothing, so the page says what is wrong and still shows the list
    expect(of(models, { price: 'cheap' })[0]).toHaveLength(3)
  })
  test('tools, pictures and answers in parts, and how much it reads', () => {
    const models = [model('all'), model('blind', { pictures: known(false) }), model('small', { reads: 8_000 }), model('new', { pictures: null, reads: null })]
    expect(of(models, { pictures: 'yes' })).toEqual([['all', 'small'], ['new']])
    expect(of(models, { pictures: 'yes', reads: '200k' })).toEqual([['all'], ['new']])
    expect(of(models, { tools: 'yes', streams: 'yes' })[0]).toHaveLength(4)
  })
  test('an agent asks for the labels of its data and for tools, whatever else is asked', () => {
    const agents = [agent('reads', { labels: ['eu'], tools: true })]
    const models = [model('here'), model('elsewhere', { connection: 'away' }), model('no-tools', { tools: known(false) }), model('untested', { tools: null })]
    expect(of(models, { agent: 'post-room/reads' }, agents)).toEqual([['here'], ['untested']])
    // an agent that is gone asks nothing
    expect(of(models, { agent: 'post-room/gone' }, agents)[0]).toHaveLength(4)
  })
  test('words are found in the name, the provider, its labels and the roles, all of them and in any order', () => {
    const models = [model('large-4', { usedIn: [{ role: 'judge', as: 'first', price: null }] as never }), model('large-5', { connection: 'away' }), model('x', { knownAs: 'example-large', title: 'Example Large' })]
    expect(of(models, { search: 'LARGE' })[0]).toEqual(['large-4', 'large-5', 'x'])
    expect(of(models, { search: ' eu  large ' })[0]).toEqual(['large-4', 'x'])
    expect(of(models, { search: 'judge' })[0]).toEqual(['large-4'])
    expect(of(models, { search: 'large nowhere' })).toEqual([[], []])
  })
  test('what makes vectors or puts a list in order stands apart from what writes', () => {
    const models = [model('writes'), model('vectors', { writes: 'vectors' as never }), model('pictures', { writes: 'pictures' as never, perPicture: '0.04' })]
    expect(of(models)[0]).toEqual(['writes'])
    expect(of(models, { kind: 'search' })[0]).toEqual(['vectors'])
    expect(of(models, { kind: 'pictures' })[0]).toEqual(['pictures'])
  })
  test('in the order that was asked, and what nobody knows comes last in each', () => {
    const models = [model('a', { price: null, reads: null }), model('b', { price: cost('3', '15'), reads: 8_000, headline: { tests: 10, right: 9, packages: 1, isPart: false } }), model('c', { price: cost('1', '5'), headline: { tests: 100, right: 99, packages: 1, isPart: false } })]
    expect(of(models)[0]).toEqual(['a', 'b', 'c'])
    for (const sort of ['price', 'reads', 'tests']) expect([sort, of(models, { sort })[0]]).toEqual([sort, ['c', 'b', 'a']])
    expect(of(models, { sort: 'by-heart' })[0]).toEqual(['a', 'b', 'c'])
  })
})

describe('numbers as somebody types them', () => {
  test('amounts, with a point or a comma', () => {
    for (const [text, amount] of [['2.50', 2.5], ['2,50', 2.5], [' 3 ', 3], ['0', 0], ['', null]] as const) expect([text, amountIn(text)]).toEqual([text, amount])
    for (const text of ['-1', '1e3', 'free', '1.2.3', '$3', '1234567890', '1.000', '1,500']) expect([text, amountIn(text)]).toEqual([text, NaN])
  })
  test('tokens, with the separators of both languages and in short', () => {
    for (const [text, count] of [['200000', 200_000], ['200,000', 200_000], ['200.000', 200_000], ['200k', 200_000], ['1 M', 1_000_000], ['1.000.000', 1_000_000], ['', null]] as const) expect([text, readsIn(text)]).toEqual([text, count])
    for (const text of ['2,5', '-1', '200 thousand', '101m', 'k']) expect([text, readsIn(text)]).toEqual([text, NaN])
  })
})

describe('the address', () => {
  test('keeps what was asked and which ones stand beside each other, each once and four at the most', () => {
    const asked = { ...NOTHING_ASKED, search: 'large & small', price: '3', tools: 'yes' }
    const query = new URLSearchParams(queryOf(asked, ['a/x', 'b/y/z']))
    expect([askedIn(query), pickedIn(query)]).toEqual([asked, ['a/x', 'b/y/z']])
    expect(queryOf(NOTHING_ASKED)).toBe('')
    expect(pickedIn(new URLSearchParams(['a/1', 'a/1', 'a/2', 'a/3', 'a/4', 'a/5'].map((place) => ['with', place])))).toEqual(['a/1', 'a/2', 'a/3', 'a/4'])
    expect(askedIn(new URLSearchParams({ search: 'x'.repeat(500), other: 'y' }))).toEqual({ ...NOTHING_ASKED, search: 'x'.repeat(200) })
  })
  test('a model is found by its provider and its name, which can have a slash', () => {
    const [one, two] = [model('team/large'), model('team/large', { connection: 'away' })]
    expect(byPlace([one, two], placeOf(two))).toBe(two)
    expect(byPlace([one, two], 'house/large')).toBeNull()
  })
})

describe('what it costs', () => {
  const used = (role: string, price: ReturnType<typeof cost> | null) => ({ role, as: 'first', price })
  test('is what it costs in the roles that have it, once when they all say the same', () => {
    expect(pricesOf({ usedIn: [], price: cost('1', '5') })).toEqual([{ price: cost('1', '5'), roles: [] }])
    expect(pricesOf({ usedIn: [used('main', cost('2', '6')), used('small', cost('2', '6'))] as never, price: cost('1', '5') })).toEqual([{ price: cost('2', '6'), roles: [] }])
    expect(pricesOf({ usedIn: [used('main', cost('2', '6')), used('small', cost('1', '5')), used('judge', cost('1', '5'))] as never, price: null }).map(({ price, roles }) => [price?.input, roles])).toEqual([['2', ['main']], ['1', ['small', 'judge']]])
    // no price is not a price of nothing
    expect(pricesOf({ usedIn: [used('main', null)] as never, price: cost('1', '5') })[0].price).toBeNull()
  })
})

describe('the tests of the company', () => {
  const result = (name: string, tests: [number, number], agents: Array<[string, number, number]>): ResultOfModel => ({ package: name, title: name, numbers: numbers(...tests), agents: agents.map(([id, all, right]) => ({ id, title: id, numbers: numbers(all, right) })) }) as unknown as ResultOfModel
  test('are those of one agent when somebody chooses for it, and nothing when it has none', () => {
    const one = model('a', { headline: { tests: 20, right: 15, packages: 2, isPart: false }, results: [result('post-room', [10, 9], [['reads', 6, 6], ['idle', 0, 0]]), result('other', [10, 6], [])] })
    expect(testsOf(one, null)).toMatchObject({ tests: 20, right: 15 })
    expect(testsOf(one, agent('reads'))).toMatchObject({ tests: 6, right: 6 })
    for (const id of ['idle', 'gone']) expect(testsOf(one, agent(id))).toBeNull()
  })
  test('stand beside each other by package: the newest of each model, and every agent that one of them had', () => {
    const [a, b] = [model('a', { results: [result('post-room', [10, 9], [['reads', 10, 9]]), result('post-room', [5, 1], [['old', 5, 1]])] }), model('b', { results: [result('post-room', [4, 4], [['writes', 4, 4]]), result('other', [1, 1], [])] })]
    const found = comparedPackages([a, b])
    expect(found.map((one) => [one.package, [...one.results.keys()], one.agents.map(({ id }) => id)])).toEqual([['post-room', ['house/a', 'house/b'], ['reads', 'writes']], ['other', ['house/b'], []]])
    expect(found[0]!.results.get('house/a')!.numbers.tests).toBe(10)
  })
})

test('why nobody can choose a model: the rules come first', () => {
  expect(whyNot(model('a'))).toBeNull()
  expect(whyNot(model('a', { notAllowed: { labels: [], makers: [], places: [] }, lacks: ['eu'] }))).toBe('not_allowed')
  expect(whyNot(model('a', { lacks: ['eu'] }))).toBe('lacks')
  expect(whyNot(model('a', { writes: 'vectors' as never }))).toBe('search')
  expect(whyNot(model('a', { writes: 'pictures' as never }))).toBe('pictures')
})
test('those that work somewhere and end soon, the next one first', () => {
  const ends = (day: string, state: string) => ({ day, state, isFixed: true, instead: null, from: 'list' }) as never
  const usedIn = [{ role: 'main', as: 'first', price: null }] as never
  expect(endingIn({ models: [model('soon', { usedIn, ends: ends('2027-02-01', 'soon') }), model('later', { usedIn, ends: ends('2030-01-01', 'later') }), model('over', { usedIn, ends: ends('2026-12-01', 'over') }), model('idle', { ends: ends('2027-01-01', 'soon') })] } as Pick<Catalogue, 'models'>).map(({ model: name }) => name)).toEqual(['over', 'soon'])
})

describe('a model that comes to a role', () => {
  const one = (name: string) => ({ connection: 'house', model: name })
  const draft = (...names: string[]) => ({ models: names.map(one), values: {} }) as unknown as Parameters<typeof taken>[0]
  const names = (next: ReturnType<typeof taken>) => next && next.models.map(({ model: name }) => name)
  test('does the work in place of the first one, or steps in after all others', () => {
    expect(names(taken(draft('a', 'b'), one('new') as never, 'first'))).toEqual(['new', 'b'])
    expect(names(taken(draft('a', 'b'), one('new') as never, 'next'))).toEqual(['a', 'b', 'new'])
    expect(names(taken(draft(), one('new') as never, 'first'))).toEqual(['new'])
    // it stepped in before, so it does not stand there twice
    expect(names(taken(draft('a', 'b', 'c'), one('c') as never, 'first'))).toEqual(['c', 'b'])
  })
  test('that is there already changes nothing', () => {
    expect(taken(draft('a', 'b'), one('a') as never, 'first')).toBeNull()
    expect(taken(draft('a', 'b'), one('b') as never, 'next')).toBeNull()
  })
})

describe('the way to the chat of Studio', () => {
  const place = (more: Partial<PlaceToTry> = {}): PlaceToTry => ({ id: 'try-out', name: 'Try out', models: [{ role: 'main', connection: 'house', model: 'a' }], connections: ['house'], ...more }) as unknown as PlaceToTry
  test('each model has a role there, or a reason why it has none', () => {
    const ready = readyIn(place(), [model('a'), model('b'), model('c', { connection: 'away' }), model('d', { price: null }), model('a', { notAllowed: { labels: [], makers: [], places: [] } })])
    expect(ready.map((one) => one.role ?? one.why)).toEqual(['main', 'no_role', 'no_provider', 'no_price', 'not_allowed'])
  })
  test('the role that it gets has the name of the model, and the next number when that one is taken', () => {
    expect(roleToTry({ model: 'Team/Large 4.5' }, [])).toBe('try-team-large-4-5')
    expect(roleToTry({ model: 'large' }, ['try-large', 'try-large-2'])).toBe('try-large-3')
    expect(roleToTry({ model: '模型' }, [])).toBe('try')
    expect(roleToTry({ model: 'x'.repeat(200) }, []).length).toBeLessThanOrEqual(63)
  })
  test('takes along what only this area knows, and nothing that the list says to both', () => {
    expect(choiceToTry(model('a'))).toEqual({ connection: 'house', model: 'a', thinking: 'off', contextTokens: 200_000 })
    expect(choiceToTry(model('a', { knownAs: 'example-a', price: cost('2', '6', 'settings'), reads: null, answers: 4_000, pictures: known(true, 'settings') }))).toEqual({ connection: 'house', model: 'a', thinking: 'off', knownAs: 'example-a', prices: { input: '2', output: '6' }, maxOutputTokens: 4_000, sees: true })
  })
  test('the address says the Runtime, the package, the agent, the area and the roles', () => {
    const path = studioPath({ address: 'https://studio.example.test/', runtime: 'r-1' }, { area: 'try-out', agent: { package: 'post-room', id: 'reads' }, roles: ['main', 'try-b'] })
    expect(path).toBe('https://studio.example.test/try-models?runtime=r-1&package=post-room&agent=reads&area=try-out&models=main%2Ctry-b')
  })
})
