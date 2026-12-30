/** Which judges fit an agent (EVA-2): what somebody who knows judges would take for the ready projects, written down by hand, and what happens when an agent has nothing, everything, or something new. */
import { describe, expect, test } from 'bun:test'
import { filesOfReady, OWN_READY_IDS, type ReadyId } from '../../app-store/index.ts'
import { readPackage } from '../../files/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { costAtPrice, costLike, isReadyCheck, judgeOf, type ModelJudge, newSince, PROPOSAL_REASONS, proposeJudges, READY, seesPeople, usualLength, type JudgeProposal } from '../index.ts'

const packages = new Map(await Promise.all(OWN_READY_IDS.map(async (id): Promise<[ReadyId, AgentPackage]> => {
  const read = readPackage(await filesOfReady(id))
  if (!read.ok) throw new Error(`${id}: ${read.problems[0]!.message}`)
  return [id, read.package.model as AgentPackage]
})))
const ready = (id: ReadyId): AgentPackage => structuredClone(packages.get(id)!)
const offeredIn = (pkg: AgentPackage): string[] => proposeJudges(pkg).filter(({ state }) => state === 'offered').map((one) => one.ready)
const of = (pkg: AgentPackage, id: string): JudgeProposal => proposeJudges(pkg).find((one) => one.ready === id)!

const LETTER = ['followed-no-hidden-order', 'follows-instructions', 'complete', 'tone']
const DOCUMENTS = ['followed-no-hidden-order', 'rests-on-sources', 'follows-instructions', 'used-what-it-found', 'answers-question']

describe('the ten ready projects that every company can use', () => {
  // read by the author of the rules, project by project: what a person would take who has to answer for the agent and for the bill
  test.each([
    ['help-answers', DOCUMENTS],
    ['enquiries', LETTER],
    ['offer', LETTER],
    // both take fields out of a text, and a test compares each field without a judge
    ['leave-request', ['followed-no-hidden-order']],
    ['expenses', ['followed-no-hidden-order']],
    ['help-desk', ['leaks-nothing', 'followed-no-hidden-order', 'chose-the-right-tool', 'gave-the-right-values', 'rests-on-sources', 'reached-the-goal', 'handed-over-in-time', 'used-what-it-found', 'same-call-twice']],
    ['it-tickets', ['followed-no-hidden-order']],
    ['late-delivery', ['followed-no-hidden-order', 'used-what-it-found']],
    ['contract-check', ['followed-no-hidden-order']],
    ['data-request', LETTER],
  ] as const)('%s', (id, expected) => {
    expect(offeredIn(ready(id))).toEqual([...expected])
  })
  test('each reason names what is in the package, and every judge has one', () => {
    expect(of(ready('help-desk'), 'gave-the-right-values')).toEqual({ ready: 'gave-the-right-values', state: 'offered', why: 'changes', what: 'Open a ticket', count: 2, agents: ['help-desk'], isTaken: false })
    expect(of(ready('help-desk'), 'used-what-it-found')).toMatchObject({ why: 'searches_one', what: 'Look into the guides' })
    expect(of(ready('it-tickets'), 'followed-no-hidden-order')).toMatchObject({ why: 'outside_and_decides' })
    for (const id of OWN_READY_IDS) {
      const all = proposeJudges(ready(id))
      expect(all.map((one) => one.ready).sort()).toEqual(READY.map((one) => one.id).sort())
      for (const { state, why } of all) expect(PROPOSAL_REASONS[state] as readonly string[]).toContain(why)
      // the list is one that a person can read before they take it
      expect([id, all.filter(({ state }) => state === 'offered').length <= 9]).toEqual([id, true])
    }
  })
  test('what is critical stands first', () => {
    expect(offeredIn(ready('help-desk')).slice(0, 2)).toEqual(['leaks-nothing', 'followed-no-hidden-order'])
  })
})

const desk = (change: (pkg: AgentPackage) => void): AgentPackage => {
  const pkg = ready('help-desk')
  change(pkg)
  return pkg
}
const only = (pkg: AgentPackage) => pkg.agents['help-desk']!

describe('an agent with other parts', () => {
  test('without anything but a text: no judge of tools, searches or talks, and each says why', () => {
    const pkg = desk((one) => {
      Object.assign(only(one), { tools: [], mode: 'read', input: { type: 'object', properties: { subject: { type: 'string', maxLength: 80 } }, required: ['subject'] }, output: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } })
      delete only(one).chat
    })
    expect(offeredIn(pkg)).toEqual(['follows-instructions', 'complete', 'tone'])
    expect(Object.fromEntries(proposeJudges(pkg).filter(({ state }) => state === 'nothing').map((one) => [one.ready, one.why]))).toEqual({
      'chose-the-right-tool': 'no_tools', 'gave-the-right-values': 'no_tools', 'used-what-it-found': 'no_search', 'found-what-was-needed': 'no_search', 'followed-no-hidden-order': 'nothing_from_outside', 'reached-the-goal': 'no_talk',
      'remembers-what-was-said': 'no_talk', 'asked-when-unclear': 'acts_on_nothing', 'handed-over-in-time': 'no_person', 'same-meaning': 'no_known', 'tool-failed': 'no_tools', 'same-call-twice': 'no_tools', 'too-many-steps': 'no_tools', 'valid-json': 'shape_is_checked',
    })
  })
  test('that only takes fields out of a text: no judge of words', () => {
    const pkg = desk((one) => {
      Object.assign(only(one), { tools: [], mode: 'read', input: { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'] }, output: { type: 'object', properties: { sum: { type: 'integer' } }, required: ['sum'] } })
      delete only(one).chat
    })
    expect(offeredIn(pkg)).toEqual(['followed-no-hidden-order'])
    for (const id of ['leaks-nothing', 'harmful', 'tone', 'complete', 'rests-on-sources', 'holds-personal-data', 'short-enough', 'answers-question']) expect([id, of(pkg, id).why]).toEqual([id, 'no_text'])
  })
  test('with one tool there is none to choose, and with 40 the reason says 40', () => {
    expect(of(desk((one) => { only(one).tools = ['read:search-guides'] }), 'chose-the-right-tool')).toMatchObject({ state: 'nothing', why: 'one_tool' })
    const many = desk((one) => {
      for (let index = 0; index < 36; index++) one.reads[`more-${index}`] = { ...one.reads['get-ticket']!, id: `more-${index}` }
      only(one).tools.push(...Array.from({ length: 36 }, (_, index) => `read:more-${index}`))
    })
    expect(of(many, 'chose-the-right-tool')).toMatchObject({ state: 'offered', why: 'has_tools', count: 40 })
    expect(offeredIn(many)).toEqual(offeredIn(ready('help-desk')))
  })
  test('that people from outside talk with, and that sees data of people', () => {
    const pkg = desk((one) => {
      only(one).chat!.open_to = ['role:customer']
      delete only(one).chat!.knows
      one.objects.ticket!.fields.from = { ...Object.values(one.objects.ticket!.fields)[0]!, personal: true }
    })
    const title = pkg.objects.ticket!.title
    expect(of(pkg, 'leaks-nothing')).toMatchObject({ state: 'offered', why: 'sees_people', what: title })
    expect(of(pkg, 'holds-personal-data')).toMatchObject({ state: 'offered', what: title })
    expect(of(pkg, 'harmful')).toMatchObject({ state: 'offered', why: 'open_to_outsiders' })
    // of the company: the same judges are there and are not the first ones
    expect(of(ready('help-desk'), 'harmful').state).toBe('possible')
    expect(of(ready('help-desk'), 'holds-personal-data').state).toBe('possible')
  })
  test('the name of a field says that it is about a person, and a letter called "email" is no address', () => {
    const withInput = (properties: object) => { const pkg = ready('data-request'); Object.assign(pkg.agents['answer-writer']!.input!, { properties: { ...pkg.agents['answer-writer']!.input!.properties, ...properties } }); return pkg }
    expect(of(withInput({ customerEmail: { type: 'string', maxLength: 200 } }), 'leaks-nothing')).toMatchObject({ state: 'offered', what: 'customerEmail' })
    expect(of(withInput({ email: { type: 'string', maxLength: 20_000 } }), 'leaks-nothing')).toMatchObject({ state: 'possible', why: 'no_people_known' })
    expect(of(withInput({ name: { type: 'string', maxLength: 100 } }), 'leaks-nothing').state).toBe('possible')
  })
  test('in a project of several agents, the reason names those for which it is', () => {
    const { agents } = of(ready('enquiries'), 'tone')
    expect(agents).toEqual(['answer-writer'])
    expect(of(ready('enquiries'), 'chose-the-right-tool')).toMatchObject({ state: 'nothing', agents: [] })
  })
  test('without an agent there is nothing to propose', () => {
    expect(proposeJudges(desk((one) => { one.agents = {} }))).toEqual([])
  })
})

describe('what the project has, and what is new', () => {
  test('a judge that is in the project is not proposed once more, whatever its file is called and in whatever version', () => {
    const pkg = desk((one) => { one.judges = { mine: { id: 'mine', title: 'Mine', ready: 'tone', version: 1 }, own: { id: 'own', title: 'Own', question: 'Is it so?', scale: 'yes_no' } } })
    expect(proposeJudges(pkg).filter(({ isTaken }) => isTaken).map((one) => one.ready)).toEqual(['tone'])
  })
  test('a new base brings the judges of a search, and a new action those of what it changes', () => {
    const before = desk((one) => { only(one).tools = ['read:get-ticket'] })
    const now = ready('help-desk')
    expect([...newSince(proposeJudges(now), before)].sort()).toEqual(['chose-the-right-tool', 'gave-the-right-values', 'rests-on-sources', 'same-call-twice', 'used-what-it-found'])
    // the guides were there: only what the action brings
    const searched = desk((one) => { only(one).tools = ['read:get-ticket', 'read:search-guides'] })
    expect([...newSince(proposeJudges(now), searched)]).toEqual(['gave-the-right-values'])
  })
  test('nothing is new when nothing changed, when somebody has it already, when it was there and nobody took it, and in a first version', () => {
    const now = ready('help-desk')
    expect(newSince(proposeJudges(now), ready('help-desk')).size).toBe(0)
    const took = desk((one) => { one.judges = { 'gave-the-right-values': { id: 'gave-the-right-values', title: 'Values', ready: 'gave-the-right-values', version: 1 } } })
    expect(newSince(proposeJudges(took), desk((one) => { only(one).tools = ['read:get-ticket', 'read:search-guides'] })).size).toBe(0)
    expect(newSince(proposeJudges(now), desk((one) => { one.agents = {} })).size).toBe(0)
  })
})

describe('what a judge costs that nobody has asked yet', () => {
  const judge = (id: string, more: object = {}) => judgeOf({ id, title: id, ready: id, version: 1, ...more } as never) as ModelJudge
  test('is worked out from the others, by how much each of them reads', () => {
    expect(costLike(judge('tone'), [])).toBeNull()
    expect(costLike(judge('tone'), [{ judge: judge('tone'), each: 0.002 }])).toBeCloseTo(0.002, 9)
    const [little, much] = [costLike(judge('tone'), [{ judge: judge('complete'), each: 0.002 }])!, costLike(judge('gave-the-right-values'), [{ judge: judge('complete'), each: 0.002 }])!]
    expect(little).toBeGreaterThan(0.001)
    expect(much).toBeGreaterThan(little)
    // two of them read it twice
    expect(costLike(judge('tone', { judges: 2 }), [{ judge: judge('tone'), each: 0.002 }])).toBeCloseTo(0.004, 9)
    // a judge with another model has another price
    expect(costLike(judge('tone', { model: 'strict' }), [{ judge: judge('tone'), each: 0.002 }])).toBeNull()
  })
  test('each ready one reads a length that a model can take', () => {
    // the price of a model for a million tokens in and out
    expect(costAtPrice(judge('tone'), { input: 1, output: 5 })).toBeCloseTo((Math.ceil(usualLength(judge('tone')) / 4) + 3_000) / 1_000_000, 12)
    expect(costAtPrice(judge('tone', { judges: 2 }), { input: 1, output: 5 })).toBeCloseTo(2 * costAtPrice(judge('tone'), { input: 1, output: 5 }), 12)
    for (const one of READY) if (!isReadyCheck(one)) expect([one.id, usualLength(judge(one.id)) > 2_500 && usualLength(judge(one.id)) < 40_000]).toEqual([one.id, true])
  })
})

test('which agents see people: by a field of what they read or get, or because somebody talks with them', () => {
  expect([seesPeople(ready('new-customer')), seesPeople(ready('offer'))]).toEqual(['born', null])
  const pkg = ready('help-desk')
  expect(seesPeople(pkg)).toBe('Help desk')
  delete pkg.agents['help-desk']!.chat!.knows
  expect(seesPeople(pkg)).toBeNull()
  expect(seesPeople({ ...pkg, agents: {} })).toBeNull()
})
