/** The role of the model that makes pictures (FIL-6): what may stand in the settings, and that nothing asks this model for words. */
import { describe, expect, test } from 'bun:test'
import { createModelClient, digestOfTest, localSecrets, type ModelClientParts, type ModelNotice, readModelSettings } from '../index.ts'
import { makesPictures, writesTexts } from '../settings.ts'
import { testedAs } from '../test-of.ts'
import { quickClock, request } from './setup.ts'

const key = { env: 'KEY' }
const connections = {
  openai: { kind: 'openai-compatible', address: 'https://models.example.test/v1', key }, google: { kind: 'google-vertex', project: 'made-up', location: 'europe-west4', access: 'machine' },
  claude: { kind: 'anthropic', key }, azure: { kind: 'azure-openai', address: 'https://made-up.openai.azure.com', key }, bedrock: { kind: 'amazon-bedrock', region: 'eu-central-1', access: 'machine' },
  here: { kind: 'on-this-machine', folder: '/app/models/granite' },
}
const read = (areas: object) => readModelSettings({ connections, areas })
const problems = (picture: object, role = 'picture'): string[] => {
  const reading = read({ finance: { [role]: { connection: 'openai', model: 'made-up-image-1', pictures: { price: '0.07' }, ...picture } } })
  return reading.ok ? [] : reading.problems.map(({ field, message }) => `${field}: ${message}`)
}
const AT = 'models.areas.finance.picture'

describe('the settings of the role', () => {
  test('name a model of OpenAI, of a server like it, or of Google, and what one picture costs', () => {
    const reading = read({ finance: { picture: { connection: 'openai', model: 'made-up-image-1', pictures: { price: '0.07', quality: 'medium' } } }, sales: { picture: { connection: 'google', model: 'gemini-3.1-flash-image', pictures: { price: '0', mostAtOnce: 2 } } } })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    expect([reading.settings.areas.finance!.picture!.pictures, reading.settings.areas.sales!.picture!.pictures]).toEqual([{ price: '0.07', quality: 'medium', mostAtOnce: 4 }, { price: '0', mostAtOnce: 2 }])
  })

  test('say what is wrong at the field where it is wrong', () => {
    expect(problems({ pictures: {} })[0]).toStartWith(`${AT}.pictures.price: `)
    for (const price of [0.07, '0,07', '-1', '']) expect(problems({ pictures: { price } })[0]).toStartWith(`${AT}.pictures.price: `)
    for (const mostAtOnce of [0, 5, 1.5]) expect(problems({ pictures: { price: '1', mostAtOnce } })[0]).toStartWith(`${AT}.pictures.mostAtOnce: `)
    expect(problems({ pictures: { price: '1', quality: 'best' } })[0]).toStartWith(`${AT}.pictures.quality: `)
    expect(problems({ connection: 'google', model: 'gemini-3.1-flash-image', pictures: { price: '1', quality: 'high' } })).toEqual([`${AT}.pictures.quality: is for the models of OpenAI. Those of Google have none`])
    for (const connection of ['claude', 'azure', 'bedrock', 'here']) expect(problems({ connection })[0]).toStartWith(`${AT}.connection: has no model that makes pictures.`)
    expect(problems({ connection: 'google', model: 'publishers/mistralai/models/mistral-large' })[0]).toStartWith(`${AT}.model: `)
    expect(problems({ connection: 'nobody' })).toEqual([`${AT}.connection: there is no connection "nobody"`])
    for (const more of [{ temperature: 0.5 }, { topP: 0.5 }, { dimensions: 256 }, { sees: true }, { maxOutputTokens: 100 }, { contextTokens: 100_000 }, { thinking: 'low' }, { next: [{ connection: 'claude', model: 'm' }] }]) {
      expect(problems(more)).toEqual([`${AT}.${Object.keys(more)[0]}: is for models that write texts, and this one makes pictures`])
    }
    expect(problems({ prices: { input: '1', output: '2' } })).toEqual([`${AT}.prices: is for tokens. What one picture costs stands in "pictures", as "price"`])
    expect(problems({}, 'main')).toEqual(['models.areas.finance.main.pictures: is for the role "picture" alone'])
  })

  test('of before go on: a role that somebody has called "picture" and that writes texts', () => {
    const reading = read({ finance: { picture: { connection: 'claude', model: 'm' } } })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    const old = reading.settings.areas.finance!.picture!
    expect([makesPictures('picture', old), writesTexts('picture', old), testedAs('picture', old)]).toEqual([false, true, 'writes'])
    const pictures = { pictures: { price: '1', mostAtOnce: 4 } }
    expect([makesPictures('picture', pictures), writesTexts('picture', pictures), testedAs('picture', pictures)]).toEqual([true, false, 'pictures'])
    expect([makesPictures('picture', null), writesTexts('embedding', null), writesTexts('search-sorting', null), writesTexts('main', null)]).toEqual([false, false, false, true])
  })
})

test('a test of the model holds for its quality, and not for its price', () => {
  const connection = { kind: 'openai-compatible', address: 'https://models.example.test/v1', key } as Parameters<typeof digestOfTest>[0]
  const of = (pictures: object, as: Parameters<typeof digestOfTest>[2] = 'pictures') => digestOfTest(connection, { model: 'm', thinking: 'off', pictures: { price: '1', mostAtOnce: 4, ...pictures } }, as)
  expect(of({ price: '2', mostAtOnce: 1 })).toBe(of({}))
  expect(new Set([of({}), of({ quality: 'low' }), of({ quality: 'high' }), of({}, 'writes')]).size).toBe(4)
})

test('an agent whose model makes pictures gets no answer, and the provider is never asked for one', async () => {
  const reading = read({ finance: { picture: { connection: 'openai', model: 'made-up-image-1', pictures: { price: '0.07' } } } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  const [asked, notices]: [string[], ModelNotice[]] = [[], []]
  const network = { fetch: async (input: string | URL | Request) => (asked.push(String(input)), new Response('{}')), secrets: [] } as unknown as ModelClientParts['network']
  const client = createModelClient({ settings: () => reading.settings, secrets: localSecrets({ KEY: 'x' }), network, clock: quickClock(), tell: async (notice: ModelNotice) => void notices.push(notice), stops: { covering: async () => null } } as unknown as ModelClientParts)
  const answer = await client.call(request({ role: 'picture' }))
  expect(answer).toMatchObject({ kind: 'failed', message: expect.stringContaining('makes pictures') })
  expect(asked).toEqual([])
})
