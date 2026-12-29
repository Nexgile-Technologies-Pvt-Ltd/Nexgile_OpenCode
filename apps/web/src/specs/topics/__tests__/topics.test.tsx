/**
 * SCP-12 in the web app: a project's topics by how they stand, with the words that cover them and what can be done next;
 * the organisation's topics and their form; what the Approve dialog says. Rendered with `react-dom/server` and the real
 * English strings; the requests run in the browser (`e2e/specs/specs-topics.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { OwnTopicContent, OwnTopicList, PlatformApiError, ProjectTopicList, TOPIC_LIMITS, TOPIC_STATES, type PlatformErrorCode, type ProjectTopic, type TopicPlace } from '@nexgile/platform-client'
import { MISSING_TOPICS_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { PROJECT_TOPICS } from '@nexgile/spec-model/topic-catalogue'
import { en, render, textOf } from '../../__tests__/fixtures'
import { DOCUMENT_NAME_KEYS } from '../../phase'
import { TOPICS_SKILL_SOURCE } from '../ask-agent'
import { actionsOf, byState, formOf, placeOf, STATE_KEYS, topicOf, topicsProblem, type OwnTopicForm, type TopicRights } from '../model'
import { OwnTopicsView } from '../OwnTopicsPage'
import { missingTopics, TopicsApproveView } from '../TopicsApproveNotice'
import { TopicsView } from '../TopicsPage'

const ID = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const AT = { orgSlug: 'acme', projectKey: 'WINE' }
const noop = () => {}
const DAY = '2026-12-23T09:00:00.000Z'

const PLACE: TopicPlace = {
  document: { id: ID(1), kind: 'requirements', title: 'Orders', name: null, specSlug: 'orders' },
  anchor: '2.1',
  headingPath: ['Requirements', 'Requirement 2: Pay'],
  quote: 'THE shop SHALL refuse a post code with letters',
  isGone: false,
}
const words = (id: string) => {
  const t = PROJECT_TOPICS.find((topic) => topic.id === id)!
  return { id, name: t.name, question: t.question, examples: [...t.examples], systems: [...t.systems], isOwn: false, seeAlso: t.seeAlso ?? null }
}
const topic = (id: string, over: Partial<ProjectTopic> = {}): ProjectTopic => ({ ...words(id), state: 'unchecked', found: null, excluded: null, point: null, ...over })
const found = (finding: 'covered' | 'partly' | 'missing' | 'not_relevant', note: string | null = null, places: TopicPlace[] = []): ProjectTopic['found'] => ({ finding, note, places, checkedAt: DAY })

const ONE_OF_EACH = [
  topic('wrong_input', { state: 'covered', found: found('covered', null, [PLACE]) }),
  topic('money_rounding', { state: 'not_relevant', excluded: { reason: 'The wine is a gift.', byName: 'Eddie Editor', at: DAY } }),
  topic('undo', { state: 'missing', found: found('missing', 'Looked for cancel, storno and return.') }),
  topic('search', { state: 'partly', found: found('partly', 'Nothing about filters.', [PLACE]), point: { number: 12, state: 'open' } }),
  topic('languages', { state: 'outdated', found: found('covered', null, [{ ...PLACE, anchor: null, headingPath: [], isGone: true }]) }),
  topic('printing', { state: 'to_confirm', found: found('not_relevant', 'Everything is sent by email.') }),
  topic('support'),
]
/** Checked by the wire's own schema. */
const list = (items: ProjectTopic[], over: Partial<ProjectTopicList> = {}): ProjectTopicList =>
  ProjectTopicList.parse({ enabled: true, systems: ['web_shop'], isSystemsChosen: true, checkedAt: DAY, checkedByName: 'Eddie Editor', items, ...over })
const ALL: TopicRights = { edit: true, points: true, agent: true, people: false }
const view = (value: ProjectTopicList, rights: TopicRights = ALL, problem: Parameters<typeof TopicsView>[0]['problem'] = null) =>
  render(<TopicsView value={value} at={AT} rights={rights} busy={false} problem={problem} onAction={noop} onSystems={noop} />)
const rowOf = (html: string, id: string) => new RegExp(`<li tabindex="-1"[^>]*data-topic="${id}"[\\s\\S]*?(?=<li tabindex="-1"|</section>)`).exec(html)![0]
const buttons = (html: string) => [...html.matchAll(/data-topic-action="(\w+)"/g)].map((m) => m[1])
const refusal = (code: PlatformErrorCode, status: number) => new PlatformApiError({ status, code, message: 'no', details: {} })

describe('the words', () => {
  test('every state has a title, a sentence and a count in English', () => {
    for (const state of TOPIC_STATES) {
      const k = STATE_KEYS[state]
      for (const said of [en(k.title), en(k.text), en(k.count, { count: 1 }), en(k.count, { count: 2 })]) expect(said, state).not.toContain('specs.topics')
    }
  })
  test('the button chooses the skill of the product', () => {
    expect(TOPICS_SKILL_SOURCE).toBe(MISSING_TOPICS_SOURCE)
  })
  test('a refusal says what to do, and whether the page is out of date', () => {
    expect(topicsProblem(refusal('stale_revision', 409))).toEqual({ key: 'specs.topics.errors.stale', stale: true })
    expect(topicsProblem(refusal('not_found', 404))).toEqual({ key: 'specs.topics.errors.gone', stale: true })
    expect(topicsProblem(refusal('limit_reached', 422))).toEqual({ key: 'specs.topics.errors.full', values: { max: 50 } })
    expect(topicsProblem(refusal('forbidden', 403)).notAllowed).toBe(true)
  })
})

describe('a project’s topics', () => {
  test('what is missing comes first, what a person took out last; a state without a topic is left out', () => {
    expect(byState(ONE_OF_EACH).map((g) => [g.state, g.items.map((t) => t.id)])).toEqual([
      ['missing', ['undo']],
      ['partly', ['search']],
      ['outdated', ['languages']],
      ['to_confirm', ['printing']],
      ['unchecked', ['support']],
      ['covered', ['wrong_input']],
      ['not_relevant', ['money_rounding']],
    ])
    expect(byState([topic('undo')]).map((g) => g.state)).toEqual(['unchecked'])
  })

  test('the page says which kind of system it is, when somebody looked and how many topics there are of each state', () => {
    const html = view(list(ONE_OF_EACH))
    const text = textOf(html)
    expect(text).toContain('Kind of system: Web shop')
    expect(text).toMatch(/Last checked on .*2026.* by the agent, for Eddie Editor\./)
    expect(html).toContain('data-topic-counts="missing:1 partly:1 outdated:1 to_confirm:1 unchecked:1 covered:1 not_relevant:1"')
    expect(textOf(view(list(ONE_OF_EACH, { isSystemsChosen: false })))).toContain('Kind of system, as the agent read it: Web shop')
    expect(textOf(view(list(ONE_OF_EACH, { checkedByName: null })))).toMatch(/Last checked on .* by the agent\./)
  })

  test('before anybody said or did anything, every topic is there and can be worked on by hand', () => {
    const html = view(list(PROJECT_TOPICS.map((t) => topic(t.id)), { systems: [], isSystemsChosen: false, checkedAt: null, checkedByName: null }))
    expect(textOf(html)).toContain('Nobody said yet what kind of system this is, so every topic is listed.')
    expect(textOf(html)).toContain('Nobody checked the documents yet.')
    expect(html).toContain(`data-topic-counts="unchecked:${PROJECT_TOPICS.length}"`)
    expect(buttons(rowOf(html, 'undo'))).toEqual(['point', 'exclude'])
  })

  test('the examples of each topic have the name of the topic', () => {
    const html = view(list(PROJECT_TOPICS.map((t) => topic(t.id)), {}))
    const names = [...html.matchAll(/<summary[^>]*aria-label="([^"]+)"[^>]*>Two examples of an answer/g)].map((m) => m[1])
    expect(names).toHaveLength(PROJECT_TOPICS.length)
    expect(new Set(names).size).toBe(names.length)
    expect(names.every((name) => name!.startsWith('Two examples of an answer: '))).toBe(true)
  })

  test('a covered topic leads to the words that cover it, and nothing is left to do about it', () => {
    const row = rowOf(view(list(ONE_OF_EACH)), 'wrong_input')
    expect(row).toContain('href="/o/acme/specs/WINE/s/orders/requirements?place=2.1"')
    expect(textOf(row)).toContain('Orders, Requirements, Criterion 2.1')
    expect(textOf(row)).toContain('THE shop SHALL refuse a post code with letters')
    expect(buttons(row)).toEqual([])
    expect(row).not.toContain('data-topic-examples')
  })

  test('a place in a design or a constraint names its heading; a heading above everything names the document; a deleted one says so', () => {
    const t = (key: string, values?: Record<string, unknown>) => en(key, values)
    const design = { ...PLACE, document: { id: ID(2), kind: 'system_design' as const, title: 'Orders service', name: 'orders', specSlug: null }, anchor: '#outages', headingPath: ['Orders service', 'Outages'] }
    expect(placeOf(design, AT, t)).toEqual({ name: 'Orders service, “Outages”', href: '/o/acme/specs/WINE/design/orders?place=%23outages' })
    expect(placeOf({ ...design, anchor: null, headingPath: [] }, AT, t)).toEqual({ name: 'Orders service', href: '/o/acme/specs/WINE/design/orders' })
    expect(placeOf({ ...design, document: null }, AT, t)).toBeNull()
    // a document of a spec by the name on its tab, where the page gives one
    expect(placeOf(PLACE, AT, t)?.name).toBe('Orders, requirements.md, Criterion 2.1')
    expect(placeOf(PLACE, AT, t, (kind) => en(DOCUMENT_NAME_KEYS[kind]))?.name).toBe('Orders, Requirements, Criterion 2.1')
    const html = view(list([topic('undo', { state: 'outdated', found: found('covered', null, [{ ...PLACE, document: null, anchor: null, isGone: true }]) })]))
    expect(textOf(html)).toContain('In a document that was deleted')
  })

  test('words that left their document are shown as they were, and said to be gone', () => {
    const row = rowOf(view(list(ONE_OF_EACH)), 'languages')
    expect(textOf(row)).toContain('These words are no longer in the document.')
    expect(row).toContain('href="/o/acme/specs/WINE/s/orders/requirements"')
    expect(buttons(row)).toEqual(['point', 'ask', 'exclude'])
  })

  test('a missing topic shows its question, what the agent looked for and examples; its open point stands in the way of a second one', () => {
    const html = view(list(ONE_OF_EACH))
    const undo = rowOf(html, 'undo')
    expect(textOf(undo)).toContain('What can be taken back, by whom, and for how long?')
    expect(textOf(undo)).toContain('The agent: Looked for cancel, storno and return.')
    expect(textOf(undo)).toContain('A deleted customer can be restored for 30 days.')
    const search = rowOf(html, 'search')
    expect(search).toContain('href="/o/acme/specs/WINE/open-points/OP-12"')
    expect(buttons(search)).toEqual(['ask', 'exclude'])
    expect(actionsOf(topic('undo', { state: 'missing', point: { number: 3, state: 'dismissed' } }), ALL)).toEqual(['point', 'ask', 'exclude'])
  })

  test('SCP-6: people can be asked about a topic, and about all that are missing at once', () => {
    const rights = { ...ALL, people: true }
    const html = view(list(ONE_OF_EACH), rights)
    expect(html).toContain('href="/o/acme/specs/WINE/question-sets/new?topics="')
    expect(html.match(/data-topics-people/g)).toHaveLength(1)
    expect(buttons(rowOf(html, 'undo'))).toEqual(['point', 'people', 'ask', 'exclude'])
    expect(buttons(rowOf(html, 'wrong_input'))).toEqual([])
    // who only reads, and a project whose missing topics all are open points already
    for (const other of [view(list(ONE_OF_EACH), { ...rights, edit: false }), view(list([topic('undo', { state: 'missing', point: { number: 3, state: 'open' } })]), rights), view(list(ONE_OF_EACH))]) expect(other).not.toContain('data-topics-people')
  })

  test('a topic somebody took out shows the reason, who and when, and can come back', () => {
    const row = rowOf(view(list(ONE_OF_EACH)), 'money_rounding')
    expect(textOf(row)).toMatch(/The wine is a gift\. \(Eddie Editor, .*2026.*\)/)
    expect(buttons(row)).toEqual(['include'])
  })

  test('the topics of the quality targets and of the systems of others lead to their pages while they are open', () => {
    const open = view(list([topic('quality_targets', { state: 'missing', found: found('missing') }), topic('outages_of_others', { state: 'missing', found: found('missing') })]))
    expect(open).toMatch(/href="\/o\/acme\/specs\/WINE\/product"[^>]*data-topic-see="quality"/)
    expect(open).toMatch(/href="\/o\/acme\/specs\/WINE\/design\?view=text"[^>]*data-topic-see="integrations"/)
    expect(view(list([topic('quality_targets', { state: 'covered', found: found('covered', null, [PLACE]) })]))).not.toContain('data-topic-see')
  })

  test('a Viewer reads; switches take their own action away; the kill switch takes all and says so', () => {
    const viewer = view(list(ONE_OF_EACH), { ...ALL, edit: false })
    expect(buttons(viewer)).toEqual([])
    expect(viewer).not.toContain('data-topic-systems-change')
    expect(buttons(rowOf(view(list(ONE_OF_EACH), { ...ALL, points: false }), 'undo'))).toEqual(['ask', 'exclude'])
    expect(buttons(rowOf(view(list(ONE_OF_EACH), { ...ALL, agent: false }), 'undo'))).toEqual(['point', 'exclude'])
    const off = view(list(ONE_OF_EACH, { enabled: false }))
    expect(textOf(off)).toContain('Checking for missing topics is turned off at the moment.')
    expect(buttons(off)).toEqual([])
    expect(off).not.toContain('data-topic-systems-change')
  })

  test('what people wrote is text, and a refusal stands at its topic', () => {
    const html = view(list([topic('undo', { name: '<b>{{x}}</b>', isOwn: true, state: 'not_relevant', excluded: { reason: '<img src=x>', byName: '<i>', at: DAY } }), topic('export')]), ALL, { topic: 'export', problem: topicsProblem(refusal('forbidden', 403)) })
    expect(html).not.toContain('<b>')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;b&gt;{{x}}&lt;/b&gt;')
    expect(textOf(html)).toContain('Your organisation')
    expect(rowOf(html, 'export')).toContain('role="alert"')
    expect(rowOf(html, 'undo')).not.toContain('role="alert"')
  })
})

const OWN = { name: 'Sealed batches', question: 'Who may open a sealed batch, and who is told?', examples: ['Only the cellar master opens one.', 'The owner gets an email.'], systems: ['web_shop' as const], words: ['seal', 'batch'] }
const orgList = (over: Partial<OwnTopicList> = {}): OwnTopicList =>
  OwnTopicList.parse({
    enabled: true,
    product: PROJECT_TOPICS.map(({ id, name, question, examples, systems }) => ({ id, name, question, examples: [...examples], systems: [...systems] })),
    own: [{ id: ID(9), topic: OWN, revision: 2, updatedByName: 'Olivia Owner', updatedAt: DAY }],
    ...over,
  })
const orgView = (value: OwnTopicList, mayManage = true, system: Parameters<typeof OwnTopicsView>[0]['system'] = '', words = '') =>
  render(<OwnTopicsView value={value} system={system} words={words} mayManage={mayManage} onSystem={noop} onWords={noop} onAdd={noop} onChange={noop} onDelete={noop} />)

describe('the organisation’s topics', () => {
  test('its own come first with who changed them; those of the product cannot be changed', () => {
    const html = orgView(orgList())
    expect(html).toContain(`data-org-topics-count="${PROJECT_TOPICS.length + 1}"`)
    expect(html.indexOf('Sealed batches')).toBeLessThan(html.indexOf('Accounts and rights'))
    expect(textOf(html)).toContain('Words that belong to it: seal, batch')
    expect(textOf(html)).toContain('Olivia Owner')
    expect(html.match(/data-org-topic-change/g)).toHaveLength(1)
    expect(html.match(/data-org-topic-delete/g)).toHaveLength(1)
  })
  test('a kind of system leaves the others out', () => {
    const html = orgView(orgList(), true, 'api')
    expect(html).not.toContain('Sealed batches')
    expect(textOf(html)).toContain('None for this kind of system.')
    expect(html).toContain('data-org-topic="outages_of_others"')
    expect(html).not.toContain('data-org-topic="printing"')
  })
  test('someone who may not change them, and everyone while the switch is off, reads only', () => {
    for (const html of [orgView(orgList(), false), orgView(orgList({ enabled: false }))]) {
      expect(html).toContain('Sealed batches')
      expect(html).not.toMatch(/data-org-topic-(add|change|delete)/)
    }
    // words that no topic has
    const none = orgView(orgList(), true, '', 'quokka')
    expect(none).not.toContain('data-org-topic=')
    expect(textOf(none)).toContain('Nothing here has these words.')
    expect(none).toContain('data-org-topics-words')
    expect(textOf(orgView(orgList({ own: [] })))).toContain('None yet. Add a topic, and every check asks about it too.')
    expect(textOf(orgView(orgList({ own: [] }), false))).toContain('Owners and Admins of your organisation can add some.')
  })
})

describe('the form of an own topic', () => {
  const filled = (over: Partial<OwnTopicForm> = {}): OwnTopicForm => ({ ...formOf(OWN as OwnTopicContent), ...over })
  test('a topic goes through the form unchanged', () => {
    expect(topicOf(filled())).toEqual({ topic: OWN, faults: {} })
  })
  test('lines and spaces become one line; words come by line or comma, each once', () => {
    const { topic: made, faults } = topicOf(filled({ question: '  Who\n may   open it? ', words: 'seal, Seal\n\n batch ;wax' }))
    expect(made.question).toBe('Who may open it?')
    expect(made.words).toEqual(['seal', 'batch', 'wax'])
    expect(faults).toEqual({})
    expect(OwnTopicContent.safeParse(made).success).toBe(true)
  })
  test('an empty form names each field; words are optional', () => {
    expect(Object.keys(topicOf(formOf(null)).faults)).toEqual(['name', 'question', 'example0', 'example1', 'systems'])
  })
  test('the longest texts fit, one character more is named, as the server takes them', () => {
    const L = TOPIC_LIMITS
    const longest = filled({ name: 'n'.repeat(L.nameChars), question: 'q'.repeat(L.questionChars), examples: ['e'.repeat(L.exampleChars), 'f'.repeat(L.exampleChars)], words: Array.from({ length: L.words }, (_, i) => `${i}`.padEnd(L.wordChars, 'w')).join('\n') })
    expect(topicOf(longest).faults).toEqual({})
    expect(OwnTopicContent.safeParse(topicOf(longest).topic).success).toBe(true)
    const over = topicOf(filled({ name: `${longest.name}n`, question: `${longest.question}q`, examples: [`${longest.examples[0]}e`, `${longest.examples[1]}f`], words: `${longest.words}\nmore` }))
    expect(Object.keys(over.faults)).toEqual(['name', 'question', 'example0', 'example1', 'words'])
    expect(topicOf(filled({ words: 'w'.repeat(L.wordChars + 1) })).faults.words).toEqual({ key: 'specs.topics.own.wordTooLong', values: { max: 40 } })
    for (const f of Object.values(over.faults)) expect(en(f!.key, f!.values)).not.toContain('specs.topics')
  })
})

describe('what an approver sees', () => {
  test('the number and the names of missing topics, with the way to them; nothing before a check or without a gap', () => {
    expect(missingTopics(list(ONE_OF_EACH))).toEqual({ names: ['Undo and cancel'], checkedAt: DAY })
    expect(missingTopics(list(ONE_OF_EACH, { checkedAt: null, checkedByName: null }))).toBeNull()
    expect(missingTopics(list(ONE_OF_EACH.filter((t) => t.state !== 'missing')))).toBeNull()
    const html = render(<TopicsApproveView value={{ names: ['Undo and cancel', 'Support <b>'], checkedAt: DAY }} href="/o/acme/specs/WINE/topics" />)
    expect(textOf(html)).toMatch(/2 topics are missing in the project's documents \(last checked on .*2026.*\):/)
    expect(html).toContain('href="/o/acme/specs/WINE/topics"')
    expect(html).not.toContain('<b>')
    expect(textOf(render(<TopicsApproveView value={{ names: ['Undo'], checkedAt: DAY }} href="/x" />))).toContain('1 topic is missing')
  })
})
