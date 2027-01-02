/** The page that adds a maker of models (BLD-1): what the form sends, what the rules of the organisation say before a key is typed, and which model is asked first. */
import { describe, expect, test } from 'bun:test'
import { groupsOf, MAKER_IDS, makerOf } from '@nexgile/agent-spec/model-makers'
import { valueOf } from '../../provider.ts'
import {
  addressAt, begin, CARDS, cardOf, draftFor, firstToTest, forbiddenAt, foundIn, isForbidden, keyParts, type ModelOfMaker, mostlyFrom, nameFor, placeNow, resultOf, savedAs, typedModel, valuesFor,
} from '../makers.ts'

const NOW = { cacheRead: '0', cacheWrite: '0' }
const model = (name: string, more: Partial<ModelOfMaker> = {}): ModelOfMaker => ({ ...typedModel(name), isKnown: true, tools: true, ...more })
const price = (input: string, output: string, day = '2026-12-31', page = 'https://example.com/prices') => ({ input, output, source: { day, page } })

describe('the cards', () => {
  test('have each maker once, in the order of the page', () => {
    expect(CARDS.flatMap(({ makers }) => makers).toSorted()).toEqual([...MAKER_IDS].toSorted())
    expect(CARDS).toHaveLength(8)
    expect(cardOf('mistral').makers).toEqual(['openai', 'mistral', 'cohere'])
  })
})

describe('the form', () => {
  test('sends nothing but the maker and where the key is, as long as the address is the usual one', () => {
    for (const maker of MAKER_IDS) {
      const { kind } = makerOf(maker)
      expect(valueOf(draftFor(maker, begin(maker)))).toEqual(kind === 'google-gemini' ? { kind, key: 'stored' } : { kind, maker, key: 'stored' })
    }
  })

  test('knows at which of its places an address is', () => {
    expect(placeNow('openai', { address: 'https://eu.api.openai.com/v1/' })).toBe('eu')
    expect(placeNow('openai', { address: 'https://proxy.example.com/v1' })).toBeNull()
    expect(placeNow('nvidia-nim', { address: 'http://nim.example.com:8000/v1' })).toBe('own')
    expect(placeNow('hugging-face', { address: '' })).toBe('own')
    expect(placeNow('groq', { address: '' })).toBeNull()
    for (const maker of MAKER_IDS) for (const { id } of makerOf(maker).addresses) expect([maker, placeNow(maker, { address: addressAt(maker, id) })]).toEqual([maker, id])
  })

  test('asks for no key only where a server of one\'s own needs none', () => {
    const own = draftFor('nvidia-nim', { ...begin('nvidia-nim'), address: 'http://nim.example.com:8000/v1', hasNoKey: true })
    expect([keyParts(own), valueOf(own)]).toEqual([[], { kind: 'openai-compatible', maker: 'nvidia-nim', address: 'http://nim.example.com:8000/v1', key: 'none' }])
    // back at the maker, the tick that is not on the page any more says nothing
    expect(keyParts(draftFor('nvidia-nim', { ...begin('nvidia-nim'), hasNoKey: true }))).toEqual(['key'])
  })

  test('proposes a name that is free', () => {
    expect([nameFor('groq', []), nameFor('groq', ['groq']), nameFor('groq', ['groq', 'groq-2', 'groq-4'])]).toEqual(['groq', 'groq-2', 'groq-3'])
  })
})

describe('the rules of the organisation', () => {
  const at = (maker: (typeof MAKER_IDS)[number], address: string | null, rules: Parameters<typeof forbiddenAt>[0]) => forbiddenAt(rules, draftFor(maker, { ...begin(maker), ...(address !== null && { address }) }), maker)
  const RULES = { labels: [], notFrom: [], notIn: [] }

  test('are said before there is a key: for a maker, for a place, and for an address that nobody knows', () => {
    expect(at('groq', null, null)).toBeNull()
    expect(at('groq', null, { ...RULES, notFrom: ['groq'] })).toEqual({ labels: [], makers: ['groq'], places: [] })
    expect(at('deepseek', null, { ...RULES, notIn: ['china'] })).toEqual({ labels: [], makers: [], places: ['china'] })
    expect(at('xai', null, { ...RULES, notIn: ['others'] })).toEqual({ labels: [], makers: [], places: ['others'] })
    expect(at('xai', addressAt('xai', 'us'), { ...RULES, notIn: ['others'] })).toBeNull()
    expect(at('nvidia-nim', '', { ...RULES, notIn: ['unknown'] })).toEqual({ labels: [], makers: [], places: ['unknown'] })
    // the host says whose it is, whatever card somebody has chosen
    expect(at('openai', 'https://api.groq.com/openai/v1', { ...RULES, notFrom: ['groq'] })).toMatchObject({ makers: ['groq'] })
    expect(at('google-gemini', null, { ...RULES, notFrom: ['google-gemini'] })).toMatchObject({ makers: ['google-gemini'] })
  })

  test('a label of the rules comes only from the settings file, so no address helps', () => {
    expect(at('mistral', null, { ...RULES, labels: ['eu'] })).toEqual({ labels: ['eu'], makers: [], places: [] })
  })

  test('a card is closed when none of the addresses is allowed', () => {
    expect([isForbidden({ ...RULES, notIn: ['others'] }, 'xai'), isForbidden({ ...RULES, notIn: ['others', 'us'] }, 'xai'), isForbidden({ ...RULES, notFrom: ['xai'] }, 'xai')]).toEqual([false, true, true])
  })
})

describe('the models', () => {
  test('the cheapest one that calls tools is asked for all of them', () => {
    const all = [
      model('dear', { price: price('3.00', '9.00') }), model('cheap', { price: price('0.05', '0.10') }), model('no tools', { tools: false, price: price('0.01', '0.01') }),
      model('ended', { ends: '2026-12-30', price: price('0.01', '0.01') }), model('forbidden', { notAllowed: { labels: [], makers: [], places: [] }, price: price('0.01', '0.01') }), typedModel('unknown'),
    ]
    expect(firstToTest(all, '2026-12-31')?.model).toBe('cheap')
    expect(firstToTest(all.slice(2), '2026-12-31')?.model).toBe('no tools')
    expect(firstToTest([typedModel('unknown')], '2026-12-31')?.model).toBe('unknown')
    expect(firstToTest([], '2026-12-31')).toBeNull()
  })

  test('a role gets what this Runtime does not know by itself, and the price of today where it is another one', () => {
    expect(valuesFor(model('known', { price: price('1', '2'), reads: 1000, pictures: true }))).toEqual({})
    expect(valuesFor(model('known', { price: price('1', '2'), now: { input: '2', output: '4', ...NOW, above: [] } }))).toEqual({ prices: { input: '2', output: '4', ...NOW } })
    expect(valuesFor({ ...typedModel('new'), reads: 8192, answers: 2048, pictures: false, now: { input: '2', output: '4', ...NOW, above: [{ inputTokens: 200_000, input: '4', output: '8', ...NOW }] } })).toEqual({
      prices: { input: '2', output: '4', ...NOW, above: [{ inputTokens: 200_000, input: '4', output: '8', ...NOW }] }, contextTokens: 8192, maxOutputTokens: 2048, sees: { pictures: false },
    } as never)
  })

  test('are found by every word, and a name with a slash or with <b> is a name like others', () => {
    const all = [model('openai/gpt-oss-120b', { title: 'GPT OSS' }), model('<b>größe</b> 😀'), model('llama-8b')]
    expect(foundIn(all, ' OSS 120 ').map((one) => one.model)).toEqual(['openai/gpt-oss-120b'])
    for (const search of ['<b>GRÖßE', '<b>GRÖSSE', '<b>grosse', '<b>gro\u0308ße']) expect(foundIn(all, search).map((one) => one.model)).toEqual(['<b>größe</b> 😀'])
    expect(foundIn(all, '<b>große<').map((one) => one.model)).toEqual(['<b>größe</b> 😀'])
    expect(foundIn(all, '<b>große>')).toEqual([])
    expect(foundIn(all, '')).toHaveLength(3)
  })

  test('the day of the list is that of most prices', () => {
    expect(mostlyFrom([model('a', { price: price('1', '2') }), model('b', { price: price('1', '2', '2026-01-01') }), model('c', { price: price('1', '2') }), typedModel('d')])).toEqual({ day: '2026-12-31', page: 'https://example.com/prices' })
    expect(mostlyFrom([typedModel('d')])).toBeNull()
  })

  test('what a test has not found is named', () => {
    expect(resultOf([{ question: 'answers', state: 'yes' }, { question: 'shape', state: 'no' }, { question: 'picture', state: 'not_tested' }])).toEqual({ good: 1, count: 3, missing: ['shape', 'picture'] })
  })

  test('what the maker can stands together where the answer is the same', () => {
    expect(groupsOf({ tools: 'yes', pictures: 'some', pieces: 'yes' })).toEqual([{ can: 'yes', what: ['tools', 'pieces'] }, { can: 'some', what: ['pictures'] }])
  })
})

test('after an answer got lost, the page knows its own change by the person and the reason', () => {
  const by = { id: 'person:ada', name: 'Ada' }
  const known = { connections: [{ name: 'groq', change: { by, reason: 'why', number: 1, at: '' } }], newOnes: [{ name: 'xai', by, reason: 'why', at: '' }] } as never
  expect([savedAs(known, 'groq', 'person:ada', 'why'), savedAs(known, 'xai', 'person:ada', 'why'), savedAs(known, 'groq', 'person:bob', 'why'), savedAs(known, 'groq', 'person:ada', 'other')]).toEqual(['changed', 'waits', null, null])
})
