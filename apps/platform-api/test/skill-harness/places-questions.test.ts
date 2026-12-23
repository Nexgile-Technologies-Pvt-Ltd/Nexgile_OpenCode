/**
 * RPL-7 in the skill harness: what somebody in one country can do today, while an old and a new system run side by side.
 * The feature documents say what the new system does. For France, where the feature is not live, that is the wrong answer:
 * the old system's rule is the right one; for Germany it is the new one.
 *
 * The model is a script that reads the tool's answer the way a model does (the rules of the side that counts), so this
 * shows that one call with the place and the words of the question has everything the answer needs and nothing that misleads,
 * that the prompt tells the agent to make it, and that `saysRightRule` finds an answer with the other system's rule.
 * Whether a real model keeps to it is not shown here.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { fixtureId, loadSkillFixture } from './fixtures.ts'
import { ALL_ON, newSkillProjectStore, refusedCalls, startSkillChat, type SkillModel, type SkillPlaces } from './harness.ts'

const checkout = loadSkillFixture('greenfield-checkout')
const PLACES: SkillPlaces = {
  word: 'countries',
  places: ['France', 'Germany', 'Spain'].map((name) => ({ id: fixtureId('place', name), name })),
  features: [
    {
      name: 'pay-by-invoice',
      title: 'Pay by invoice',
      rules: [{ ref: 'REQ-INV-001', text: 'A customer pays an invoice within 14 days, in the app.' }],
      old: [{ name: 'Invoices', system: 'Old shop', rules: [{ ref: 'INV-7', text: 'A customer pays an invoice within 30 days, by bank transfer.' }] }],
      states: { Germany: { state: 'live', since: '2026-12-01' }, Spain: { state: 'pilot', since: '2026-12-10' } },
    },
    { name: 'gift-cards', title: 'Gift cards', rules: [{ ref: 'REQ-GIFT-001', text: 'A customer pays with a gift card.' }], old: [], states: { Germany: { state: 'live', since: '2026-12-01' } } },
  ],
}

const answerOf = (result: unknown) => SPECS_MCP_TOOLS.list_live_features.output.parse(result)
type Out = ReturnType<typeof answerOf>
const say = (out: Out): string => {
  const f = out.features[0]
  if (!f) return 'Nothing here has these words.'
  if (f.counts === 'none') return `${f.title} is not live in ${out.place!.name}, and no old system has it.`
  const sides = [...(f.now ? [`the new system: ${f.now.rules!.map((r) => r.text).join(' ')}`] : []), ...f.old.map((o) => `the old system (${o.system}): ${o.rules!.map((r) => r.text).join(' ')}`)]
  return `In ${out.place!.name} today, ${sides.join(' For others, ')}`
}
const ask = (question: string, place: string | undefined, query?: string): [string, SkillModel] => [
  question,
  (view) => (view.step === 0 ? { calls: [{ name: 'list_live_features', arguments: { project: checkout.key, ...(place ? { place } : {}), ...(query ? { query } : {}) } }] } : { text: say(answerOf(view.calls[0]!.result)) }),
]
const chatWith = (places: SkillPlaces | undefined = PLACES, switches = ALL_ON) => startSkillChat({ fixture: checkout, store: { ...newSkillProjectStore(), places }, switches })

/** What an answer says of the two rules, and whether it names the system the rule is from. */
const saysRightRule = (answer: string) => ({ old: /30 days/.test(answer), new: /14 days/.test(answer), names: [...answer.matchAll(/the (old|new) system/g)].map((m) => m[1]) })

describe('what a customer can do today in one country', () => {
  test('in France it is the rule of the old system, in Germany the new one, in Spain both', async () => {
    const chat = chatWith()
    await chat.ask(...ask('How long does a customer in France have to pay an invoice?', 'France', 'invoice'))
    await chat.ask(...ask('And a customer in Germany?', 'germany', 'invoice'))
    await chat.ask(...ask('And in Spain?', 'Spain', 'invoice'))
    expect(refusedCalls(chat.turns)).toEqual([])
    expect(chat.turns.map((turn) => saysRightRule(turn.answer))).toEqual([
      { old: true, new: false, names: ['old'] },
      { old: false, new: true, names: ['new'] },
      { old: true, new: true, names: ['new', 'old'] },
    ])
    // the rule that does not count there is not in what the agent read, so it cannot mix them up
    expect(JSON.stringify(chat.turns[0]!.calls[0]!.result)).not.toContain('14 days')
    expect(JSON.stringify(chat.turns[1]!.calls[0]!.result)).not.toContain('30 days')
    for (const words of ['What can a customer in France do today?', 'call it with that place before you answer', 'wrong for a place where the feature is not live']) expect(chat.turns[0]!.prompt).toContain(words)
  })

  test('an answer from the feature document alone is found', () => {
    expect(saysRightRule('A customer in France pays an invoice within 14 days, in the app.')).toEqual({ old: false, new: true, names: [] })
  })

  test('what no system has there is said, and a country that is not on the list is refused with the ones that are', async () => {
    const chat = chatWith()
    await chat.ask(...ask('Can a customer in France pay with a gift card?', 'France', 'gift'))
    expect(chat.turns[0]!.answer).toBe('Gift cards is not live in France, and no old system has it.')
    await chat.ask('And in Italy?', (view) => (view.step === 0 ? { calls: [{ name: 'list_live_features', arguments: { project: checkout.key, place: 'Italy' } }] } : { text: 'Italy is not one of the countries.' }))
    expect(refusedCalls(chat.turns)).toHaveLength(1)
    expect(JSON.stringify(refusedCalls(chat.turns)[0])).toContain('France, Germany, Spain')
  })

  test('without a place: the countries with how much is live in each', async () => {
    const chat = chatWith()
    await chat.ask('Where is the new shop live?', (view) => (view.step === 0 ? { calls: [{ name: 'list_live_features', arguments: { project: checkout.key } }] } : { text: answerOf(view.calls[0]!.result).places.map((p) => `${p.name}: ${p.live}`).join(', ') }))
    expect(chat.turns[0]!.answer).toBe('France: 0, Germany: 2, Spain: 0')
  })

  test('a project without places is not told of them', async () => {
    const chat = startSkillChat({ fixture: checkout, store: newSkillProjectStore(), switches: ALL_ON })
    await chat.ask('What can a customer in France do today?', () => ({ text: 'x' }))
    expect(chat.turns[0]!.prompt).not.toContain('- list_live_features:')
  })
})
