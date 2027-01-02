/** USE-10 (#2474): the chat without a workspace hands a question about the data of the organisation over to Ask, and offers that only to somebody who may have the answer. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { type AskWorld, askWorld } from './ask-world.ts'

const TOOL = 'ask_company_data'
let w: AskWorld
let colleague: Person

beforeAll(async () => {
  w = await askWorld()
  colleague = await w.w.signIn('colleague@a.test')
  await addMember(w.w, w.A, colleague, 'editor')
  await w.flag('cloud.cowork.direct', true)
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(() => { w.model.reset(); w.w.clock.now += 61_000 })

const say = async (message: string, more: object = { data: true }, who: Person = w.P.editor) => {
  const { status, text } = await w.app.call(who, 'POST', `/api/v1/orgs/${w.A}/ai/cowork`, { message, turns: [], ...more })
  expect(status, text).toBe(200)
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>)
}

test('a question about their data is handed over: the chat says so, and nothing that the model wrote beside it counts as an answer', async () => {
  w.model.reset(() => ({ calls: [[TOOL, {}]] }))
  expect((await say('How many customers do we have?')).at(-1)).toEqual({ done: true, scope: null, data: true })
  const [asked] = w.model.asked
  expect(asked!.tools).toEqual(['request_execution', TOOL])
  // what it is told has no name of a source and no table
  expect(JSON.stringify(asked)).not.toMatch(/shop|Customers and orders|sales\./)
})

test('what the map answered before stands in the history as what it was: the model handed it over, and the app said the number', async () => {
  const card = { question: 'How many customers do we have?', answer: '**212 customers**\n\nshop · Checked number', byMap: true }
  w.model.reset(() => ({ text: 'You are welcome.' }))
  await say('Thank you', { data: true, turns: [card, { question: 'Hello', answer: 'Hello there' }] })
  const { talk } = w.model.asked[0]!
  // no model finds the card among its own words, so none writes the next one
  expect(talk.filter((one) => one.startsWith('assistant: ')).join('\n')).not.toMatch(/212|Checked number/)
  expect(w.told(w.model.asked[0])).toContain('212 customers')
  expect(talk).toHaveLength(7)
  // where nothing can be asked, no tool is named, and the model reads that nobody counted anything else
  await say('And in France?', { turns: [card] })
  const without = w.model.asked[1]!
  expect(JSON.stringify(without)).not.toContain(TOOL)
  expect(without.talk.filter((one) => one.startsWith('assistant: ')).join('\n')).not.toMatch(/212|Checked number/)
  expect(without.talk.find((one) => one.startsWith('user: '))).toMatch(/How many customers do we have\?[^]*You cannot ask them, and nobody counted any other number[^]*212 customers/)
})

test('the same words again go to the map again, and no model is asked whether the card of before is enough', async () => {
  const card = { question: 'How many customers do we have?', answer: 'The app answered this with a card.', byMap: true }
  const turns = [card, { question: 'Thank you', answer: 'You are welcome.' }]
  w.model.reset(() => ({ text: 'The answer stands on the card of before.' }))
  for (const again of [card.question, '  how many CUSTOMERS do we have ']) expect(await say(again, { data: true, turns })).toEqual([{ done: true, scope: null, data: true }])
  expect(w.model.asked).toHaveLength(0)
  // other words, words that the map did not answer, and whoever cannot have a card: the model answers
  await say('How many customers did we have?', { data: true, turns })
  await say('Thank you', { data: true, turns })
  expect((await say(card.question, { turns })).at(-1)).toEqual({ done: true, scope: null })
  expect(w.model.asked).toHaveLength(3)
})

test('any other message is answered as before', async () => {
  w.model.reset(() => ({ text: 'Hello.' }))
  expect((await say('Hello')).at(-1)).toEqual({ done: true, scope: null })
  w.model.reset(() => ({ calls: [['request_execution', { scope: 'personal' }]] }))
  expect((await say('Run this')).at(-1)).toEqual({ done: true, scope: 'personal' })
})

test('it is offered to nobody who cannot have it: a browser that shows no card, a person without a source, a switch that is off', async () => {
  w.model.reset(() => ({ text: 'I cannot see that.' }))
  const offered = async (...args: Parameters<typeof say>) => { await say(...args); return w.model.asked.at(-1)!.tools.includes(TOOL) }
  expect(await offered('How many customers?')).toBe(true)
  expect(await offered('How many customers?', {})).toBe(false)
  await w.x.change(w.sales.id, { audience: { of: 'people', people: [w.P.editor.userId] } } as never)
  expect([await offered('How many customers?', undefined, colleague), await offered('How many customers?')]).toEqual([false, true])
  for (const flag of ['cloud.company_map', 'cloud.data_agent']) {
    await w.flag(flag, false)
    expect(await offered('How many customers?')).toBe(false)
    await w.flag(flag, true)
  }
  // a model that names the tool all the same is not believed
  w.model.reset(() => ({ calls: [[TOOL, {}]] }))
  expect((await say('How many customers?', {})).at(-1)).toMatchObject({ error: 'provider' })
})
