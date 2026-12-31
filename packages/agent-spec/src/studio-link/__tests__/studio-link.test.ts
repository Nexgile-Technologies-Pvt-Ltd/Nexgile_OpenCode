/** STU-12: the messages between a Runtime and Studio: those of the first programs, those of a newer one, and what has no place in them. */
import { describe, expect, test } from 'bun:test'
import {
  CompanyFields, CompanyKinds, FIELDS_LIMITS as F, readOrder, TABLES_LIMITS as T, PAIRING_CODE, pairingCodeIn, TablesChecked, TablesDrafted, TablesListed, writingModels, STUDIO_LINK_HEADERS, STUDIO_LINK_LIMITS as L, StudioLinkCaseSet, STUDIO_LINK_RULE_LIMITS as R, STUDIO_LINK_TAKES, STUDIO_LINK_TESTS_PROBLEMS, STUDIO_LINK_VERSION, StudioLinkAgents, StudioLinkAnswer, StudioLinkAsk, StudioLinkClassified, StudioLinkJudged, StudioLinkNews, StudioLinkNumbers, StudioLinkOrder, StudioLinkPair, StudioLinkPaired, StudioLinkReleases, StudioLinkRules, studioLinkSignedText, StudioLinkTested, StudioLinkTestsTaken, StudioLinkTestsWanted, takesOrder, TRY_TOLD, TryProgress, TryToldInput,
} from '@nexgile/agent-spec/studio-link'
import { GroupsProgressSchema, GroupsReportSchema, ImproveProgressSchema, ImproveReportSchema } from '@nexgile/agent-spec/improve'
import first from './messages-1.json'
import second from './messages-2.json'
import third from './messages-3.json'
import fourth from './messages-4.json'
import seventh from './messages-7.json'
import ninth from './messages-9.json'
import tenth from './messages-10.json'
import eleventh from './messages-11.json'
import fourteenth from './messages-14.json'
import twelfth from './messages-12.json'

describe('the messages of the first programs', () => {
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(1)
    expect(StudioLinkPair.parse(first.pair)).toEqual(first.pair)
    expect(StudioLinkPaired.parse(first.paired)).toEqual(first.paired)
    expect(StudioLinkAsk.parse(first.ask)).toEqual(first.ask as never)
    expect(StudioLinkNews.parse(first.news)).toEqual(first.news as never)
    for (const order of first.news.orders) expect(readOrder(order)).toEqual({ id: order.id, order: order as never })
    expect(StudioLinkNumbers.parse(first.numbers)).toEqual(first.numbers)
    // LIB-1: said since the programs of 28 December 2026
    expect(StudioLinkAgents.parse(first.agents)).toEqual(first.agents)
    for (const answer of first.answers) expect(StudioLinkAnswer.parse(answer)).toEqual(answer as never)
  })

  test('the signed text and the headers never change: every Runtime that is out there signs them', () => {
    expect(studioLinkSignedText({ method: 'POST', path: '/api/v1/studio-link/ask', time: '1800000000000', nonce: 'abcdefghijklmnop', digest: 'ff' })).toBe('nexgile-studio-link-1\nPOST\n/api/v1/studio-link/ask\n1800000000000\nabcdefghijklmnop\nff')
    expect(Object.values(STUDIO_LINK_HEADERS)).toEqual(['x-nexgile-runtime', 'x-nexgile-time', 'x-nexgile-nonce', 'x-nexgile-digest', 'x-nexgile-signature'])
  })
})

describe('a newer program on the other side', () => {
  test('says more than this one knows: it is left out, and the rest is read', () => {
    const ask = StudioLinkAsk.parse({ ...first.ask, link: 7, takes: ['releases', 'dance', 'try'], mood: 'good', health: { ...first.ask.health, since: 3 }, areas: first.ask.areas.map((area) => ({ ...area, color: 'red' })) })
    expect(ask).toEqual({ ...first.ask, link: 7, takes: ['releases', 'try'] } as never)
    const [published] = first.news.releases.releases
    expect(StudioLinkReleases.parse({ digest: first.news.releases.digest, releases: [{ ...published, channel: 'early' }, { ...published, state: 'on_hold' }, 'what is this'] }).releases).toEqual([published] as never)
    // the time of a later signature: a Runtime of before leaves it out, this one reads it, and what is no time drops the release
    const again = { ...published, signedAt: '2026-12-29T05:27:38.450Z' }
    const list = (...releases: unknown[]) => StudioLinkReleases.parse({ digest: first.news.releases.digest, releases }).releases
    expect(list(again, { ...published, signedAt: 'yesterday' }, published)).toEqual([again, published] as never)
  })

  test('an order that this program does not know is no error for the others, and keeps its id for the answer', () => {
    const [known] = first.news.orders
    const news = StudioLinkNews.parse({ ...first.news, orders: [known, { ...known, do: 'approve' }, { do: 'try', id: known!.id }, { do: 'read' }] })
    expect(news.orders.map(readOrder)).toEqual([{ id: known!.id, order: known as never }, { id: known!.id, order: null }, { id: known!.id, order: null }, { id: null, order: null }])
    expect(readOrder(null)).toEqual({ id: null, order: null })
  })
})

test('there are ten orders, and none that approves, stops, activates or reads anything', () => {
  expect(StudioLinkOrder.options.map((option) => option.shape.do.value)).toEqual(['try', 'tests', 'judge', 'tables', 'fields', 'text', 'simulate', 'classify', 'groups', 'improve'])
})

describe('a judge and answers (QUA-1), the messages of the number 2', () => {
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(2)
    expect(readOrder(second.order)).toEqual({ id: second.order.id, order: second.order as never })
    expect(StudioLinkJudged.parse(second.judged)).toEqual(second.judged)
  })

  test('what a judge sees of the work stands beside the answer, in the messages of the number 12 (EVA-1)', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(12)
    expect(readOrder(twelfth.order)).toEqual({ id: twelfth.order.id, order: twelfth.order as never })
    // of a newer program a place that nobody knows here is left out, and the rest is read
    const [answer] = twelfth.order.answers
    expect(readOrder({ ...twelfth.order, answers: [{ ...answer, seen: { ...answer!.seen, pictures: 'one' } }] }).order).toEqual({ ...twelfth.order, answers: [answer] } as never)
    // a Runtime of before leaves all of it out, so Studio never sends it there: `LINK_OF_SEEN`
  })

  test('has no place for the marks of people: the judge is not to know them', () => {
    const [answer] = second.order.answers
    expect(readOrder({ ...second.order, answers: [{ ...answer, mark: 3 }] }).order).toEqual({ ...second.order, answers: [answer] } as never)
  })

  test('at most 500 answers, each at most ten times, and at least one', () => {
    const [answer] = second.order.answers
    const many = (count: number) => ({ ...second.order, answers: Array.from({ length: count }, (_, n) => ({ ...answer, id: `a${n}` })) })
    expect([many(500), many(501), many(0), { ...second.order, times: 10 }, { ...second.order, times: 11 }].map((order) => readOrder(order).order !== null)).toEqual([true, false, false, true, false])
  })

  test('is taken by a Runtime that takes tries or tests, and by no other', () => {
    expect([['try'], ['tests'], ['releases'], []].map((takes) => takesOrder(takes, 'judge'))).toEqual([true, true, false, false])
    expect([takesOrder(['tests'], 'try'), takesOrder(['try'], 'tests')]).toEqual([false, false])
  })
})

describe('the classes of a step and marked cases (FLW-6), the messages of the number 8', () => {
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(8)
    expect(readOrder(ninth.order)).toEqual({ id: ninth.order.id, order: ninth.order as never })
    expect(StudioLinkClassified.parse(ninth.classified)).toEqual(ninth.classified)
  })

  test('have no place for the marks of people: the model is not to know them', () => {
    const [one] = ninth.order.cases
    expect(readOrder({ ...ninth.order, cases: [{ ...one, class: 'order' }] }).order).toEqual({ ...ninth.order, cases: [one] } as never)
  })

  test('hold 500 cases at most, and one at least', () => {
    const many = (count: number) => ({ ...ninth.order, cases: Array.from({ length: count }, (_, n) => ({ id: `c${n}`, of: '' })) })
    expect([many(500), many(501), many(0)].map((order) => readOrder(order).order !== null)).toEqual([true, false, false])
  })

  test('are taken by a Runtime that takes tries or tests, and by no other', () => {
    expect([['try'], ['tests'], ['releases'], []].map((takes) => takesOrder(takes, 'classify'))).toEqual([true, true, false, false])
  })

  test('a score is a share from 0 to 1, and nothing else is taken for one', () => {
    const of = (score: string) => StudioLinkClassified.safeParse({ ...ninth.classified, cases: [{ ...ninth.classified.cases[0], said: { class: 'order', score } }] }).success
    expect(['0', '0.5', '0.94', '1', '1.00', '1.01', '2', '-0.1', '.5', '94', 'NaN', ''].map(of)).toEqual([true, true, true, true, true, false, false, false, false, false, false, false])
  })
})

describe('the tables of a test database (DAT-4), the messages of the number 3', () => {
  const { draft, check } = third
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(3)
    for (const order of [third.list, draft, check]) expect(readOrder(order)).toEqual({ id: order.id, order: order as never })
    expect([TablesListed.parse(third.listed), TablesDrafted.parse(third.drafted), TablesChecked.parse(third.checked)]).toEqual([third.listed, third.drafted, third.checked] as never)
    const [area] = first.ask.areas
    expect(StudioLinkAsk.parse({ ...first.ask, link: 3, takes: ['tables'], areas: [{ ...area, databases: third.databases }] })).toEqual({ ...first.ask, link: 3, takes: ['tables'], areas: [{ ...area, databases: third.databases }] } as never)
  })

  test('are taken by a Runtime whose settings name them, and by no other', () => {
    expect([['tables'], ['releases', 'try', 'tests'], []].map((takes) => takesOrder(takes, 'tables'))).toEqual([true, false, false])
  })

  test('hold to their limits: exactly as many, and one more', () => {
    const tables = (count: number) => ({ ...draft, work: { ...draft.work, tables: Array.from({ length: count }, (_, n) => ({ schema: 'sales', name: `t${n}` })) } })
    const entries = (count: number) => ({ ...check, work: { ...check.work, entries: Array.from({ length: count }, (_, n) => ({ kind: 'number', id: `n${n}`, content: {} })) } })
    const named = (length: number) => ({ ...draft, work: { ...draft.work, tables: [{ schema: 's', name: 'ü'.repeat(length) }] } })
    const is = (orders: unknown[]) => orders.map((order) => readOrder(order).order !== null)
    expect(is([tables(0), tables(1), tables(T.drafted), tables(T.drafted + 1)])).toEqual([false, true, true, false])
    expect(is([entries(0), entries(T.checked), entries(T.checked + 1)])).toEqual([false, true, false])
    expect(is([named(0), named(T.name), named(T.name + 1)])).toEqual([false, true, false])
  })

  test('have no place for a command to the database, a password or another kind of entry', () => {
    const [entry] = check.work.entries
    expect(readOrder({ ...draft, password: 'x', work: { ...draft.work, sql: 'drop table orders' } }).order).toEqual(draft as never)
    for (const work of [{ do: 'run', sql: 'select 1' }, { do: 'check', entries: [{ ...entry, kind: 'action' }] }, { do: 'check', entries: [{ ...entry, id: '../order' }] }]) expect(readOrder({ ...check, work }).order).toBeNull()
  })
})

describe('the fields of a company (CNX-8), the messages of the number 10', () => {
  const { kinds, fields, foundKinds, foundFields } = tenth
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(10)
    for (const order of [kinds, fields]) expect(readOrder(order)).toEqual({ id: order.id, order: order as never })
    expect([CompanyKinds.parse(foundKinds), CompanyFields.parse(foundFields)]).toEqual([foundKinds, foundFields] as never)
    const ask = { ...first.ask, link: 10, takes: ['fields'], areas: [{ ...first.ask.areas[0], systems: tenth.systems }] }
    expect(StudioLinkAsk.parse(ask)).toEqual(ask as never)
    expect(StudioLinkAsk.parse(first.ask).areas[0]).not.toHaveProperty('systems')
  })

  test('are taken by a Runtime whose settings name them, and by no other', () => {
    expect([['fields'], ['releases', 'try', 'tests', 'tables', 'rules'], []].map((takes) => takesOrder(takes, 'fields'))).toEqual([true, false, false])
    expect(['try', 'tests', 'judge', 'tables', 'text', 'simulate', 'classify'].some((kind) => takesOrder(['fields'], kind as never))).toBe(false)
  })

  test('hold to their limits: exactly as many, and one more', () => {
    const [field] = foundFields.fields
    const withFields = (count: number) => CompanyFields.safeParse({ ...foundFields, fields: Array.from({ length: count }, () => field) }).success
    const withKinds = (count: number) => CompanyKinds.safeParse({ ...foundKinds, kinds: Array.from({ length: count }, () => foundKinds.kinds[0]) }).success
    const withChoices = (count: number) => CompanyFields.safeParse({ ...foundFields, fields: [{ ...field, choices: Array.from({ length: count }, () => ({ value: 'a', title: 'A' })) }] }).success
    const named = (length: number) => readOrder({ ...fields, work: { do: 'fields', kind: 'ü'.repeat(length) } }).order !== null
    expect([withFields(F.fields), withFields(F.fields + 1), withKinds(F.kinds), withKinds(F.kinds + 1), withChoices(F.choices), withChoices(F.choices + 1)]).toEqual([true, false, true, false, true, false])
    expect([named(0), named(F.name), named(F.name + 1)]).toEqual([false, true, false])
  })

  test('have no place for a value of a record, and a kind of field that a newer program knows is one that nobody can choose', () => {
    const [field] = foundFields.fields
    const read = CompanyFields.parse({ ...foundFields, records: [{ Name: 'secret' }], fields: [{ ...field, value: 'secret', type: 'colour' }] })
    expect(read.fields).toEqual([{ ...field, type: 'other' }] as never)
    expect(JSON.stringify(read)).not.toContain('secret')
    for (const work of [{ do: 'records', kind: 'Case' }, { do: 'fields' }, {}]) expect(readOrder({ ...fields, work }).order).toBeNull()
    expect(readOrder({ ...fields, secret: 'x', work: { ...fields.work, query: 'SELECT Id FROM Case' } }).order).toEqual(fields as never)
  })
})

describe('the rules of the units (ORG-3)', () => {
  const [digest, id] = ['c'.repeat(64), '019b6000-0000-7000-8000-000000000001']
  const all = { unit: null, packages: null, models: null, connections: { only: null, not: [] }, content: [] }
  const europe = { unit: 'Europe 🌍', packages: ['refunds'], models: ['small', 'eu.large-1:0'], connections: { only: ['sap'], not: ['todoist'] }, content: [{ kind: 'card', place: 'to_model', rule: 'hide' }] }
  const budget = { id, unit: 'Europe 🌍', month: '2026-12', monthUsd: '4000.5', elsewhereUsd: '0', packages: null }
  const rules = { digest, sets: [all, europe], budgets: [{ ...budget, id: 'company', unit: null, packages: ['refunds'] }, budget] }
  const reads = (over: object) => StudioLinkRules.safeParse({ ...rules, ...over }).success

  test('are read as they were sent, beside the other news', () => {
    expect(StudioLinkNews.parse({ ...first.news, rules })).toEqual({ ...first.news, rules } as never)
    expect(StudioLinkAsk.parse({ ...first.ask, takes: ['rules'], rules: digest })).toEqual({ ...first.ask, takes: ['rules'], rules: digest } as never)
    // nothing said is not the same as no rules
    expect([StudioLinkNews.parse(first.news).rules, StudioLinkAsk.parse(first.ask).rules]).toEqual([undefined, undefined])
    expect(StudioLinkRules.parse({ digest, sets: [], budgets: [] })).toEqual({ digest, sets: [], budgets: [] })
  })

  test('are taken by a Runtime whose settings name them, and are no order', () => {
    expect(STUDIO_LINK_TAKES).toContain('rules')
    for (const kind of ['try', 'tests', 'judge', 'tables', 'fields', 'text', 'classify'] as const) expect(takesOrder(['rules'], kind)).toBe(false)
  })

  test('a content rule in words of a newer Studio is read: the Runtime says that it cannot hold it', () => {
    const newer = [{ kind: 'health_data', place: 'to_person', rule: 'ask_somebody' }]
    expect(StudioLinkRules.parse({ ...rules, sets: [{ ...all, content: newer, mood: 'good' }] }).sets).toEqual([{ ...all, content: newer }])
  })

  test('hold to their limits: exactly as many, and one more', () => {
    const many = <T>(count: number, of: (n: number) => T): T[] => Array.from({ length: count }, (_, n) => of(n))
    const set = (over: object) => ({ sets: [{ ...europe, ...over }] })
    const cases: Array<[number, (count: number) => object]> = [
      [R.sets, (n) => ({ sets: many(n, () => all) })],
      [R.budgets, (n) => ({ budgets: many(n, () => budget) })],
      [R.packages, (n) => set({ packages: many(n, (i) => `p${i}`) })],
      [R.models, (n) => set({ models: many(n, (i) => `m${i}`) })],
      [R.connections, (n) => set({ connections: { only: many(n, (i) => `c${i}`), not: [] } })],
      [R.connections, (n) => set({ connections: { only: null, not: many(n, (i) => `c${i}`) } })],
      [R.content, (n) => set({ content: many(n, () => europe.content[0]) })],
    ]
    for (const [most, of] of cases) expect([reads(of(most)), reads(of(most + 1))]).toEqual([true, false])
    // no model and no connection at all can be said; a set for no package at all says nothing
    expect([set({ models: [] }), set({ connections: { only: [], not: [] } }), set({ packages: [] })].map(reads)).toEqual([true, true, false])
  })

  test('an amount is a number of dollars, a month a month, and a budget has one id for as long as its unit is there', () => {
    for (const over of [{ monthUsd: '-1' }, { monthUsd: '1e9' }, { monthUsd: '1,5' }, { monthUsd: 5 }, { elsewhereUsd: '' }, { month: '2026-13' }, { month: '2026-12-01' }, { id: 'europe' }, { id: '' }, { unit: '' }]) expect([over, reads({ budgets: [{ ...budget, ...over }] })]).toEqual([over, false])
    for (const over of [{ monthUsd: '0' }, { monthUsd: '999999999999.999999' }, { elsewhereUsd: '0.000001' }]) expect([over, reads({ budgets: [{ ...budget, ...over }] })]).toEqual([over, true])
    expect(reads({ digest: 'abc' })).toBe(false)
  })
})

test('the tests of a draft come with the cases that are not in it, and with the release that they are compared with', () => {
  const [, , order] = first.news.orders
  const { version, digest, file } = first.news.releases.releases[0]!
  const locked = [{ id: 'case-17', workflow: 'refund', input: { amount: '10.00' }, expect: { result: 'booked' } }]
  const more = { ...order, locked, before: { version, digest, file } }
  expect(readOrder(more).order).toEqual(more as never)
  // whatever else is known of that release stays out
  expect(readOrder({ ...more, before: { ...more.before, state: 'published' } }).order).toEqual(more as never)
  for (const wrong of [{ locked: ['case-17'] }, { before: { version, digest } }, { times: 21 }]) expect(readOrder({ ...more, ...wrong }).order).toBeNull()
  expect(StudioLinkTested.parse({ report: '{}', of: 'more' })).toEqual({ report: '{}' })
  expect(StudioLinkTested.safeParse({ passed: true }).success).toBe(false)
})

describe('what has no place in what a Runtime tells', () => {
  const ask = (over: object) => StudioLinkAsk.safeParse({ ...first.ask, ...over })
  const area = first.ask.areas[1]!
  test.each<[string, object]>([
    ['the name of an area', { areas: [{ ...area, id: 'Finance Department' }] }],
    ['a sentence as the code of a trouble', { health: { ready: true, parts: [], troubles: [{ code: 'The invoice of Mia Chen failed', count: 1 }] } }],
    ['an error message as a part', { health: { ready: false, parts: ['connect ECONNREFUSED 10.0.0.7'], troubles: [] } }],
    ['the address of a person as a package', { areas: [{ ...area, active: [{ package: 'mia@acme.test', version: '1.0.0', digest: 'a'.repeat(64) }] }] }],
    ['a version with a text in it', { version: '1.0.0 of Mia' }],
    ['more orders than a program may have', { busy: Array.from({ length: L.atOnce + 1 }, () => first.ask.busy[0]) }],
  ])('%s', (_, over) => expect(ask(over).success).toBe(false))

  test('a line with numbers holds numbers: no text beside the ids, no part of a run, nothing below zero', () => {
    const [line] = first.numbers.days
    for (const over of [{ started: -1 }, { done: 1.5 }, { failed: '3' }, { costUsd: '-1' }, { costUsd: '1,5' }, { costUsd: '1e9' }, { day: '24.12.2026' }, { day: '2026-02-30' }, { package: 'Refund of Mia' }]) {
      expect([over, StudioLinkNumbers.safeParse({ days: [{ ...line, ...over }] }).success]).toEqual([over, false])
    }
    expect(Object.keys(StudioLinkNumbers.parse({ days: [{ ...line, output: 'booked for Mia' }] }).days[0]!).sort()).toEqual(Object.keys(line!).sort())
  })

  test('what is told of an agent holds ids, times, counts and a code: not what it was asked, not what it said, and no error message', () => {
    const [line, agent] = [first.agents.days[0]!, first.agents.areas[0]!.agents[0]!]
    const isRead = (over: { day?: object; agent?: object }) => StudioLinkAgents.safeParse({ days: [{ ...line, ...over.day }], areas: [{ id: 'finance', agents: [{ ...agent, ...over.agent }] }] }).success
    expect(isRead({})).toBe(true)
    for (const day of [{ runs: -1 }, { failed: 1.5 }, { costUsd: '1e9' }, { agent: 'Reader of Mia' }, { day: '2026-02-30' }]) expect([day, isRead({ day })]).toEqual([day, false])
    for (const over of [{ problem: 'The key sk-1 of Mia is wrong' }, { problem: 'E'.repeat(61) }, { problem: '' }, { lastUsedAt: 'yesterday' }, { lastUsedAt: '2026-12-28' }, { agent: 'mia@acme.test' }, { asked: { ...agent.asked, answers: 'I take care of refunds.' } }, { asked: {} }]) {
      expect([over, isRead({ agent: over })]).toEqual([over, false])
    }
    const more = StudioLinkAgents.parse({ days: [{ ...line, output: 'booked for Mia' }], areas: [{ id: 'finance', title: 'Mia', agents: [{ ...agent, title: 'Mia', asked: { ...agent.asked, question: 'Mia', text: 'Mia' } }] }] })
    expect(JSON.stringify(more)).not.toContain('Mia')
    const many = (count: number) => ({ days: [], areas: [{ id: 'finance', agents: Array.from({ length: count }, () => agent) }] })
    expect([L.agents, L.agents + 1].map((count) => StudioLinkAgents.safeParse(many(count)).success)).toEqual([true, false])
    // the longest message that one side sends has room in what the other one takes
    const longest = { package: 'p'.repeat(100), agent: 'a'.repeat(100), lastUsedAt: '2026-12-28T08:14:01.551Z', asked: { at: '2026-12-28T08:14:01.551Z', answers: false, since: '2026-12-28T08:14:01.551Z', tookMs: 1_000_000_000 }, problem: 'p'.repeat(60) }
    expect(JSON.stringify({ days: [], areas: Array.from({ length: L.areas }, (_, n) => ({ id: 'a'.repeat(60) + n, agents: n === 0 ? Array.from({ length: L.agents }, () => longest) : [] })) }).length).toBeLessThan(L.agentsBytes)
  })
})

describe('a try of one step alone (SBX-2), the messages of the number 4', () => {
  const { order, code } = fourth
  test('is read as it was sent, and an area says whether code runs there', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(4)
    expect(readOrder(order)).toEqual({ id: order.id, order: order as never })
    const [area] = first.ask.areas
    const areas = code.map((code) => ({ ...area!, isTest: true, code }))
    expect(StudioLinkAsk.parse({ ...first.ask, link: 4, areas }).areas).toEqual(areas as never)
    expect(StudioLinkAsk.parse(first.ask).areas[0]).not.toHaveProperty('code')
  })

  test('is never read as a try of the whole workflow, not even by a program that knows only the first two beginnings', () => {
    const [workflow, agent] = StudioLinkOrder.options[0].shape.start.options
    for (const one of [workflow, agent]) expect(one.safeParse(order.start).success).toBe(false)
    for (const start of [{ step: { workflow: 'late-delivery' } }, { step: { step: 'days-late' } }, { step: 'days-late' }, {}]) expect([start, readOrder({ ...order, start }).order]).toEqual([start, null])
  })
})

describe('a chat with an agent of a draft (CHT-6), the messages of the number 7', () => {
  const { area, order, progress } = seventh
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(8)
    expect(readOrder(order)).toEqual({ id: order.id, order: order as never })
    expect(StudioLinkAsk.parse({ ...first.ask, link: 7, areas: [area] }).areas).toEqual([area] as never)
    expect(TryProgress.parse(progress)).toEqual(progress as never)
    expect(progress.steps[0]!.key).toBe(TRY_TOLD)
    const told = progress.steps[0]!.input!.value
    expect(TryToldInput.parse(told)).toEqual(told as never)
    // an older Runtime does not say whether somebody can talk there
    expect(StudioLinkAsk.parse(first.ask).areas[0]).not.toHaveProperty('chat')
  })

  test('are refused without somebody who writes, and with more than a message may have', () => {
    const { chat } = order
    for (const wrong of [{ ...chat, as: undefined }, { ...chat, as: { roles: [] } }, { ...chat, text: 'x'.repeat(100_001) }, { ...chat, after: 'the last one' }, { ...chat, files: Array.from({ length: 100 }, () => chat.files[0]) }]) {
      expect([Object.keys(wrong), readOrder({ ...order, chat: wrong }).order]).toEqual([Object.keys(wrong), null])
    }
  })
})

describe('the tests that a Runtime wants again (CNX-2)', () => {
  const wanted = { id: '0194b6a2-0000-7000-8000-0000000000f9', package: 'refund', version: '1.4.0', digest: 'a'.repeat(64), area: 'try-out' }

  test('are read as they were sent, with no place for the area that wants them or for its models', () => {
    expect(StudioLinkTestsWanted.parse(wanted)).toEqual(wanted)
    expect(StudioLinkTestsWanted.parse({ ...wanted, for: 'payouts', models: { main: 'large' } })).toEqual(wanted)
    for (const wrong of [{ id: '7' }, { package: 'Not a name' }, { version: 'the newest' }, { digest: 'a'.repeat(63) }, { area: '' }]) expect(StudioLinkTestsWanted.safeParse({ ...wanted, ...wrong }).success).toBe(false)
  })

  test('are ordered, or there is a word for why not, also one of a newer Studio', () => {
    expect(StudioLinkTestsTaken.parse({ problem: null, more: 1 })).toEqual({ problem: null })
    for (const problem of [...STUDIO_LINK_TESTS_PROBLEMS, 'something_new']) expect(StudioLinkTestsTaken.parse({ problem, message: 'Because.' })).toEqual({ problem, message: 'Because.' })
    for (const wrong of [{}, { problem: 'Not a word!' }, { problem: 'no_place', message: 'x'.repeat(5000) }]) expect(StudioLinkTestsTaken.safeParse(wrong).success).toBe(false)
  })
})

test('an answer is a result or a word for why there is none, and never both read as a failure with more in it', () => {
  expect(StudioLinkAnswer.safeParse({}).success).toBe(false)
  expect(StudioLinkAnswer.safeParse({ failed: 'because', message: '' }).success).toBe(false)
  expect(StudioLinkAnswer.safeParse({ failed: 'stopped', message: 'x'.repeat(L.messageChars + 1) }).success).toBe(false)
  expect(StudioLinkAnswer.parse({ failed: 'stopped', message: '', result: { secret: 1 } })).toEqual({ failed: 'stopped', message: '' })
})

describe('what goes wrong, and a change for it (QUA-5), the messages of the number 11', () => {
  const { groups, improve, own, looking, found, state } = eleventh
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(11)
    // the first program begins, a person writes it themselves, and the next program goes on
    for (const order of [groups, improve, { ...improve, improve: { ...improve.improve, ways: 1, own } }, { ...improve, improve: { ...improve.improve, state } }]) expect(readOrder(order)).toEqual({ id: order.id, order: order as never })
    expect(GroupsProgressSchema.parse(looking)).toEqual(looking)
    // three signs came later (EVA-7), and stand there as nothing
    const LATER = { error: 0, asked_again: 0, handed_over: 0 }
    expect(GroupsReportSchema.parse(found)).toEqual({ ...found, looked: { ...found.looked, ...LATER }, groups: found.groups.map((group) => ({ ...group, from: { ...group.from, ...LATER } })) } as never)
    expect(ImproveProgressSchema.parse({ improve: state })).toEqual({ improve: state } as never)
    const report = { end: 'all', state, models: { writer: 'careful-1', main: 'careful-1' } }
    expect(ImproveReportSchema.parse(report)).toEqual(report as never)
  })

  test('say in which area the work is, and an administrator who allows it stands beside the area for tests', () => {
    expect(readOrder({ ...groups, from: undefined })).toEqual({ id: groups.id, order: null })
    const ask = { ...first.ask, link: 11, areas: [{ ...first.ask.areas[0], improves: ['help-desk'] }] }
    expect(StudioLinkAsk.parse(ask)).toEqual(ask as never)
    expect(StudioLinkAsk.parse(first.ask).areas[0]).not.toHaveProperty('improves')
  })
})

describe('a look that begins by itself (EVA-7), the messages of the number 14', () => {
  const { groups, improve, found, agents } = fourteenth
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(14)
    for (const order of [groups, improve]) expect(readOrder(order)).toEqual({ id: order.id, order: order as never })
    expect(GroupsReportSchema.parse(found)).toEqual(found as never)
    expect(StudioLinkAgents.parse(agents)).toEqual(agents as never)
  })
  test('of a side from before are read without what it does not know', () => {
    expect(GroupsReportSchema.parse(eleventh.found).groups[0]).not.toHaveProperty('more')
    expect(GroupsReportSchema.parse(eleventh.found).looked).toMatchObject({ low_score: 38, error: 0, asked_again: 0, handed_over: 0 })
    const { lowWaiting: _, ...before } = agents.areas[0]!.agents[0]!
    expect(StudioLinkAgents.parse({ days: [], areas: [{ id: 'finance', agents: [before] }] }).areas[0]!.agents[0]).toEqual(before as never)
  })
  test('say how people reach an agent beside the Console (BLD-3), also in a way that this side does not know yet', () => {
    const takes = (doors: unknown) => StudioLinkAgents.safeParse({ days: [], areas: [{ id: 'finance', agents: [{ ...agents.areas[0]!.agents[0]!, doors }] }] }).data?.areas[0]!.agents[0]!.doors
    expect([takes([]), takes(['channel', 'public']), takes(['by_post'])]).toEqual([[], ['channel', 'public'], ['by_post']])
    expect([takes('channel'), takes(['A door!']), takes(Array.from({ length: 11 }, () => 'channel'))]).toEqual([undefined, undefined, undefined])
  })
})

describe('many real cases as tests in one go (EVA-6)', () => {
  const { caseSet } = fourteenth
  const [row] = caseSet.rows
  const takes = (more: object): boolean => StudioLinkCaseSet.safeParse({ ...caseSet, ...more }).success
  test('are read as they were sent, also by a Studio that knows less than the Runtime', () => {
    expect(StudioLinkCaseSet.parse(caseSet)).toEqual(caseSet as never)
    expect(StudioLinkCaseSet.parse({ ...caseSet, plan: 'lot', rows: caseSet.rows.map((one) => ({ ...one, run: 'run-1', case: 'K-40321' })) })).toEqual(caseSet as never)
    expect(takes({ rows: [{ ...row, says: 'nearly' }] })).toBe(true)
  })
  test('hold exactly so many rows, and so many tests, and no more', () => {
    const rows = (count: number) => Array.from({ length: count }, (_, at) => ({ ...row, id: at.toString(16).padStart(16, '0') }))
    expect([takes({ rows: rows(L.setRows) }), takes({ rows: rows(L.setRows + 1) }), takes({ rows: [] })]).toEqual([true, false, true])
    expect([takes({ tests: L.setTests }), takes({ tests: L.setTests + 1 }), takes({ tests: 0 })]).toEqual([true, false, false])
    expect([takes({ rows: [{ ...row, note: 'x'.repeat(L.noteChars) }] }), takes({ rows: [{ ...row, note: 'x'.repeat(L.noteChars + 1) }] })]).toEqual([true, false])
    expect([takes({ rows: [{ ...row, id: 'run-1' }] }), takes({ rows: [{ ...row, test: '' }] })]).toEqual([false, false])
  })
})

describe('the code that connects a Runtime (#2101)', () => {
  const CODE = '8KZW-3M4T-Q0XR-7H1N'
  test.each([
    ['as Studio shows it', CODE],
    ['in small letters, with spaces around it', `  ${CODE.toLowerCase()}\n`],
    ['with spaces in place of the dashes', '8kzw 3m4t q0xr 7h1n'],
    ['with nothing in place of the dashes', '8KZW3M4TQ0XR7H1N'],
    ['with the longer dashes that a chat program makes', '8KZW\u20133M4T \u2014 Q0XR\u20117H1N'],
    ['read out aloud: an O for the zero, an l for the one', '8KZW-3M4T-QOXR-7HlN'],
    ['the whole command', `studio pair --code ${CODE}`],
    ['the whole command with the program, in quotes', `"bun run apps/agent-runtime/src/main.ts studio pair --code=${CODE}"`],
    ['with a character that nobody sees', `\u200b8KZW-\u200b3M4T-Q0XR-7H1N\ufeff`],
  ])('is read %s', (_, text) => expect(pairingCodeIn(text)).toBe(CODE))
  test.each([['nothing', ''], ['a part of it', '8KZW-3M4T-Q0XR'], ['one letter too many', '8KZW-3M4T-Q0XR-7H1NN'], ['one too many at the start', 'X8KZW-3M4T-Q0XR-7H1N'], ['a U, which no code has', '8KZW-3M4T-Q0XR-7HUN'], ['another alphabet', '\u0410BCD-EFGH-JKMN-PQRS'], ['an address', 'https://studio.example.test/o/x/studio/runtimes']])(
    'is not made of %s', (_, text) => expect(pairingCodeIn(text)).toBeNull())
  test('what is read is what Studio takes', () => expect(CODE).toMatch(PAIRING_CODE))
})

test('an agent answers with the models that write: a newer program says which do not, and of an older one the two of the search are known by their names', () => {
  const models = ['main', 'judge', 'embedding', 'search-sorting', 'picture'].map((role) => ({ role, model: `${role}-1` }))
  expect(writingModels(models).map(({ role }) => role)).toEqual(['main', 'judge', 'picture'])
  expect(writingModels(models.map((one) => (['embedding', 'search-sorting', 'picture'].includes(one.role) ? { ...one, writes: false } : one)))).toEqual([{ role: 'main', model: 'main-1' }, { role: 'judge', model: 'judge-1' }])
})
