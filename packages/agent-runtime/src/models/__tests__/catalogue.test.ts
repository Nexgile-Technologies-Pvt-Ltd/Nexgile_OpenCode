/** Which models a connection leads to, when they end, and what an area knows about them (MDL-4, #2032). */
import { describe, expect, test } from 'bun:test'
import {
  type ConnectionSettings, END_OF_LIFE, endFor, endOfModel, type FactsOfArea, factsOf, listedModel, listedModels, modelChoice, modelFacts, MODEL_END_NOTICE_DAYS, profileOf, stateOfEnd, twiceInFacts, withFacts, type WritingConnection,
} from '../index.ts'
import { END_OF_LIFE_PAGES } from '../end-of-life.ts'

const connection = (one: object): WritingConnection => ({ labels: [], firstAnswerWithin: 60, nextPieceWithin: 60, key: 'none', ...one }) as unknown as WritingConnection
const CLAUDE = connection({ kind: 'anthropic', address: 'https://api.anthropic.com' })
const OPENAI = connection({ kind: 'openai-compatible', address: 'https://api.openai.com/v1' })
const HOUSE = connection({ kind: 'openai-compatible', address: 'http://10.0.0.7/v1' })
const AZURE = connection({ kind: 'azure-openai', address: 'https://made-up.openai.azure.com' })
const AZURE_CLAUDE = connection({ kind: 'azure-openai', api: 'messages', address: 'https://made-up.services.ai.azure.com' })
const VERTEX = connection({ kind: 'google-vertex', project: 'made-up', location: 'europe-west1' })
const bedrock = (region: string) => connection({ kind: 'amazon-bedrock', region })
const MACHINE = { kind: 'on-this-machine', folder: '/made-up', labels: [] } as unknown as ConnectionSettings

describe('the models of a connection', () => {
  test.each([['Anthropic', CLAUDE], ['OpenAI', OPENAI], ['Azure', AZURE], ['Claude in Azure', AZURE_CLAUDE], ['Google Vertex', VERTEX], ['Bedrock', bedrock('eu-central-1')]] as const)('%s: each name once, and with the very price and sizes with which a call counts', async (_, one) => {
    const all = await listedModels(one)
    expect(all.length).toBeGreaterThan(5)
    expect(new Set(all.map(({ model }) => model)).size).toBe(all.length)
    expect(all.map(({ model }) => model)).toEqual(all.map(({ model }) => model).toSorted((a, b) => (a < b ? -1 : 1)))
    for (const { model, title, prices, contextTokens, maxOutputTokens, sees } of all) {
      const listed = await listedModel(one, model)
      expect([model, listed && { prices: listed.prices, contextTokens: listed.contextTokens, maxOutputTokens: listed.maxOutputTokens, sees: listed.sees }]).toEqual([model, { prices, contextTokens, maxOutputTokens, sees }])
      expect(title).not.toBe('')
    }
  })

  test('at an address that nobody knows there are none, and on this machine neither', async () => {
    expect(await listedModels(HOUSE)).toEqual([])
    expect(await listedModels(MACHINE)).toEqual([])
    // an own program in front of Anthropic has its names
    expect((await listedModels(connection({ kind: 'anthropic', address: 'https://models.example.test' }))).map(({ model }) => model)).toContain('claude-opus-5-6')
  })

  test('Bedrock: only what a region can ask', async () => {
    const profiles = async (region: string) => [...new Set((await listedModels(bedrock(region))).map(({ model }) => profileOf(model)))].toSorted()
    const [eu, us] = [await profiles('eu-central-1'), await profiles('us-east-1')]
    expect(eu).toContain('eu')
    expect(eu).toContain('global')
    expect(eu).not.toContain('us')
    expect(us).toContain('us')
    expect(us).not.toContain('eu')
    for (const region of ['eu-central-1', 'us-east-1', 'ap-northeast-1', 'sa-east-1']) expect(await profiles(region)).not.toContain('us-gov')
    expect(profileOf('eu.anthropic.claude-opus-5-6-v1:0')).toBe('eu')
    expect([profileOf('anthropic.claude-3'), profileOf('us.small'), profileOf('claude-opus-5-6')]).toEqual([null, null, null])
  })
})

describe('when a model ends', () => {
  test('each vendor by its own page, and the same name somewhere else on another day or none', () => {
    expect(endOfModel(CLAUDE, 'claude-opus-4-5')).toEqual({ day: '2027-01-22', isFixed: true, instead: 'claude-opus-5-6' })
    expect(endOfModel(AZURE_CLAUDE, 'claude-opus-4-5')).toEqual(endOfModel(CLAUDE, 'claude-opus-4-5'))
    expect(endOfModel(CLAUDE, 'claude-opus-5-6')).toEqual({ day: '2027-12-21', isFixed: false, instead: null })
    // with the region of its profile or without
    expect(endOfModel(bedrock('eu-central-1'), 'eu.meta.llama3-3-70b-instruct-v1:0')).toEqual(endOfModel(bedrock('us-east-1'), 'meta.llama3-3-70b-instruct-v1:0'))
    expect(endOfModel(bedrock('us-east-1'), 'meta.llama3-3-70b-instruct-v1:0')).toMatchObject({ isFixed: true })
    expect([endOfModel(HOUSE, 'claude-opus-4-5'), endOfModel(OPENAI, 'made-up'), endOfModel(MACHINE, 'x'), endOfModel(CLAUDE, 'constructor')]).toEqual([null, null, null, null])
    expect(END_OF_LIFE_PAGES.every((page) => page.startsWith('https://'))).toBe(true)
  })

  test('every day is a day, and none that is fixed was read after it had passed for good', async () => {
    const known = (await Promise.all([CLAUDE, OPENAI, AZURE, VERTEX, bedrock('us-east-1')].map(async (one) => (await listedModels(one)).flatMap(({ model }) => endOfModel(one, model) ?? [])))).flat()
    expect(known.length).toBeGreaterThan(40)
    for (const { day } of known) expect(new Date(day).toISOString().slice(0, 10)).toBe(day)
    expect(new Date(END_OF_LIFE.day).toISOString().slice(0, 10)).toBe(END_OF_LIFE.day)
  })

  test('over, soon and later, by the day of the area', () => {
    const ends = (day: string, isFixed = true) => ({ day, isFixed, instead: null })
    expect(MODEL_END_NOTICE_DAYS).toBe(90)
    expect(stateOfEnd(ends('2027-03-28'), '2026-12-28')).toBe('soon')
    expect(stateOfEnd(ends('2027-03-29'), '2026-12-28')).toBe('later')
    expect([stateOfEnd(ends('2026-12-28'), '2026-12-28'), stateOfEnd(ends('2026-12-27'), '2026-12-28')]).toEqual(['soon', 'over'])
    // a promise until a day says nothing after it, and warns nobody before
    expect([stateOfEnd(ends('2026-12-29', false), '2026-12-28'), stateOfEnd(ends('2026-12-27', false), '2026-12-28'), stateOfEnd(null, '2026-12-28')]).toEqual(['later', null, null])
  })
})

describe('what an area knows', () => {
  const facts = (one: object) => modelFacts.parse({ connection: 'house', model: 'large', ...one })
  const FACTS: FactsOfArea = { large: facts({ prices: { input: '1', output: '2' }, contextTokens: 32_000, sees: true, tools: true }), 'claude-old': facts({ connection: 'claude', model: 'claude-opus-4-5', ends: '2027-06-30', instead: 'claude-opus-5-6' }) }
  const choice = (one: object) => modelChoice.parse({ connection: 'house', model: 'large', ...one })

  test('fills what a role does not say, in each place of it, and nothing else', () => {
    const own = { input: '7', output: '8' }
    const choices = {
      main: choice({ prices: own, next: [{ connection: 'house', model: 'other' }, { connection: 'claude', model: 'large' }] }), plain: choice({ temperature: 0.2, sees: false }),
      levels: choice({ model: 'other', next: [{ connection: 'house', model: 'large' }], levels: { on: true, easy: { connection: 'house', model: 'large' }, hard: { connection: 'house', model: 'large', prices: own }, decides: { connection: 'house', model: 'large' } } }),
    }
    const filled = withFacts(choices, FACTS)
    expect(filled.main).toMatchObject({ prices: { input: '7' }, contextTokens: 32_000, sees: true })
    expect(filled.main!.next).toEqual(choices.main.next)
    expect(filled.plain).toMatchObject({ prices: { input: '1', output: '2' }, contextTokens: 32_000, sees: false, temperature: 0.2 })
    const { next, levels } = filled.levels!
    expect([next![0]!.prices?.input, levels!.easy.prices?.input, levels!.hard!.prices?.input, levels!.decides!.prices?.input, filled.levels!.prices]).toEqual(['1', '1', '7', '1', undefined])
    // what only the catalogue shows goes into no role
    for (const one of [filled.main!, next![0]!]) expect(Object.keys(one)).not.toContain('tools')
    expect(choices.plain.prices).toBeUndefined()
    expect(withFacts(choices, {})).toBe(choices)
  })

  test('the area knows better than the vendor when a model ends, and what to take in its place', () => {
    expect(endFor(CLAUDE, { connection: 'claude', model: 'claude-opus-4-5' }, FACTS)).toEqual({ day: '2027-06-30', isFixed: true, instead: 'claude-opus-5-6', from: 'settings' })
    expect(endFor(CLAUDE, { connection: 'claude', model: 'claude-opus-4-5' }, {})).toMatchObject({ day: '2027-01-22', from: 'list' })
    // a deployment is known by the name of its model, and what the area says about the deployment counts
    const instead = { mine: facts({ connection: 'azure', model: 'our-one', instead: 'our-next' }) }
    expect(endFor(AZURE_CLAUDE, { connection: 'azure', model: 'our-one', knownAs: 'claude-opus-4-5' }, instead)).toEqual({ day: '2027-01-22', isFixed: true, instead: 'our-next', from: 'list' })
    expect(endFor(HOUSE, { connection: 'house', model: 'large' }, FACTS)).toBeNull()
    // somebody has taken the name that stays in place of the one that moves on: it ends earlier, and a name without a day of its own ends with the other one
    const openai = { ...HOUSE, kind: 'openai-compatible', address: 'https://api.openai.com/v1' } as typeof HOUSE
    const ends = (model: string, knownAs?: string) => endFor(openai, { connection: 'openai', model, ...(knownAs && { knownAs }) }, {})?.day
    expect([ends('gpt-4o'), ends('gpt-4o-2024-05-13', 'gpt-4o'), ends('gpt-4o-2024-11-20', 'gpt-4o'), ends('gpt-4o-2026-01-01', 'gpt-4o')]).toEqual(['2027-01-14', '2026-10-23', '2027-01-14', '2027-01-14'])
  })

  test('one entry for each model, and each says something', () => {
    expect(factsOf(FACTS, { connection: 'house', model: 'large' })).toBe(FACTS.large)
    expect(factsOf(FACTS, { connection: 'claude', model: 'large' })).toBeUndefined()
    expect(twiceInFacts(FACTS)).toEqual([])
    expect(twiceInFacts({ ...FACTS, again: facts({ sees: false }) })).toEqual([{ key: 'again', other: 'large' }])
    const problem = (value: object) => modelFacts.safeParse({ connection: 'house', model: 'large', ...value }).error?.issues[0]?.message ?? 'fine'
    expect(problem({})).toContain('says nothing about the model')
    expect(problem({ ends: '2027-02-30' })).toContain('2027-01-22')
    expect([problem({ tools: false }), problem({ ends: '2028-02-29' }), problem({ contextTokens: 1_000 })]).toEqual(['fine', 'fine', 'fine'])
    expect(problem({ contextTokens: 0 })).not.toBe('fine')
    expect(problem({ prices: { input: '1' } })).not.toBe('fine')
  })
})
