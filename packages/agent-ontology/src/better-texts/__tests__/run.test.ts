/** A whole round with a model of made-up answers: proposals, what happens when the model goes away, taking over, and the measure. */
import { describe, expect, test } from 'bun:test'
import { toolTextsAnswer } from '../../../bench/tool-texts.ts'
import type { DraftModel, DraftModelRequest } from '../../from-sql/model.ts'
import { changeOf, measureTexts, nameFor, proposeTexts, rightOf, textsOf, tooClose, promisesTooMuch, weakIn, withTexts, type CallToName, type TextProposal } from '../index.ts'
import { callsOf, fileWith, GIVES_ID } from './shop.ts'

const calls = await callsOf()
const weak = calls.filter(({ content }) => weakIn(content).length > 0)
const SERVICE = { name: 'Shop API', language: 'en' } as const
/** `answers`: after so many it is away. */
function madeUp({ answers = Infinity, change = (said: any) => said }: { answers?: number; change?: (said: any) => unknown } = {}): DraftModel & { asked: DraftModelRequest[] } {
  const asked: DraftModelRequest[] = []
  return {
    asked,
    async ask(request) {
      const isAway = asked.push(request) > answers
      await Bun.sleep(1)
      if (isAway) throw new Error('away')
      return { text: JSON.stringify(change(toolTextsAnswer(`${request.instructions}\n# What you read\n${request.text}`))), model: 'made-up', usage: { input: 1, output: 1 } }
    },
  }
}
async function round(model: DraftModel, asked: readonly CallToName[] = weak, all = calls, service: { name: string; language: 'en' | 'de' } = SERVICE) {
  const found = new Map<string, TextProposal | null>()
  const run = proposeTexts({ calls: asked, all, service, model, atOnce: 4, save: async (some) => { for (const [key, one] of some) found.set(key, one) } })
  return { found, error: await run.then(() => null, (error: Error) => error.message) }
}
/** The calls with every proposal taken over, and with their new names. */
function taken(found: ReadonlyMap<string, TextProposal | null>, all = calls, language: 'en' | 'de' = 'en') {
  const names = new Map<string, string>()
  const ids = new Set(all.map(({ content }) => content.id))
  for (const { key, kind, content } of all) {
    const title = found.get(key)?.title
    const name = title ? nameFor(title, kind, content.id, ids) : content.id
    ids.add(name)
    names.set(key, name)
  }
  return new Map(all.map(({ key, content }) => {
    const proposal = found.get(key)
    return [key, { id: names.get(key)!, texts: textsOf(proposal ? withTexts(content, changeOf(proposal, language, (one) => names.get(one) ?? null)) : content) }]
  }))
}

describe('a round', () => {
  test('gives each weak call a text, a name, and "not clear" where the file does not say it', async () => {
    const { found, error } = await round(madeUp())
    expect(error).toBeNull()
    expect(found.size).toBe(19)
    const now = taken(found)
    expect(now.get('read/get-ord-st')).toMatchObject({ id: 'read-order-state', texts: { title: 'Read order state', when: 'Take it when somebody asks about the order state.', whenNot: 'Not for returns. Take read-return for it.', words: ['purchase', 'how far', 'show me'] } })
    expect(now.get('read/get-ord-st')!.texts.fields['input.id']).toBe('The number of the order, such as X-100')
    expect(found.get('read/get-dlv-slots')!.fields['input.x1']).toEqual({ text: null, example: null })
    expect(new Set([...now.values()].map(({ id }) => id)).size).toBe(46)
  })

  test('of two versions of the same call each says which one it is', async () => {
    const now = taken((await round(madeUp())).found)
    expect(now.get('read/get-ord-st-v1')!.texts.title).toBe('Read order state of the old system')
    const told = calls.map((call) => ({ ...call, texts: now.get(call.key)!.texts }))
    expect(tooClose(told).filter(({ keys }) => keys.every((key) => key.includes('ord-st')))).toEqual([])
    expect(told.filter((one) => promisesTooMuch(one))).toEqual([])
  })

  test('the model is away in the middle: what came is kept, and the next round asks only about the rest', async () => {
    const first = await round(madeUp({ answers: 2 }))
    expect(first.error).toBe('away')
    expect(first.found.size).toBe(16)
    const rest = weak.filter(({ key }) => !first.found.has(key))
    const second = madeUp()
    expect((await round(second, rest)).found.size).toBe(3)
    expect(second.asked).toHaveLength(1)
  })

  test('a call that an answer leaves out is asked about once more, and then it has none', async () => {
    const model = madeUp({ change: (said) => ({ calls: said.calls.filter((one: { title: string }) => !one.title.includes('order state')) }) })
    const { found } = await round(model)
    expect(found.size).toBe(19)
    expect([...found].filter(([, one]) => one === null).map(([key]) => key).toSorted()).toEqual(['read/get-ord-st', 'read/get-ord-st-v1'])
    expect(model.asked).toHaveLength(4)
  })

  test('an answer in another shape gives nothing and breaks nothing', async () => {
    const { found, error } = await round(madeUp({ change: () => 'Sorry, I cannot do that.' }))
    expect(error).toBeNull()
    expect([...found.values()].every((one) => one === null)).toBe(true)
  })

  test('80 calls in one round', async () => {
    const eighty = await callsOf(fileWith(Object.fromEntries(Array.from({ length: 80 }, (_, index) => [`/v2/ord/{id}/st/k${index}`, { get: GIVES_ID }]))))
    const { found } = await round(madeUp(), eighty, eighty)
    expect(found.size).toBe(80)
  })

  test('a file in German gets German texts', async () => {
    const german = await callsOf(fileWith({ '/rng/{id}': { get: { summary: 'holt rng', ...GIVES_ID } } }))
    const { found } = await round(madeUp(), german, german, { name: 'Belege', language: 'de' })
    expect(taken(found, german, 'de').get(german[0]!.key)).toMatchObject({ id: 'lies-rechnung', texts: { title: 'Lies Rechnung', when: 'Nimm es, wenn jemand nach Rechnung fragt.', words: ['Beleg', 'show me'] } })
  })
})

describe('the measure', () => {
  test('an agent chooses better with the new texts of a weak file: at least 25 points more', async () => {
    const now = taken((await round(madeUp())).found)
    const measured = await measureTexts({ asked: weak, all: calls, service: SERVICE, model: madeUp(), before: ({ content }) => ({ id: content.id, texts: textsOf(content) }), after: ({ key }) => now.get(key)! })
    const { before, after, of } = rightOf(measured!)
    expect(of).toBe(20)
    expect((after - before) / of).toBeGreaterThanOrEqual(0.25)
    expect(after).toBeGreaterThanOrEqual(18)
  })

  test('and never worse when nothing is weak', async () => {
    const good = calls.filter(({ content }) => weakIn(content).length === 0)
    const now = taken((await round(madeUp(), good, good)).found, good)
    const measured = await measureTexts({ asked: good, all: good, service: SERVICE, model: madeUp(), before: ({ content }) => ({ id: content.id, texts: textsOf(content) }), after: ({ key }) => now.get(key)! })
    const { before, after } = rightOf(measured!)
    expect(after).toBeGreaterThanOrEqual(before)
  })

  test('the same questions again ask for no new ones', async () => {
    const texts = ({ content }: CallToName) => ({ id: content.id, texts: textsOf(content) })
    const first = (await measureTexts({ asked: weak, all: calls, service: SERVICE, model: madeUp(), before: texts, after: texts }))!
    const model = madeUp()
    const again = await measureTexts({ asked: weak, all: calls, service: SERVICE, model, before: texts, after: texts, questions: first })
    expect(again).toEqual(first)
    expect(model.asked).toHaveLength(2)
  })

  test('no question, or no choice, is no measure', async () => {
    const texts = ({ content }: CallToName) => ({ id: content.id, texts: textsOf(content) })
    expect(await measureTexts({ asked: weak, all: calls, service: SERVICE, model: madeUp({ change: () => 'no' }), before: texts, after: texts })).toBeNull()
    expect(await measureTexts({ asked: weak, all: calls, service: SERVICE, model: madeUp({ change: (said) => (said.choices ? {} : said) }), before: texts, after: texts })).toBeNull()
  })
})
