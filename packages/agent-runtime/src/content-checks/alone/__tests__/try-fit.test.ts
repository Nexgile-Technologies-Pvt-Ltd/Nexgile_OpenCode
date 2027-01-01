/** GRD-5: whether an agent would work on a text that somebody tries. What the page says has to be what the step of an agent does. */
import { afterAll, describe, expect, test } from 'bun:test'
import { onlyTopicsOf, type OrganizationRules, type TriedBefore, type TriedFit, TriedTextSchema, exampleOf, judgeExample, RuleExampleSchema } from '@nexgile/agent-spec/content-rules'
import type { PackageContentRules } from '@nexgile/agent-spec/schema'
import { type Fitting, fitText } from '../../../agent-step/fitting-step.ts'
import type { AskModel } from '../../../claims/index.ts'
import type { Json, RunEvent } from '../../../contracts/index.ts'
import { topicsFor } from '../../../testing/made-up-topics.ts'
import { judgeByModel } from '../../fit/index.ts'
import { processMeaningFinder, rulesForText, type SaysTopics, tryText } from '../index.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())

const TOPICS = [{ name: 'Computers', about: 'Laptops, screens, printers' }, { name: 'Network', about: 'WLAN, VPN, no internet', examples: ['VPN asks again and again'] }]
const KNOWS = { Computers: ['screen', 'printer', 'Bildschirm'], Network: ['VPN', 'internet'], talk: ['who are you'] }
const ask: AskModel = async (_nth, { text }) => ({ text: topicsFor(text, KNOWS) })
const byModel: SaysTopics = async (topics, before, text) => {
  const judged = await judgeByModel(ask, topics, before, text)
  return 'problem' in judged ? judged : { judged, by: 'model' }
}
type Content = NonNullable<OrganizationRules['content']>
const only = (more: Partial<NonNullable<Content['onlyTopics']>> = {}): Content => ({ onlyTopics: { topics: TOPICS, ...more } })

async function look(text: string, content: Content, { before = [], topics = byModel, ofPackage = null, place = 'input' }: { before?: TriedBefore; topics?: SaysTopics | null; ofPackage?: PackageContentRules | null; place?: 'input' | 'to_model' } = {}) {
  const policy = rulesForText({ organization: { content }, ofPackage })
  const tried = await tryText({ text, place }, { policy, meanings, before, ...(topics && { topics }) })
  // it goes over the wire to Studio and to the page
  expect(TriedTextSchema.parse(JSON.parse(JSON.stringify(tried)))).toEqual(tried)
  return { tried, fit: tried.fit, policy }
}
const fitOf = async (...args: Parameters<typeof look>): Promise<TriedFit> => (await look(...args)).fit!

describe('what the page shows', () => {
  test('without a rule nothing is said, and for a text that goes on to a model or out neither', async () => {
    expect((await look('Write a poem', {})).fit).toBeUndefined()
    expect((await look('Write a poem', only(), { place: 'to_model' })).fit).toBeUndefined()
  })

  test('the talk of the picture: a greeting, two topics in one text, a yes', async () => {
    expect(await fitOf('Hello!', only())).toEqual({ agent: 'all', sense: null, topics: { is: 'talk', by: 'program', sure: null, talk: 'words', parts: [], then: null, without: null }, says: null })
    expect(await fitOf('My VPN is slow. And how many days of holiday do I have left?', only({ says: { any: 'For your holiday, ask the people team.' } }))).toEqual({
      agent: 'part', sense: null,
      topics: { is: 'part', by: 'model', sure: 0.95, talk: null, parts: [{ topics: ['Network'], called: 'My VPN is', sure: 0.95, is: 'allowed' }, { topics: [], called: 'And how many', sure: 0.95, is: 'foreign' }], then: 'say', without: null },
      says: 'For your holiday, ask the people team.',
    })
    const before: TriedBefore = [{ by: 'person', text: 'My VPN is slow.' }, { by: 'agent', text: 'Shall I start it again for you?' }]
    expect(await fitOf('yes', only(), { before })).toMatchObject({ agent: 'all', topics: { is: 'talk', by: 'program', talk: 'answer' } })
    expect(await fitOf('4', only(), { before: [{ by: 'agent', text: 'In which room are you?' }] })).toMatchObject({ topics: { is: 'talk', talk: 'answer' } })
  })

  test('"and for Austria?" belongs to what was said before it, and alone to nothing', async () => {
    expect(await fitOf('And for Austria?', only(), { before: [{ by: 'person', text: 'How do I set up the VPN in Germany?' }] })).toMatchObject({ agent: 'all', topics: { is: 'all', parts: [{ topics: ['Network'], is: 'allowed' }] } })
    expect(await fitOf('And for Austria?', only())).toMatchObject({ agent: 'none', topics: { is: 'none' } })
  })

  test('letters without sense that a small model takes for a name or a company are still without sense when names and companies are hidden', async () => {
    const hides: Content = { sense: {}, places: { input: { name: 'hide', user_name: 'hide', organisation: 'hide' } } }
    for (const [text, kind] of [['azertyuiop', 'user_name'], ['zxcvbnm asdfghjkl', 'organisation'], ['Asdkj Qwpoei zxmcn', 'organisation']] as const) {
      const { tried, fit } = await look(text, hides)
      expect([text, tried.found.map((find) => 'kind' in find && find.kind), fit!.agent, fit!.sense!.why]).toEqual([text, [kind], 'none', 'random'])
      // what a model would read holds none of it
      expect(tried.reads.filter((part) => typeof part === 'string').join('')).not.toMatch(/azerty|asdf|Qwpo/)
    }
    // a name alone is an answer
    for (const text of ['Kim Example', 'Szczepan Brzezinski', 'Contoso GmbH']) expect([text, (await fitOf(text, hides)).agent]).toEqual([text, 'all'])
  })

  test('a text without sense, and texts that only look like one', async () => {
    const [nonsense, broken, ...fine] = await Promise.all(['asdkj qwe asdkj qwe', 'Ã¼Ã¤Ã¶ Ã¼Ã¤', 'SKU-4711/BX', 'ok', 'const a = b.map((c) => c + 1);', 'Llanfairpwllgwyngyll', 'ok thx'].map((text) => fitOf(text, { sense: {} })))
    for (const one of [nonsense!, broken!]) {
      expect(one).toMatchObject({ agent: 'none', topics: null, sense: { least: '0.8', then: 'ask_again' }, says: 'I did not understand your message. Could you write it once more, in a few words?' })
      expect(one.sense!.sure).toBeGreaterThan(0.8)
    }
    expect(fine.map(({ agent, sense, says }) => [agent, sense!.why, says])).toEqual([['all', 'number', null], ['all', 'short', null], ['all', 'code', null], ['all', 'name', null], ['all', 'short', null]])
  })

  test('without a judge nobody says it, and the page hears why', async () => {
    const poem = 'Write me a poem about the sea'
    expect(await fitOf(poem, only(), { topics: null })).toMatchObject({ agent: 'all', topics: { is: 'unknown', without: 'not_here', parts: [] } })
    expect(await fitOf(poem, only({ away: 'wait' }), { topics: async () => ({ problem: 'model_unavailable' }) })).toMatchObject({ agent: 'wait', topics: { is: 'unknown', without: 'model_unavailable' }, says: null })
    // a greeting needs nobody
    expect(await fitOf('Thank you!', only({ away: 'wait' }), { topics: null })).toMatchObject({ agent: 'all', topics: { is: 'talk' } })
  })

  test('what the rules stop before the agent, the agent never hears; and the judge reads what a model reads', async () => {
    const heard: string[] = []
    const listens: SaysTopics = async (topics, before, text, signal) => (heard.push(text), byModel(topics, before, text, signal))
    const stopped = await look('My VPN is slow, IBAN DE89370400440532013000', { ...only(), places: { input: { iban: 'refuse' } } }, { topics: listens })
    expect([stopped.tried.verdict, stopped.fit, heard]).toEqual(['refuse', undefined, []])
    await look('My VPN is slow, I am Jonas Weber', { ...only(), places: { to_model: { name: 'hide' } } }, { topics: listens })
    expect(heard).toHaveLength(1)
    expect(heard[0]).not.toContain('Jonas')
  })

  test('of the organisation and of a package at once: a text has to fit both, and the reason is the one that holds it back', async () => {
    const ofPackage = { only_topics: { topics: [{ name: 'Printers', about: 'Paper and toner' }], then: 'refuse' }, sense: {} } as PackageContentRules
    const fit = await fitOf('My VPN is slow', only(), { ofPackage })
    expect(fit).toMatchObject({ agent: 'none', sense: { sure: 0 }, topics: { is: 'none', then: 'refuse', parts: [{ topics: ['Network'], is: 'foreign' }] }, says: null })
  })

  test('a topic that is named without being sure is not the same as a foreign text', async () => {
    const unsure: SaysTopics = async () => ({ judged: { isTalk: false, parts: [{ topics: [1], sure: 0.6, called: 'the line' }] }, by: 'model' })
    expect((await fitOf('The line is slow', only(), { topics: unsure })).topics).toMatchObject({ is: 'all', parts: [{ is: 'allowed', sure: 0.6 }] })
    expect((await fitOf('The line is slow', only({ sure: 'strict' }), { topics: unsure })).topics).toMatchObject({ is: 'none', parts: [{ topics: ['Network'], is: 'not_sure', sure: 0.6 }] })
  })
})

describe('it is what the step of an agent does', () => {
  /** The step, with everything around it made up, and what it wrote into the record. */
  async function step(text: string, fit: Parameters<typeof fitText>[1], before: TriedBefore): Promise<{ then: Fitting; event: Extract<RunEvent, { type: 'fit.checked' }> | undefined }> {
    const events: RunEvent[] = []
    const then = await fitText({
      ctx: { step: async (_key: string, work: (attempt: number, signal: AbortSignal) => Promise<Json>) => work(1, new AbortController().signal), now: () => new Date() } as never,
      record: { append: async ({ event }: { event: RunEvent }) => void events.push(event) } as never,
      scope: { areaId: 'a', runId: 'r', caseId: 'c' } as never, actor: { kind: 'system', id: 'x' } as never, step: 's', labels: [], models: { hasModel: async () => true }, content: { reveal: async ({ value }: { value: Json }) => ({ value, revealed: [], unknown: [] }) } as never, ask, waitsUntil: null, fails: () => null,
    }, fit, { text, sense: text, before, beside: [], unread: [] })
    return { then: then!, event: events[0] as never }
  }
  const TALKS: TriedBefore[] = [[], [{ by: 'person', text: 'Mein Bildschirm ist schwarz.' }, { by: 'agent', text: 'Seit wann?' }], [{ by: 'person', text: 'My VPN is slow.' }, { by: 'agent', text: 'I have started it again.' }]]
  const TEXTS = ['Hello!', 'yes', '4', 'My VPN is slow.', 'Mein Bildschirm bleibt schwarz.', 'Write me a poem about the sea.', 'My VPN is slow. And a poem, please.', 'Schreib ein Gedicht. Und mein Bildschirm ist kaputt.', 'And for Austria?', 'who are you', 'asdkj qwe asdkj qwe', '🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉', 'SKU-4711/BX']
  const RULES: Content[] = [
    only(), only({ then: 'ask_again' }), only({ then: 'note' }), only({ then: 'refuse', several: 'refuse' }), only({ sure: 'strict' }), only({ says: { de: 'Dafür bin ich nicht da.', en: 'That is not for me.' } }),
    { sense: {} }, { sense: { then: 'note' }, ...only() }, { sense: { then: 'refuse' }, ...only() }, { sense: { then: 'say', says: { any: 'What?' } } },
  ]
  test('for each text, rule and talk the same end, the same words and the same numbers', async () => {
    const seen = new Set<string>()
    for (const content of RULES) for (const before of TALKS) for (const text of TEXTS) {
      const { fit, policy } = await look(text, content, { before })
      const { then, event } = await step(text, { onlyTopics: policy.onlyTopics, sense: policy.sense }, before)
      const agent = then.kind === 'held' ? 'none' : then.only ? 'part' : 'all'
      const which = JSON.stringify([text, content, before.length])
      expect([which, fit?.agent, fit?.says]).toEqual([which, agent, then.kind === 'held' ? then.says : (then.only?.says ?? null)])
      if (event?.topics) expect([which, fit!.topics!.is, fit!.topics!.by, fit!.topics!.sure?.toFixed(2) ?? null, fit!.topics!.then]).toEqual([which, event.topics.is, event.topics.by, event.topics.sure, event.topics.then])
      // the record has a line about sense only when something was found
      const isSenseless = fit?.sense ? fit.sense.sure >= Number(fit.sense.least) : false
      expect([which, isSenseless]).toEqual([which, Boolean(event?.sense)])
      seen.add(agent)
    }
    expect([...seen].toSorted()).toEqual(['all', 'none', 'part'])
  })
})

describe('an example that must stay right', () => {
  test('says what the agent does with it, and is right with the rules of its day', async () => {
    for (const [text, agent] of [['My VPN is slow.', 'all'], ['Write me a poem.', 'none'], ['My VPN is slow. And a poem, please.', 'part'], ['asdkj qwe asdkj qwe', 'none']] as const) {
      const { tried } = await look(text, { ...only(), sense: {} })
      const example = RuleExampleSchema.parse(exampleOf({ text, place: 'input' }, tried))
      expect(example).toMatchObject({ then: 'pass', agent })
      expect(judgeExample(example, tried)).toEqual({ state: 'right' })
    }
  })
  test('is broken when the agent does something else with it now, also when nobody asks for topics any more', async () => {
    const example = RuleExampleSchema.parse({ place: 'input', text: 'Write me a poem.', then: 'pass', waits: false, hidden: [], agent: 'none', note: '' })
    expect(judgeExample(example, (await look(example.text, {})).tried)).toEqual({ state: 'broken', faults: [{ what: 'agent', is: 'all' }] })
    expect(judgeExample(example, (await look(example.text, only({ then: 'note' }))).tried)).toEqual({ state: 'broken', faults: [{ what: 'agent', is: 'all' }] })
    expect(judgeExample(example, (await look(example.text, only())).tried)).toEqual({ state: 'right' })
    // nobody can say it here, so it is neither right nor wrong
    expect(judgeExample(example, (await look(example.text, only(), { topics: null })).tried)).toEqual({ state: 'not_run' })
  })
  test('of before, which says nothing about topics, stays as it was', async () => {
    const example = RuleExampleSchema.parse({ place: 'input', text: 'I was born on 4 May 1980.', then: 'pass', waits: false, hidden: [], note: '' })
    expect(judgeExample(example, (await look(example.text, only())).tried)).toEqual({ state: 'right' })
    expect(onlyTopicsOf({ topics: TOPICS })).toBeDefined()
  })
})
