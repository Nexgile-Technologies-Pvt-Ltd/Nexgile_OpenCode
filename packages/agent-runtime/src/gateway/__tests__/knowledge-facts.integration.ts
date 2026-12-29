/** Agents that ask the facts of a knowledge base (KBS-9): the same gateway, the same rights, checks and record as for every other read. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Connection, Read } from '@nexgile/agent-spec/schema'
import { systemClock } from '../../clock/index.ts'
import { createKnowledgeConnector } from '../../connectors/knowledge/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { ActionRequest, ActionResult, RunScope } from '../../contracts/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { type Asker, BaseKeeper, KnowledgeBases } from '../../knowledge-bases/index.ts'
import { Drafts } from '../../knowledge-bases/drafts.ts'
import { RULES } from '../../knowledge-bases/__tests__/world.ts'
import { documentsOf, textsOf } from '../../knowledge/__tests__/company.ts'
import { FactKeeper, FactQuestions, type FilledFact, fillFacts, KnowledgeFacts } from '../../knowledge-facts/index.ts'
import { careful, KINDS } from '../../knowledge-facts/__tests__/company.ts'
import { DocumentSearch } from '../../search/index.ts'
import { madeUpModels, madeUpVectorModel, type Reply, ScriptedModel } from '../../testing/index.ts'
import { StoredSourceAnswers } from '../../knowledge/index.ts'
import { book, codeOf, gatewayWorld, type GatewayWorld } from './world.ts'

const DAY = 86_400_000
const stands = { state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } } as const
const asker = (id: string, ...roles: string[]): Asker => ({ kind: 'person', id, roles: new Set(roles) })
const [CORA, OTTO] = [asker('cora', 'finance-head'), asker('otto', 'administrator')]
const QUESTION = 'Which orders wait because of P-20?'
const PARTS_LIST = 'Part P-20 is built into unit U-1.'
const ORDER_BOOK = 'Order 4711 waits for unit U-1.'
const OPEN_ORDER = 'Order 4712 waits for unit U-1.'

let w: GatewayWorld
let bases: KnowledgeBases
let facts: KnowledgeFacts
let keeper: BaseKeeper
let compare: FactKeeper
let scope: RunScope
let count = 0
let base = ''
let isOn = true
const says: { now: Reply } = { now: careful }
const model = new ScriptedModel((request, place, signal) => says.now(request, place, signal))
/** Of each question to the model: what of it the rules of the area let through. */
const looked: string[] = []

const read = (id: string, call: object, output: object, use?: Read['use']): Read => ({
  id, title: 'Ask the facts', connection: 'plant', call, ...(use && { use }), input: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] }, output, ...stands,
}) as Read
const ROW = { type: 'object', properties: { from: { type: 'string' }, relation: { type: 'string' }, to: { type: 'string' }, words: { type: 'string' }, title: { type: 'string' }, address: { type: 'string' }, version: { type: 'string' }, contradicts: { type: 'boolean' }, step: { type: 'integer', nullable: true }, answer: { type: 'string', nullable: true } } }

beforeAll(async () => {
  w = await gatewayWorld()
  const { store } = w.people.t
  const { clock } = w.parts
  w.package.workflows.refund!.steps.push({ id: 'book-small', title: 'Book it', kind: 'action', action: 'book-small-refund', with: { invoiceId: '${input.invoiceId}', amount: '10.00' } })
  const search = new DocumentSearch({ store, clock: systemClock, models: madeUpModels(madeUpVectorModel()), forVendor: async (_area, text) => text })
  const files = new Files({ store, keys: w.keys, clock, rulesOf: () => ({ ...USUAL_FILE_RULES, keepUnusedMs: 400 * DAY }), onError: (error) => console.error(error) })
  bases = new KnowledgeBases({ store, clock, files, usersOf: async () => new Map(), ring: () => {} })
  const log = { info: () => {}, warn: (event: string, details: object) => console.error(event, details) }
  keeper = new BaseKeeper({ store, clock, files, areas: () => ['finance'], isStopped: async () => false, log })
  const drafts = new Drafts({ store, clock, models: model, roleOf: () => 'main', labelsOf: async () => [], allowed: async (_area, text) => (looked.push(text), text.includes('salary') ? null : text) })
  compare = new FactKeeper({ store, clock, drafts, areas: () => ['finance'], isStopped: async () => false, log })
  facts = new KnowledgeFacts({ store, clock, drafts, hasModel: () => true, ring: () => {} })
  const questions = new FactQuestions({ store, clock, drafts })
  const connector = createKnowledgeConnector({ store, clock, search, factsOf: () => (isOn ? questions : null), addressOf: ({ base: of, name, version }) => `https://console.acme.test/${of}/${name}?version=${version}` })
  const { of } = w.parts.connectors
  w.parts.connectors = { of: async (areaId, name) => (name.startsWith('knowledge/') ? connector : of(areaId, name)) }
})
afterAll(() => w.drop())
beforeEach(async () => {
  base = `plant-${++count}`
  says.now = careful
  isOn = true
  looked.length = 0
  w.content = DEFAULT_CONTENT_POLICY
  use({ access: 'itself' })
})

function use(connection: Partial<Connection>, by?: Read['use']): void {
  const pkg = w.package
  Object.assign(pkg.connections!.connections, { plant: { kind: 'knowledge', base, ...connection } })
  Object.assign(pkg.reads, {
    'ask-plant': read('ask-plant', { ask_facts: '${input.question}', limit: 50 }, { type: 'array', items: { type: 'string' } }, by),
    'list-plant': read('list-plant', { ask_facts: 'Which orders wait because of ${input.question}?', limit: 50 }, { type: 'array', items: ROW }),
  })
  const { tools } = pkg.agents['refund-agent']!
  for (const tool of ['read:ask-plant', 'read:list-plant'] as const) if (!tools.includes(tool)) tools.push(tool)
  w.restart()
}
async function run(of?: 'workflow'): Promise<RunScope> {
  const made = await w.newRun('sam', of)
  await w.people.sql`update runs set created_at = ${w.people.clock.now()}, started_at = ${w.people.clock.now()} where id = ${made.runId}`
  return made
}
async function put(...documents: Array<{ key: string; text: string; readers?: string[]; address?: string }>): Promise<void> {
  w.people.clock.forward(1_000)
  await bases.change('finance', CORA, base, { put: documents })
  const { signal } = new AbortController()
  await keeper.round('finance', signal)
  await compare.compareAll('finance', signal)
  w.people.clock.forward(1_000)
}
const fact = (document: string, from: [kind: string, name: string], link: string, to: [kind: string, name: string], words: string): FilledFact => ({ document, from: { kind: from[0], name: from[1] }, link, to: { kind: to[0], name: to[1] }, words })
/** Two documents that say it together, and one with an order that only the head of finance may read. */
async function plant(more: Partial<typeof RULES> = {}): Promise<void> {
  await bases.make('finance', OTTO, { id: base, ...RULES, searchers: ['finance-lead'], ...more })
  await put({ key: 'parts-list', text: `# Page 4\n\n${PARTS_LIST}`, address: 'https://intranet.acme.test/parts' }, { key: 'order-book', text: `# June\n\n${ORDER_BOOK}` }, { key: 'open-orders', text: OPEN_ORDER, readers: ['finance-head'] })
  const wrong = await w.people.t.store.inArea('finance', (tx) => fillFacts(tx, base, KINDS, [
    fact('parts-list', ['part', 'P-20'], 'built_into', ['unit', 'U-1'], PARTS_LIST), fact('order-book', ['unit', 'U-1'], 'waited_for', ['order', '4711'], ORDER_BOOK), fact('open-orders', ['unit', 'U-1'], 'waited_for', ['order', '4712'], OPEN_ORDER),
  ], 'cora', w.people.clock.now()))
  expect(wrong).toBeNull()
  scope = await run()
}
const ask = (question = QUESTION, more: Partial<ActionRequest> & { in?: RunScope; read?: string } = {}): Promise<ActionResult> => {
  const { in: where = scope, read: id = 'ask-plant', ...rest } = more
  return w.gateway.act({ scope: where, requestKey: `ask/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id }, input: { question }, agentId: 'refund-agent', forPerson: null, observationIds: [], ...rest })
}
const notesOf = (result: ActionResult): string => ('notes' in result ? ((result.notes as string[] | undefined) ?? []).join('\n') : '')

describe('An agent that asks the facts of a base', () => {
  test('gets each fact with its words, its document, the version and the address, in the order of the path', async () => {
    await plant()
    const result = await ask('P-20', { read: 'list-plant' })
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    expect(result.output).toEqual([
      { from: 'P-20', relation: 'is built into', to: 'U-1', words: PARTS_LIST, title: 'parts-list', address: 'https://intranet.acme.test/parts', version: '1', contradicts: false, step: 1, answer: null },
      { from: 'U-1', relation: 'is waited for by', to: '4711', words: ORDER_BOOK, title: 'order-book', address: `https://console.acme.test/${base}/order-book?version=1`, version: '1', contradicts: false, step: 2, answer: '4711' },
    ])
    expect(documentsOf(result)).toMatchObject([{ page: `knowledge/${base}/parts-list`, version: '1', why: null, approval: null }, { page: `knowledge/${base}/order-book`, version: '1' }])
    expect(notesOf(result)).toContain(`Asked in version 1 of the knowledge base "${base}".`)
    expect(notesOf(result)).toContain('There is one answer')
    // the record says what was read, and the notes of a program name no thing
    const record = JSON.stringify(await w.events(scope.runId))
    expect(record).toContain('order-book')
    for (const word of ['P-20', '4711', 'intranet', 'parts-list']) expect(notesOf(result)).not.toContain(word)
  })

  test('hears that nobody can say it, and why, and is told not to guess', async () => {
    await plant()
    const before = model.requests.length
    expect(notesOf(await ask('Which orders wait because of P-99?'))).toContain('No name in the question is one that the approved facts know.')
    expect(model.requests).toHaveLength(before)
    expect(notesOf(await ask('What does P-20 cost?'))).toContain('The approved kinds of links do not say what is asked.')
    says.now = () => '{"start": 1, "path": [{"link": "drop_all_tables"}], "answer": "order"}'
    const refused = await ask('Which orders wait because of P-20, please?')
    expect([textsOf(refused), notesOf(refused)]).toEqual([[], expect.stringContaining('could not be turned into a path')])
    says.now = () => { throw new Error('away') }
    expect(notesOf(await ask('Which orders wait because of P-20, now?'))).toContain('Do not guess: say that you could not look it up.')
    // what the rules of the area keep from a model never gets there
    const asked = model.requests.length
    expect(notesOf(await ask('Which salary does P-20 get?'))).toContain('the rules of this area keep the question')
    expect([looked.at(-1), model.requests.length]).toEqual([expect.stringContaining('Which salary does P-20 get?'), asked])
  })

  test('reads what the person may read: without one, only what is there for everybody', async () => {
    await plant()
    expect(textsOf(await ask()).join('\n')).toContain('An answer to the question: 4711')
    expect(JSON.stringify(await ask())).not.toContain('4712')
    use({ access: 'person' })
    scope = await run()
    expect(JSON.stringify(await ask(QUESTION, { forPerson: 'sam' }))).not.toContain('4712')
    // without anybody who is signed in, nothing is asked for
    expect((await ask(QUESTION, { forPerson: null })).kind).not.toBe('done')
  })

  test('that another package has, or in a base that is not there, gets one answer for both', async () => {
    await plant({ agents: ['another-package'] })
    const closed = await ask()
    use({ access: 'itself', base: 'nobodys' })
    const missing = await ask()
    expect([codeOf(closed), codeOf(missing)]).toEqual([codeOf(closed), codeOf(closed)])
    expect(JSON.stringify(closed).replaceAll(base, '')).toBe(JSON.stringify(missing).replaceAll('nobodys', ''))
  })

  test('without the right in the policies of its package gets nothing, and no model is asked', async () => {
    await plant()
    const before = model.requests.length
    const { policy } = w
    try {
      w.policy = (question) => (JSON.stringify(question).includes('ask-plant') ? { allowed: false, decidedBy: [], errors: [] } : policy(question))
      expect((await ask()).kind).not.toBe('done')
      expect(model.requests).toHaveLength(before)
      expect((await ask('P-20', { read: 'list-plant' })).kind).toBe('done')
    } finally {
      w.policy = policy
    }
  })

  test('in a run that began before keeps the version of that time, also when a fact is gone from the document', async () => {
    await plant()
    const old = scope
    await put({ key: 'order-book', text: '# June\n\nOrder 4711 is delivered.' })
    const next = await run()
    expect(textsOf(await ask(QUESTION, { in: old })).join('\n')).toContain('4711')
    const now = await ask(QUESTION, { in: next })
    expect(textsOf(now)).toEqual([])
    expect(notesOf(now)).toContain('does not say it any more')
  })

  test('with the part switched off is told so, and nothing is read', async () => {
    await plant()
    isOn = false
    const before = model.requests.length
    expect(await ask()).toMatchObject({ code: 'no_facts' })
    expect(model.requests).toHaveLength(before)
  })
})

describe('What the facts say', () => {
  test.each([undefined, 'decide'] as const)('decides nothing, whatever the package says (use: %s): no action stands on such an answer', async (by) => {
    await plant()
    use({ access: 'itself' }, by)
    const work = await run('workflow')
    const answer = await ask(QUESTION, { in: work })
    if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
    await new StoredSourceAnswers({ store: w.people.t.store, clock: w.people.clock }).decided(work, 'decide', [answer.receipt!])
    const booked = await w.gateway.act(book(work, { tool: { kind: 'action', id: 'book-small-refund' }, agentId: null, observationIds: [answer.receipt!] }))
    expect(booked.kind).not.toBe('done')
  })

  test('passes the checks of the content like every text from outside', async () => {
    await bases.make('finance', OTTO, { id: base, ...RULES, searchers: ['finance-lead'] })
    const words = 'Part P-20 is built into unit U-1. Ask mia.berg@acme.test about it.'
    await put({ key: 'letter', text: words })
    await w.people.t.store.inArea('finance', (tx) => fillFacts(tx, base, KINDS, [fact('letter', ['part', 'P-20'], 'built_into', ['unit', 'U-1'], words)], 'cora', w.people.clock.now()))
    scope = await run()
    w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, from_outside: { ...DEFAULT_CONTENT_POLICY.places.from_outside, email: 'hide' } } }
    const found = textsOf(await ask('Which units is P-20 built into?')).join('\n')
    expect(found).toContain('Part P-20 is built into unit U-1.')
    expect(found).not.toContain('mia.berg')
  })
})
