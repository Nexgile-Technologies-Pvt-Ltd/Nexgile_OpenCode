/** Agents that search in several knowledge bases as in one (KNW-8): each base keeps its own rights, versions and approvals, and one that is away holds up nobody. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Connection, Read } from '@nexgile/agent-spec/schema'
import { systemClock } from '../../clock/index.ts'
import { createKnowledgeConnector } from '../../connectors/knowledge/index.ts'
import type { ActionRequest, ActionResult, RunScope, ToolCall } from '../../contracts/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { type Asker, BaseChooser, BaseKeeper, CardVectors, type GivenDocument, KnowledgeBases } from '../../knowledge-bases/index.ts'
import { RULES } from '../../knowledge-bases/__tests__/world.ts'
import { documentsOf, whyOf } from '../../knowledge/__tests__/company.ts'
import { StoredSourceAnswers } from '../../knowledge/index.ts'
import { DocumentSearch, QuestionVectors, SearchIndexer, type SearchQuestion } from '../../search/index.ts'
import { giveRole } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { book as bookAt, codeOf, gatewayWorld, type GatewayWorld } from './world.ts'

const DAY = 86_400_000
const stands = { state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } } as const
const asker = (id: string, ...roles: string[]): Asker => ({ kind: 'person', id, roles: new Set(roles) })
const [CORA, OTTO] = [asker('cora', 'finance-head'), asker('otto', 'administrator')]

let w: GatewayWorld
let bases: KnowledgeBases
let keeper: BaseKeeper
let indexer: SearchIndexer
let models: ReturnType<typeof madeUpModels>
let scope: RunScope
let count = 0
let calls: ToolCall[] = []
/** The bases in which somebody has searched, one after the other. */
let searched: string[] = []
/** What a base does in place of an answer. */
let away: Map<string, (question: SearchQuestion) => Promise<never>>
let [refunds, shops, travel] = ['', '', '']

interface Row { base: string; title: string; address: string; text: string; also_at: string[]; version: string }
const PART = { type: 'object', properties: { base: { type: 'string' }, title: { type: 'string' }, address: { type: 'string' }, version: { type: 'string' }, text: { type: 'string' }, also_at: { type: 'array', items: { type: 'string' } } }, required: ['base', 'title', 'address', 'text'] }
const search = (id: string, use: Read['use'], more: object = {}): Read => ({
  id, title: 'Search the rules', connection: 'rules', call: { search: '${input.question}', limit: 5, by: 'both', ...more }, ...(use && { use }),
  input: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] }, output: { type: 'array', items: PART }, ...stands,
}) as Read

beforeAll(async () => {
  w = await gatewayWorld()
  const { store } = w.people.t
  const { clock } = w.parts
  w.package.workflows.refund!.steps.push({ id: 'book-small', title: 'Book it', kind: 'action', action: 'book-small-refund', with: { invoiceId: '${input.invoiceId}', amount: '10.00' } })
  models = madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null }))
  const seen = { store, clock: systemClock, models, forVendor: async <T,>(_area: string, text: T) => text }
  const questions = new QuestionVectors(seen)
  const words = new DocumentSearch({ ...seen, questions })
  indexer = new SearchIndexer({ ...seen, areas: () => ['finance'], isStopped: async () => false, hasPgvector: async () => true, releases: async () => [], log: { info: () => {}, warn: (event, details) => console.error(event, details) } } as ConstructorParameters<typeof SearchIndexer>[0])
  const files = new Files({ store, keys: w.keys, clock, rulesOf: () => ({ ...USUAL_FILE_RULES, keepUnusedMs: 400 * DAY }), onError: (error) => console.error(error) })
  bases = new KnowledgeBases({ store, clock, files, usersOf: async () => new Map(), ring: () => {} })
  keeper = new BaseKeeper({ store, clock, files, areas: () => ['finance'], isStopped: async () => false, log: { info: () => {}, warn: (event, details) => console.error(event, details) } })
  const connector = createKnowledgeConnector({
    // the day of the tests, and real waiting
    store, clock: { now: () => clock.now(), waitUntil: (time, signal) => systemClock.waitUntil(new Date(Date.now() + time.getTime() - clock.now().getTime()), signal) }, addressOf: ({ base, name, version }) => `https://console.acme.test/${base}/${name}?version=${version}`,
    search: { ask: (question) => (searched.push(question.shelf.owner), away.get(question.shelf.owner)?.(question) ?? words.ask(question)) },
    group: { chooser: new BaseChooser({ modelOf: () => models.now, questions, cards: new CardVectors(seen) }), again: null, slowerByMs: 100 },
  })
  const { of } = w.parts.connectors
  w.parts.connectors = { of: async (areaId, name) => (name.startsWith('knowledge/') ? { ...connector, read: (call, signal) => (calls.push(call), connector.read(call, signal)) } : of(areaId, name)) }
}, 60_000)
afterAll(() => w.drop())
beforeEach(async () => {
  count++
  ;[refunds, shops, travel] = [`refunds-${count}`, `shops-${count}`, `travel-${count}`]
  ;[calls, searched, away] = [[], [], new Map()]
  models.now = madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null })
  w.testAreas.clear()
  use({ bases: [refunds, shops], access: 'itself' })
  scope = await run()
})

function use({ base: _, ...connection }: Partial<Connection>, more: object = {}, by: Read['use'] = 'decide'): void {
  const pkg = w.package
  Object.assign(pkg.connections!.connections, { rules: { kind: 'knowledge', ...connection } })
  Object.assign(pkg.reads, { 'ask-rules': search('ask-rules', undefined, more), 'find-rules': search('find-rules', by, more) })
  const { tools } = pkg.agents['refund-agent']!
  for (const tool of ['read:ask-rules', 'read:find-rules'] as const) if (!tools.includes(tool)) tools.push(tool)
  w.restart()
}
async function run(of?: 'workflow'): Promise<RunScope> {
  const made = await w.newRun('sam', of)
  await w.people.sql`update runs set created_at = ${w.people.clock.now()}, started_at = ${w.people.clock.now()} where id = ${made.runId}`
  return made
}
async function put(base: string, ...documents: GivenDocument[]): Promise<void> {
  w.people.clock.forward(1_000)
  await bases.change('finance', CORA, base, { put: documents })
  await keeper.round('finance', new AbortController().signal)
  w.people.clock.forward(1_000)
}
const make = (id: string, more: Partial<typeof RULES> & { labels?: string[]; examples?: string[] } = {}) => bases.make('finance', OTTO, { id, ...RULES, title: `About ${id.split('-')[0]}`, searchers: ['finance-lead'], ...more })
/** A base with one document. */
async function filled(id: string, text: string, more: Parameters<typeof make>[1] = {}): Promise<void> {
  await make(id, more)
  await put(id, { key: 'limits', title: `Limits of ${id.split('-')[0]}`, text })
}
const ask = (question = 'lantern', more: Partial<ActionRequest> & { in?: RunScope } = {}): Promise<ActionResult> => {
  const { in: where = scope, ...rest } = more
  return w.gateway.act({ scope: where, requestKey: `ask/${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'ask-rules' }, input: { question }, agentId: 'refund-agent', forPerson: null, observationIds: [], ...rest })
}
const decide = (question = 'lantern', more: Parameters<typeof ask>[1] = {}) => ask(question, { tool: { kind: 'read', id: 'find-rules' }, ...more })
const rowsOf = (result: ActionResult): Row[] => (result.kind === 'done' ? (result.output as unknown as Row[]) : (() => { throw new Error(JSON.stringify(result)) })())
const notesOf = (result: ActionResult): string => (result.kind === 'done' ? (result.notes ?? []).join('\n') : (() => { throw new Error(JSON.stringify(result)) })())
const receiptOf = (result: ActionResult): string => (result.kind === 'done' ? result.receipt! : (() => { throw new Error(JSON.stringify(result)) })())
async function book(where: RunScope, receipt: string): Promise<ActionResult> {
  await new StoredSourceAnswers({ store: w.people.t.store, clock: w.people.clock }).decided(where, 'decide', [receipt])
  return w.gateway.act(bookAt(where, { tool: { kind: 'action', id: 'book-small-refund' }, agentId: null, observationIds: [receipt] }))
}

describe('An agent that searches in several bases as in one', () => {
  test('gets one list, in which each part names its base, and the record has every version', async () => {
    await filled(refunds, 'A lantern comes back within 30 days.')
    await filled(shops, 'The shop in Bonn sells every lantern of the catalogue.')
    await put(shops, { key: 'bonn', title: 'Bonn', text: 'The shop in Bonn is open until eight.' })
    scope = await run()
    const result = await ask('lantern comes back')
    expect(rowsOf(result).map(({ base, title, address }) => [base, title, address])).toEqual([
      ['About refunds', 'Limits of refunds', `https://console.acme.test/${refunds}/limits?version=1`], ['About shops', 'Limits of shops', `https://console.acme.test/${shops}/limits?version=2`],
    ])
    expect(documentsOf(result).map(({ page, version }) => [page, version])).toEqual([[`knowledge/${refunds}/limits`, '1'], [`knowledge/${shops}/limits`, '1']])
    expect(notesOf(result)).toContain(`Read in "${refunds}" (version 1), "${shops}" (version 2).`)
    expect(calls.at(-1)).toMatchObject({ connection: `knowledge/+${refunds}+${shops}`, from: { runId: scope.runId } })
    const [seen] = await w.people.sql`select version from observations where run_id = ${scope.runId} order by at desc limit 1`
    expect(seen.version).toBe(`${refunds} 1, ${shops} 2`)
  })

  test('hears a text that stands in two bases once, with both places', async () => {
    for (const base of [refunds, shops]) await filled(base, 'A lantern comes back within 30 days.')
    scope = await run()
    const result = await ask()
    const [row, ...others] = rowsOf(result)
    expect(others).toEqual([])
    expect([row!.address, ...row!.also_at].toSorted()).toEqual([`https://console.acme.test/${refunds}/limits?version=1`, `https://console.acme.test/${shops}/limits?version=1`])
    expect(documentsOf(result).map(({ page }) => page).toSorted()).toEqual([`knowledge/${refunds}/limits`, `knowledge/${shops}/limits`])
  })

  test('a base that is not for this package is not asked, and nothing names it. Where none is, it is as if there were none', async () => {
    const nowhere = await ask()
    expect(codeOf(nowhere)).toBe('refused no_base')
    await filled(refunds, 'A lantern comes back within 30 days.')
    await filled(shops, 'The lantern of the boss is secret.', { agents: ['invoices'] })
    scope = await run()
    const result = await ask()
    expect(rowsOf(result).map(({ base }) => base)).toEqual(['About refunds'])
    expect([searched, JSON.stringify(result).includes(shops)]).toEqual([[refunds], false])
    await bases.set('finance', CORA, refunds, { agents: [] })
    expect({ ...(await ask()), receipt: null }).toEqual({ ...nowhere, receipt: null } as never)
  })

  test('works for a person with their rights: a base in which they may not search is not asked and not named', async () => {
    use({ bases: [refunds, shops], access: 'person' })
    await filled(refunds, 'A lantern comes back within 30 days.', { searchers: ['clerk'] })
    await filled(shops, 'The lantern of the boss is secret.', { searchers: ['boss'] })
    scope = await run()
    expect(codeOf(await ask('lantern', { forPerson: 'sam' }))).toBe('refused no_base')
    await w.people.t.store.inArea('finance', (tx) => giveRole(tx, { personId: 'sam', role: 'clerk', by: 'test', at: w.people.clock.now() }), 'test')
    const result = await ask('lantern', { forPerson: 'sam' })
    expect(rowsOf(result).map(({ base }) => base)).toEqual(['About refunds'])
    expect([searched, JSON.stringify(result).includes(shops)]).toEqual([[refunds], false])
  })

  test('with a label: a base that gets it is searched from the next question on, without a release, and one that loses it is not', async () => {
    use({ label: 'service', access: 'itself' })
    await filled(refunds, 'A lantern comes back within 30 days.', { labels: ['service'] })
    await filled(shops, 'The shop in Bonn sells every lantern.')
    scope = await run()
    expect(rowsOf(await ask()).map(({ base }) => base)).toEqual(['About refunds'])
    expect(calls.at(-1)!.connection).toBe('knowledge/#service')
    await bases.set('finance', CORA, shops, { labels: ['service', 'shops'] })
    expect(rowsOf(await ask()).map(({ base }) => base).toSorted()).toEqual(['About refunds', 'About shops'])
    await bases.set('finance', CORA, refunds, { labels: [] })
    expect(rowsOf(await ask()).map(({ base }) => base)).toEqual(['About shops'])
    await bases.set('finance', CORA, shops, { labels: [] })
    expect(await ask()).toMatchObject({ kind: 'refused', message: expect.stringContaining('with the label "service"') })
  })

  test('is told that a base has nothing yet only when none has anything', async () => {
    await make(refunds)
    await make(shops)
    scope = await run()
    expect(await ask()).toMatchObject({ kind: 'done', output: [], notes: ['There is no document in these knowledge bases yet, so nothing was found. Say that you do not know.'] })
    await put(shops, { key: 'limits', text: 'The shop in Bonn sells every lantern.' })
    scope = await run()
    const result = await ask()
    expect(rowsOf(result).map(({ base }) => base)).toEqual(['About shops'])
    expect(notesOf(result)).not.toContain(refunds)
    expect(await ask('zebra')).toMatchObject({ output: [], notes: expect.arrayContaining([expect.stringContaining('Nothing was found in these knowledge bases.')]) })
    expect(codeOf(await ask('?!'))).toBe('refused bad_input')
  })

  test('asks no facts', async () => {
    await filled(refunds, 'A lantern comes back within 30 days.')
    scope = await run()
    const { call: _, ...read } = search('ask-rules', undefined)
    Object.assign(w.package.reads, { 'ask-rules': { ...read, call: { ask_facts: '${input.question}', limit: 5 } } })
    w.restart()
    expect(codeOf(await ask())).toBe('refused one_base')
  })
})

describe('Of many bases', () => {
  const TOPICS = ['lantern', 'bicycle', 'holiday', 'invoice', 'firewall', 'kitchen']
  const idOf = (topic: string) => `${topic}-${count}`
  beforeEach(async () => {
    use({ bases: TOPICS.map(idOf), access: 'itself' })
    for (const topic of TOPICS) await filled(idOf(topic), `Everything that a person has to know about a ${topic}.`, { about: `What holds for a ${topic}`, examples: [`Who repairs my ${topic}?`] })
    await indexer.round('finance', new AbortController().signal)
    scope = await run()
  })

  test('four are asked, the ones that fit, and the agent hears which were not', async () => {
    const result = await ask('Who repairs my lantern?')
    expect(new Set(searched).size).toBe(4)
    expect(searched).toContain(idOf('lantern'))
    expect(rowsOf(result)[0]).toMatchObject({ base: 'About lantern' })
    const left = TOPICS.map(idOf).filter((id) => !searched.includes(id))
    expect(left).toHaveLength(2)
    expect(notesOf(result)).toContain('Not asked, because they fit this question less: ')
    for (const id of left) expect(notesOf(result)).toContain(`"${id}"`)
  })

  test('without the model that chooses all of them are asked, and the record says why', async () => {
    models.now = null
    const result = await ask('Who repairs my lantern?')
    expect(new Set(searched).size).toBe(6)
    expect(rowsOf(result)[0]).toMatchObject({ base: 'About lantern' })
    expect(notesOf(result)).toContain('Nobody chose the knowledge bases that fit this question, because no model is set up for that. So all of them were asked.')
  })

  test('one that is slow, and one that is broken, hold up nobody, and the agent hears that they are missing', async () => {
    const [slow, broken] = [idOf('lantern'), idOf('bicycle')]
    use({ bases: [slow, broken, idOf('holiday')], access: 'itself' })
    away.set(slow, ({ signal }) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason as Error))))
    away.set(broken, () => Promise.reject(new Error('The index is broken')))
    const began = performance.now()
    const result = await ask('person')
    expect(performance.now() - began).toBeLessThan(2_000)
    expect(rowsOf(result).map(({ base }) => base)).toEqual(['About holiday'])
    expect(notesOf(result)).toContain(`"${broken}" and "${slow}" gave no answer in time, so something can be missing. Say so.`)
    expect(JSON.stringify(result)).not.toContain('The index is broken')
  })
})

describe('For a decision', () => {
  const approve = (base: string) => bases.approve('finance', CORA, base, 1, { until: '2030-12-31', note: null })
  test('only a base that its owner has approved gives a text, and documents of another one are named with the reason', async () => {
    await filled(refunds, 'A lantern comes back within 30 days.', { needsApproval: true })
    await approve(refunds)
    await filled(shops, 'The shop in Bonn takes no lantern back.')
    scope = await run('workflow')
    const result = await decide()
    expect(rowsOf(result).map(({ base }) => base)).toEqual(['About refunds'])
    expect(whyOf(result)).toEqual({ 'Limits of refunds': null, 'Limits of shops': 'not_approved' })
    expect(JSON.stringify(result)).not.toContain('takes no lantern')
    expect(await book(scope, receiptOf(result))).toMatchObject({ kind: 'done' })
  })

  test('a text that stands in an approved base and in another one is approved', async () => {
    for (const base of [refunds, shops]) await filled(base, 'A lantern comes back within 30 days.', { needsApproval: true })
    // shops waits, so it has no version. This one has never been approved
    await approve(shops)
    await filled(travel, 'A lantern comes back within 30 days.')
    use({ bases: [travel, shops], access: 'itself' })
    scope = await run()
    const result = await decide()
    expect(rowsOf(result)).toMatchObject([{ base: 'About shops', also_at: [] }])
    expect(whyOf(result)).toEqual({ 'Limits of shops': null, 'Limits of travel': 'not_approved' })
  })

  test('what was decided is held to the documents: when a base is corrected, or leaves the group, the next step does nothing', async () => {
    use({ label: `service-${count}`, access: 'itself' })
    for (const base of [refunds, shops]) {
      await filled(base, base === refunds ? 'A lantern comes back within 30 days.' : 'The lantern costs nothing.', { needsApproval: true, labels: [`service-${count}`] })
      await approve(base)
    }
    scope = await run('workflow')
    const first = await decide()
    expect(rowsOf(first)).toHaveLength(2)
    await bases.set('finance', CORA, shops, { labels: [] })
    expect(await book(scope, receiptOf(first))).toMatchObject({ kind: 'refused', code: 'data_changed' })
    const next = await decide()
    expect(rowsOf(next).map(({ base }) => base)).toEqual(['About refunds'])
    expect(await book(scope, receiptOf(next))).toMatchObject({ kind: 'done' })
  })
})

test('a try of a draft searches in them only when every one of them is for tests', async () => {
  await filled(refunds, 'A lantern comes back within 30 days.', { forTests: true })
  await filled(shops, 'The shop in Bonn sells every lantern.')
  const { facts } = w.parts
  const place = `knowledge/+${refunds}+${shops}`
  expect(await facts.isForTests('finance', place)).toBe(false)
  await bases.set('finance', CORA, shops, { forTests: true })
  expect([await facts.isForTests('finance', place), await facts.isForTests('finance', 'knowledge/#nobody-has-it')]).toEqual([true, false])
})

describe('A search for one day in several bases as in one (#2215)', () => {
  const withDay = (by: Read['use'] = 'decide'): void => {
    use({ bases: [refunds, shops], access: 'itself' }, { holds_on: '${input.day}' }, by)
    for (const id of ['ask-rules', 'find-rules']) Object.assign((w.package.reads[id]!.input as { properties: object }).properties, { day: { type: 'string' } })
    w.restart()
  }
  const on = (day: string, more: Parameters<typeof ask>[1] = {}) => ask('lantern', { input: { question: 'lantern', day }, ...more })
  const whyOf = (result: ActionResult) => documentsOf(result).map(({ page, why, on: day }) => [page.split('/')[2], why, day]).sort()

  test('what did not hold then is left out in each of them, and named', async () => {
    withDay()
    await make(refunds)
    await put(refunds, { key: 'old', title: 'Terms', text: 'A lantern goes back within 30 days.', fields: { 'valid until': ['2026-12-31'] } })
    await make(shops)
    await put(shops, { key: 'new', title: 'Terms 2027', text: 'These terms apply to orders from 1 January 2027.\n\nA lantern goes back within 14 days.' }, { key: 'box', title: 'Box', text: 'A lantern goes into a box.' })
    scope = await run()
    const then = await on('2026-12-28')
    expect(whyOf(then)).toEqual([['box', null, '2026-12-28'], ['new', 'not_now', '2026-12-28'], ['old', null, '2026-12-28']])
    expect(rowsOf(then).map(({ title }) => title).sort()).toEqual(['Box', 'Terms'])
    expect(notesOf(then)).toContain('One more document was found that may not be used here: it does not hold on 2026-12-28.')
    expect(JSON.stringify(then)).not.toContain('14 days')
    expect(whyOf(await on('2027-01-05'))).toEqual([['box', null, '2027-01-05'], ['new', null, '2027-01-05'], ['old', 'not_now', '2027-01-05']])
  })

  test('for a decision counts what each owner had approved for that day', async () => {
    withDay()
    await filled(refunds, 'A lantern comes back within 30 days.', { needsApproval: true })
    await filled(shops, 'A lantern comes back to the shop.', { needsApproval: true })
    await bases.approve('finance', CORA, refunds, 1, { until: '2099-12-31', note: null })
    await bases.approve('finance', CORA, shops, 1, { until: '2098-12-31', note: null })
    scope = await run()
    const far = await on('2099-06-01', { tool: { kind: 'read', id: 'find-rules' } })
    expect(documentsOf(far).map(({ page, why }) => [page.split('/')[1], why]).sort()).toEqual([[refunds, null], [shops, 'not_now']])
    const later = await on('2100-01-01', { tool: { kind: 'read', id: 'find-rules' } })
    expect(documentsOf(later).map(({ page, why }) => [page.split('/')[1], why]).sort()).toEqual([[refunds, 'not_now'], [shops, 'not_now']])
  })
})
