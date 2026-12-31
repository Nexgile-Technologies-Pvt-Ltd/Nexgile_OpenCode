/** Which model reads a text with a class (GRD-3): the first of the area that may, and none in place of one that may not. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, OfTexts } from '../../contracts/index.ts'
import { type MadeUpVendors, startVendors } from '../../testing/vendors.ts'
import { type ModelSettings, statesInMemory } from '../index.ts'
import { makeClient, PRICES, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => void (vendors = await startVendors()))
afterAll(() => vendors.close())
beforeEach(() => {
  vendors.reset()
  vendors.plan(...Array.from({ length: 20 }, () => ({ kind: 'text' as const, text: ['Hello.'] })))
})

const far = { connection: 'chat', model: 'made-up-far', prices: PRICES }
const near = { connection: 'near', model: 'made-up-near', prices: PRICES }
const own = { connection: 'own', model: 'made-up-own', prices: PRICES }
const settingsWith = (roles: Record<string, Record<string, unknown>>): ModelSettings => {
  const address = { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: 'none' }
  return settingsOf(vendors, { 'uses-far': { connection: 'chat', model: 'x' }, 'uses-near': { connection: 'near', model: 'x' }, 'uses-own': { connection: 'own', model: 'x' }, ...roles }, { near: { ...address, labels: ['australia'] }, own: address })
}
/** What the rules say of a run: which connections may have its texts. A run that is not here is open to all. */
let mayHave: Record<string, string[]> = {}
let asked: Array<{ of: OfTexts; name: string }> = []
beforeEach(() => ((mayHave = {}), void (asked = [])))
const classes = {
  isOn: (area: string) => area === 'finance',
  whyNoModel: async (_area: string, of: OfTexts, { name }: { name: string }) => {
    asked.push({ of, name })
    // what nobody says anything about counts as the highest class
    const allowed = of.runId === undefined ? ['own'] : mayHave[of.runId]
    return allowed === undefined || allowed.includes(name) ? null : 'The case has the class PROTECTED.'
  },
}
const clientOf = (roles: Record<string, Record<string, unknown>>, more: object = {}) => makeClient(vendors, settingsWith(roles), { classes, reserveTested: async () => true, levelsTested: async () => true, states: statesInMemory(() => true), ...more })
const models = () => vendors.seen.map(({ body }) => String(body.model).replace('made-up-', ''))
const problem = (answer: ModelAnswer) => (answer.kind === 'failed' ? [answer.code, answer.message] : answer.kind)

describe('the model of the role may not read it', () => {
  test('the first one of its list that may answers, and the others get nothing', async () => {
    const { client } = clientOf({ main: { ...far, next: [near, own] } })
    mayHave = { closed: ['own'], half: ['own', 'near'] }
    for (const [runId, by] of [['open', 'far'], ['closed', 'own'], ['half', 'near']] as const) {
      vendors.reset()
      vendors.plan({ kind: 'text', text: ['Hello.'] })
      expect((await client.call(request({ runId }))).kind).toBe('answer')
      expect([runId, ...models()]).toEqual([runId, by])
    }
  })

  test('without a list the reserve of the area answers, when it may and its tests are good', async () => {
    mayHave = { closed: ['own'] }
    expect((await clientOf({ main: far, reserve: own }).client.call(request({ runId: 'closed' }))).kind).toBe('answer')
    expect(models()).toEqual(['own'])
    const [near_, untested] = [clientOf({ main: far, reserve: near }), clientOf({ main: far, reserve: own }, { reserveTested: async () => false })]
    for (const { client } of [near_, untested]) expect(problem(await client.call(request({ runId: 'closed' })))).toEqual(['not_for_agent', expect.stringContaining('The case has the class PROTECTED.')])
    expect(models()).toEqual(['own'])
  })

  test('nobody may: nothing leaves, and whoever runs the area hears why', async () => {
    const { client, notices } = clientOf({ main: { ...far, next: [near] }, reserve: own })
    mayHave = { closed: [] }
    expect(problem(await client.call(request({ runId: 'closed' })))).toEqual(['not_for_agent', expect.stringContaining('The case has the class PROTECTED.')])
    expect(vendors.seen).toEqual([])
    expect(notices.map(({ code }) => code)).toContain('not_for_agent')
  })

  test('nothing steps in for the model of a level: whoever asked it goes back to the role', async () => {
    const { client } = clientOf({ main: { ...own, levels: { easy: far, hard: near } }, reserve: near })
    mayHave = { closed: ['own'] }
    for (const level of ['easy', 'hard'] as const) expect(problem(await client.call(request({ runId: 'closed', level })))).toEqual(['not_for_agent', expect.stringContaining('PROTECTED')])
    expect(models()).toEqual([])
    expect((await client.call(request({ runId: 'closed' }))).kind).toBe('answer')
    expect(models()).toEqual(['own'])
  })
})

test('the next one of the list steps in for one that is away only when it may read the text', async () => {
  const { client } = clientOf({ main: { ...own, next: [far, near] } })
  mayHave = { closed: ['own', 'near'] }
  vendors.reset()
  vendors.plan(...Array.from({ length: 20 }, () => ({ body }: { body: { model?: unknown } }) => (body.model === 'made-up-own' ? { kind: 'error' as const, status: 503 } : { kind: 'text' as const, text: ['Hello.'] })))
  expect((await client.call(request({ runId: 'closed' }))).kind).toBe('answer')
  expect(new Set(models())).toEqual(new Set(['own', 'near']))
})

test('whose text it is goes along, it is asked anew before each request, and a request that says nothing is held back', async () => {
  const { client } = clientOf({ main: far })
  expect((await client.call(request({ runId: 'letter' }))).kind).toBe('answer')
  // the class of the case goes up between two requests
  mayHave = { letter: ['own'] }
  expect(problem(await client.call(request({ runId: 'letter' })))[0]).toBe('not_for_agent')
  expect(problem(await client.call(request()))[0]).toBe('not_for_agent')
  asked = []
  await client.call(request({ textsOf: ['case-1', 'case-2'], ofClass: 'secret' }))
  expect(asked[0]!.of).toEqual({ textsOf: ['case-1', 'case-2'], ofClass: 'secret' })
  expect(models()).toEqual(['far'])
})
