/**
 * Trying a draft (STU-10): a made-up Studio orders it, the running program with its real engine does it, and the business system and the
 * models are made up. What a draft reaches, what the person sees and says, and what is left of it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { fillKept } from '@nexgile/agent-runtime/kept-values'
import { listInbox, listReleases, listRuns } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { type MadeUpVendors, startVendors, type VendorPlan } from '@nexgile/agent-runtime/testing'
import type { TryTimes } from '@nexgile/agent-runtime/tries'
import { packPackage } from '@nexgile/agent-spec/release'
import { type StudioLinkAnswer, TryProgress, TryResult, type TrySaid, type TryStep } from '@nexgile/agent-spec/studio-link'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call } from './callers.ts'
import { ALL_ON } from './all-parts.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { newInvoice, refundsOf } from './undo-things.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
/** Everything that a try can wait for, one after the other. */
const PRACTICE = `id: practice
title: Practice
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties: { invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR }, note: { type: string } }
  required: [invoiceId, amount]
steps:
  - { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: pause, title: Two days, kind: wait, for: 2d }
  - { id: paid, title: The bank says it, kind: wait, event: bank-told, key: "\${input.invoiceId}", deadline: 5d, output: { type: object, properties: { by: { type: string } }, required: [by] } }
  - { id: why, title: Ask why, kind: ask, to: "role:finance-lead", question: Why?, deadline: 48h, stand_in: "role:finance-head", form: [{ id: note, label: Why, kind: text, required: true, max_length: 100 }] }
  - { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", reason: other }, on_failure: stop }
output: { by: "\${steps.paid.output.by}", why: "\${steps.why.output.note}", refund: "\${steps.book.output.id}", total: "\${steps.look.output.total}" }
deadline: 10d
`
const POLICY = ['practice', 'short', 'strands', 'strand-of-rounds'].map((id) => `permit (principal == Workflow::"${id}", action in [Action::"get-invoice", Action::"book-refund"], resource);
`).join('')
const example = (): Map<string, string> => new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(EXAMPLE, file), 'utf8')]))
function draft(change: (files: Map<string, string>) => void = () => {}): Uint8Array {
  const files = new Map([...example(), ['workflows/practice.yaml', PRACTICE], ['policies/practice.cedar', POLICY], ...more])
  change(files)
  const packed = packPackage(new Map([...files].map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
}
/** Beside the first step, the run can end in a branch or in a round, and an action stands behind that. */
const ENDS = (holder: string) => [
  'invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR }, isClosed: { type: boolean }',
  `{ id: tell, title: Tell, kind: wait, for: 1s, after: [] }, { id: guard, title: Guard, after: [], ${holder} }, { id: book, title: Book, kind: action, action: book-refund, after: [guard], with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", reason: other }, on_failure: stop }`,
  '{ refund: "${steps.book.output.id}" }',
]
/** One action alone, the same as a step of another workflow, and a long value on its way. */
const MORE = {
  short: ['invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR }', '{ id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: "${input.invoiceId}", amount: "${input.amount}", reason: other }, on_failure: stop }', '{ refund: "${steps.book.output.id}" }'],
  strands: ENDS('kind: choose, branches: [{ id: closed, title: Closed, when: "${input.isClosed}", steps: [{ id: stop, title: Stop, kind: end, result: closed }] }], otherwise: { steps: [] }'),
  'strand-of-rounds': ENDS('kind: repeat, max: 2, until: "${input.isClosed}", steps: [{ id: stop, title: Stop, kind: end, result: closed, when: "${input.isClosed}" }], on_failure: stop'),
  outer: ['invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR }', '{ id: inside, title: Inside, kind: workflow, workflow: short, with: { invoiceId: "${input.invoiceId}", amount: "${input.amount}" } }', '{ refund: "${steps.inside.output.refund}" }'],
  long: ['note: { type: string }', '{ id: first, title: First, kind: workflow, workflow: same, with: { note: "${input.note}" } }, { id: second, title: Second, kind: workflow, workflow: same, with: { note: "${steps.first.output.note}" } }', '{ note: "${steps.second.output.note}" }'],
  twice: [
    'note: { type: string }',
    Array.from({ length: 20 }, (_, i) => `{ id: s${i}, title: S, kind: repeat, max: 1, until: "true", steps: [{ id: r${i}, title: R, kind: rule, rule: refund-allowed, with: { customerId: c, paidBy: c, amount: "1.00", total: "1.00", refunded: "0.00", currency: EUR, status: paid } }], output: { note: "${(i === 0 ? '${input.note}' : `\${steps.s${i - 1}.output.note}`).repeat(2)}" } }`).join(', '),
    '{ note: "${steps.s19.output.note}" }',
  ],
  same: ['note: { type: string }', '{ id: rest, title: Rest, kind: wait, for: 1s }', '{ note: "${input.note}" }'],
}
const more = Object.entries(MORE).map(([id, [input, steps, output]]): [string, string] => [`workflows/${id}.yaml`, `id: ${id}\ntitle: ${id}\ntime_zone: UTC\ncase: { key: "\${run.id}" }\ntriggers: [{ id: by-hand, kind: manual }]\ninput: { type: object, properties: { ${input} }, required: [${[...input!.matchAll(/(\w+): \{/g)].map(([, name]) => name).join(', ')}] }\nsteps: [${steps}]\noutput: ${output}\ndeadline: 1d\n`])
const replaced = (path: string, from: string, to: string) => (files: Map<string, string>) => {
  const text = files.get(path)!
  if (!text.includes(from)) throw new Error(`${path} has no ${from}`)
  files.set(path, text.replace(from, () => to))
}

let t: TestInstallation
let business: FakeBusiness
let vendors: MadeUpVendors
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
let program: Program
let reader: Awaited<ReturnType<typeof addPerson>>
const start = (tryTimes?: Partial<TryTimes>) => t.start({ env: { ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }, ...(tryTimes && { tryTimes }) })
beforeAll(async () => {
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  business = await startFakeBusiness({ port: 0 })
  vendors = await startVendors()
  const ledgerly = (more: string) => `{ kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY }${more} }`
  const roles = 'roles: { administrator: { people: [owner@acme.test] }, finance-lead: { people: [lead@acme.test] }, finance-head: { people: [head@acme.test] } }'
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)}
  try-out:
    name: Try out
    features: [memory, organization_rules]
    timeZone: Europe/Berlin
    forTests: true
    ${roles}
    connections: { ledgerly: ${ledgerly(', test: true')}, ledgerly-live: ${ledgerly('')} }
    content: { places: { input: { email: hide } }, classes: [{ scheme: pspf, rules: [{ from: protected, systems: [] }] }] }
  accounts:
    name: Several accounts
    features: [connections]
    timeZone: Europe/Berlin
    forTests: true
    ${roles}
    connections: { ledgerly-north: ${ledgerly(', test: true')}, ledgerly-south: ${ledgerly(', test: true').replace(business.urls.ledgerly, 'http://127.0.0.1:1')} }
    connectionChoices: { refund_ledgerly: { usual: north, choices: { north: { connection: ledgerly-north }, south: { connection: ledgerly-south } } } }
  half:
    name: Half
    timeZone: Europe/Berlin
    forTests: true
    ${roles}
    connections: { ledgerly: ${ledgerly('')} }
  made:
    name: A system for each try
    timeZone: Europe/Berlin
    forTests: true
    ${roles}
    connections: { ledgerly: ${ledgerly(`, test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }`)}, away: ${ledgerly(', test: { worlds: "http://127.0.0.1:1/worlds", system: ledgerly }')}, other: ${ledgerly(`, test: { worlds: "${business.url}/_dev/worlds", system: payroll }`)} }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${vendors.address}/v1", key: none } }
  areas:
    try-out: { main: { connection: made-up, model: careful-1, prices: { input: "1.00", output: "5.00" } }, quick: { connection: made-up, model: quick-1, prices: { input: "0.10", output: "0.50" } } }
    half: { main: { connection: made-up, model: careful-1, prices: { input: "1.00", output: "5.00" } } }
    accounts: { main: { connection: made-up, model: careful-1, prices: { input: "1.00", output: "5.00" } }, quick: { connection: made-up, model: quick-1, prices: { input: "0.10", output: "0.50" } } }
    made: { main: { connection: made-up, model: careful-1, prices: { input: "1.00", output: "5.00" } } }
`)
  program = await start()
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  const code = await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)
  expect(code).toBe(0)
  await until('it is connected', () => studio.open === 1)
  reader = await addPerson(program, 'Olga', { 'try-out': ['operator', 'auditor'], half: ['auditor'], made: ['auditor'], accounts: ['auditor'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await server?.stop()
  await vendors?.close()
  await business?.stop()
})
afterEach(() => vendors.reset())

type Order = Parameters<MadeUpStudio['order']>[0] & { do: 'try' }
const order = (more: Partial<Order> = {}, archive = draft()): string =>
  studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 1, area: 'try-out', start: { workflow: 'practice' }, input: {}, ...more } as Order, archive)
/** The steps as a page has them: a step that comes again takes the place of the one before. */
function stepsOf(id: string): Map<string, TryStep> {
  const steps = new Map<string, TryStep>()
  for (const said of studio.progress.get(id) ?? []) for (const step of TryProgress.parse(said).steps) steps.set(step.key, step)
  return steps
}
const step = (id: string, key: string) => stepsOf(id).get(key)
const saidOf = (id: string) => (studio.progress.get(id) ?? []).flatMap(({ said }) => said)
/** Waits for something a run of the draft comes to, and says at once when the run is over without it. */
const comesTo = (id: string, what: string, holds: () => boolean) =>
  until(what, () => {
    if (holds()) return true
    if (studio.answers.has(id)) throw new Error(`It is over before this: ${what}. ${JSON.stringify(studio.answers.get(id))}`)
    return false
  })
const waits = (id: string, key: string) => comesTo(id, `${key} waits`, () => step(id, key)?.state === 'waiting')
const answered = async (id: string): Promise<StudioLinkAnswer> => {
  await until('the order is answered', () => studio.answers.has(id), 30_000)
  return studio.answers.get(id)![0]!
}
const resultOf = async (id: string): Promise<TryResult> => {
  const answer = await answered(id)
  if ('failed' in answer) throw new Error(JSON.stringify(answer))
  return TryResult.parse(answer.result)
}
const say = async (id: string, what: TrySaid | object): Promise<string | null> => {
  const number = studio.say(id, what)
  await until('the Runtime has heard it', () => saidOf(id).some((one) => one.number === number))
  return saidOf(id).find((one) => one.number === number)!.problem
}
const openAsk = (id: string, key: string) => step(id, key)!.asks.find(({ state }) => state === 'open')!
const callsTo = (invoiceId: string, method = 'POST') => business.calls.filter((one) => one.method === method && (JSON.stringify(one).includes(invoiceId)))

describe('one run of a draft', () => {
  test('its first step is told at once; the person answers for everybody, ends each wait, and the action is done in the test system', async () => {
    const invoiceId = await newInvoice(business)
    const began = performance.now()
    const id = order({ input: { invoiceId, amount: '900.00' } })
    await comesTo(id, 'the first step is told', () => stepsOf(id).size > 0)
    expect(performance.now() - began).toBeLessThan(5_000)

    await waits(id, 'pause')
    expect(step(id, 'look')).toMatchObject({
      id: 'look', kind: 'read', state: 'done', input: { value: { invoiceId } }, output: { value: { total: '1500.00' } }, waits: null,
      tools: [{ kind: 'read', id: 'get-invoice', state: 'done', input: { value: { invoiceId } }, output: { value: { status: 'paid' } } }],
    })
    expect(step(id, 'pause')).toMatchObject({ waits: { for: 'time' }, endedAt: null })
    expect(await say(id, { do: 'go_on', step: 'pause' })).toBeNull()

    await waits(id, 'paid')
    expect(step(id, 'paid')!.waits).toEqual({ for: 'event', event: 'bank-told', brings: { type: 'object', properties: { by: { type: 'string' } }, required: ['by'] } })
    expect(await say(id, { do: 'go_on', step: 'paid' })).toBe('The event does not bring what the step takes from it: The field "by" is missing.')
    expect(await say(id, { do: 'go_on', step: 'paid', brings: { by: 'transfer' } })).toBeNull()

    await comesTo(id, 'it asks', () => (step(id, 'why')?.asks.length ?? 0) > 0)
    const question = openAsk(id, 'why')
    expect(question).toMatchObject({ role: 'finance-lead', about: { kind: 'question', text: 'Why?', form: { properties: { note: { type: 'string' } } } } })
    expect(await say(id, { do: 'answer', ask: question.id, answer: {} })).toBe('The answer does not fit the form. "note": This needs an answer.')
    expect(await say(id, { do: 'answer', ask: question.id, answer: { note: 'It was late' } })).toBeNull()

    await comesTo(id, 'it asks whether to book', () => (step(id, 'book')?.asks.length ?? 0) > 0)
    const approval = openAsk(id, 'book')
    expect(approval).toMatchObject({ role: 'finance-lead', title: 'Book a refund', about: { kind: 'approval', action: 'book-refund', input: { value: { invoiceId, amount: '900.00', reason: 'other' } }, amount: { value: '900', currency: 'EUR' }, effect: 'final', because: '${input.amount} > 500', given: 0, needed: 1 } })
    expect(refundsOf(business, invoiceId)).toEqual([])
    expect(await say(id, { do: 'decide', ask: approval.id, answer: 'yes', reason: null })).toBeNull()

    const result = await resultOf(id)
    expect(result).toMatchObject({ state: 'done', problem: null, output: { value: { by: 'transfer', why: 'It was late', total: '1500.00' } } })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
    expect([...stepsOf(id).values()].map(({ key, state }) => [key, state])).toEqual([['look', 'done'], ['pause', 'done'], ['paid', 'done'], ['why', 'done'], ['book', 'done']])
    expect(step(id, 'book')!.asks).toMatchObject([{ state: 'given', about: { given: 1 } }])
    // what a person says after the end changes nothing
    expect((await runsIn('try-out')).find((run) => run.id === id)).toMatchObject({ isTest: true, state: 'done', startedBy: { kind: 'api', id: 'studio' }, release: { version: expect.stringMatching(/^1\.\d+\.\d+\+draft\.[0-9a-f]{16}$/) } })
  }, 60_000)

  test('a step that would hand on too much says so, and the largest value before it is told in short', async () => {
    const id = order({ start: { workflow: 'twice' }, input: { note: 'x'.repeat(1_000) } })
    const problem = { code: 'value_too_large', message: expect.stringContaining('This would hold more than 20 million characters') }
    expect(await resultOf(id)).toMatchObject({ state: 'failed', problem })
    expect([step(id, 's13')?.state, step(id, 's14'), step(id, 's15')]).toEqual(['done', expect.objectContaining({ state: 'failed', problem: expect.objectContaining(problem) }), undefined])
  }, 60_000)

  test('nobody of the area is asked, nobody of them can answer, and the draft stands in no list of releases', async () => {
    const id = await untilWhy()
    const lead = await addPerson(program, 'Lea', { 'try-out': ['finance-lead', 'finance-head', 'operator', 'administrator'] })
    const { store, questions } = program.runtime
    expect(await store.inArea('try-out', (tx) => listInbox(tx, { personId: lead.id, who: ['finance-lead', 'finance-head', 'operator', 'administrator'] }))).toEqual([])
    expect((await questions.answer({ areaId: 'try-out', questionId: openAsk(id, 'why').id, person: lead.id, answer: { note: 'me' } })).kind).toBe('refused')
    expect(await store.inArea('try-out', (tx) => listReleases(tx))).toEqual([])
    expect(await stopped(id)).toBe('canceled')
  }, 60_000)

  test('a no needs a reason, and with it the action is not done; what was decided cannot be decided again', async () => {
    const invoiceId = await newInvoice(business)
    const id = order({ start: { workflow: 'short' }, input: { invoiceId, amount: '900.00' } })
    await comesTo(id, 'it asks', () => asksOf(id, 'book') > 0)
    const { id: ask } = openAsk(id, 'book')
    expect(await say(id, { do: 'decide', ask: 'another', answer: 'yes', reason: null })).toBe('This try has not asked that.')
    expect(await say(id, { do: 'decide', ask, answer: 'no', reason: null })).toContain('A no needs a reason')
    expect(await say(id, { do: 'dance' })).toContain('does not know what this means')
    expect(await say(id, { do: 'go_on', step: 'book' })).toBe('The step "book" waits for no time and no event.')
    studio.say(id, { do: 'decide', ask, answer: 'no', reason: 'Too much' })
    expect(await resultOf(id)).toMatchObject({ state: 'failed', problem: { code: 'approval_refused', message: expect.stringContaining('Too much'), step: 'book' } })
    expect(step(id, 'book')).toMatchObject({ state: 'failed', asks: [{ state: 'refused' }], tools: [{ state: 'refused' }] })
    expect(refundsOf(business, invoiceId)).toEqual([])
  }, 60_000)

  test('an action that says for whom it is works for somebody made up who may start it by hand, and one that only the clock starts for nobody (FIN-7)', async () => {
    const asks = (files: Map<string, string>) => {
      replaced('ontology/actions/book-refund.yaml', '  required: [invoiceId, amount, reason]', '    askedBy: { type: string, from_person: email }\n  required: [invoiceId, amount, reason, askedBy]')(files)
      // as in the area, whoever starts it has to be somebody who may do it
      files.set('policies/people.cedar', 'permit (principal in Role::"operator", action in [Action::"get-invoice", Action::"book-refund"], resource);\n')
    }
    const invoiceId = await newInvoice(business)
    const id = order({ start: { workflow: 'short' }, input: { invoiceId, amount: '900.00' } }, draft(asks))
    await comesTo(id, 'it asks', () => asksOf(id, 'book') > 0)
    expect(openAsk(id, 'book').about).toMatchObject({ action: 'book-refund', input: { value: { invoiceId, askedBy: 'somebody@example.test' } } })
    studio.say(id, { do: 'decide', ask: openAsk(id, 'book').id, answer: 'yes', reason: null })
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])

    const other = await newInvoice(business)
    const alone = order({ start: { workflow: 'short' }, input: { invoiceId: other, amount: '900.00' } }, draft((files) => {
      asks(files)
      files.set('workflows/short.yaml', files.get('workflows/short.yaml')!.replace(/^triggers: .*$/m, 'triggers: [{ id: by-program, kind: api }]'))
    }))
    expect(await resultOf(alone)).toMatchObject({ state: 'failed', problem: { code: 'no_person', message: expect.stringContaining('this run works for nobody'), step: 'book' } })
    expect(refundsOf(business, other)).toEqual([])
  }, 60_000)

  test('two people have to say yes: the person says it twice', async () => {
    const invoiceId = await newInvoice(business)
    const id = order({ start: { workflow: 'short' }, input: { invoiceId, amount: '900.00' } }, draft(replaced('ontology/actions/book-refund.yaml', 'by: role:finance-lead,', 'by: role:finance-lead, people: 2,')))
    await comesTo(id, 'it asks', () => asksOf(id, 'book') > 0)
    const { id: ask, about } = openAsk(id, 'book')
    expect(about).toMatchObject({ given: 0, needed: 2 })
    expect(await say(id, { do: 'decide', ask, answer: 'yes', reason: null })).toBeNull()
    await comesTo(id, 'one yes is told', () => openAsk(id, 'book').about.kind === 'approval' && (openAsk(id, 'book').about as { given: number }).given === 1)
    expect(refundsOf(business, invoiceId)).toEqual([])
    studio.say(id, { do: 'decide', ask, answer: 'yes', reason: null })
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
  }, 60_000)

  test('an agent alone, and a workflow that starts another one', async () => {
    const answer = { invoiceId: 'inv-1', amount: '5.00', reason: 'late' }
    vendors.plan({ kind: 'text', text: [JSON.stringify(answer)] })
    const id = order({ start: { agent: 'letter-reader' }, input: { customerId: 'cus-1001', letter: 'I want my money back.' } })
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { answer } } })
    expect([...stepsOf(id).values()]).toMatchObject([{ key: 'agent', kind: 'agent', state: 'done', models: [{ role: 'main', model: 'careful-1', inputTokens: 1000, outputTokens: 25, failure: null }] }])

    const invoiceId = await newInvoice(business)
    const outer = order({ start: { workflow: 'outer' }, input: { invoiceId, amount: '900.00' } })
    await comesTo(outer, 'the inner run asks', () => asksOf(outer, 'inside>book') > 0)
    expect([...stepsOf(outer).keys()]).toEqual(['inside', 'inside>book'])
    studio.say(outer, { do: 'decide', ask: openAsk(outer, 'inside>book').id, answer: 'yes', reason: null })
    expect(await resultOf(outer)).toMatchObject({ state: 'done' })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
  }, 60_000)
})

describe('an agent with helpers', () => {
  /** The lead asks the clerk, and only the clerk pays back. From 500 euros on, the head of finance has to agree. */
  const withTeam = (change: (files: Map<string, string>) => void = () => {}) =>
    draft((files) => {
      const agent = (id: string, more: string) => files.set(`agents/${id}.yaml`, `id: ${id}\ntitle: ${id}\nrole: You pay money back.\ninstructions: Do it.\nmodel: main\nmode: act\n${more}
input: { type: object, properties: { invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR }, reason: { type: string } }, required: [invoiceId, amount, reason] }
output: { type: object, properties: { refund: { type: string } }, required: [refund] }\nbudget: { money: { amount: "1.00", currency: EUR } }\nmax_model_calls: 6\nmax_answer_tokens: 1000\nmax_tool_calls: 6\ntimeout: 5m\n`)
      agent('lead', 'tools: []\nteam: { helpers: [{ agent: clerk, hands_over: [invoice] }], tools: [action:book-refund] }')
      agent('clerk', 'tools: [action:book-refund]')
      files.set('policies/team.cedar', ['lead', 'clerk'].map((id) => `permit (principal == Agent::"${id}", action == Action::"book-refund", resource);\n`).join(''))
      const workflow = (id: string, step: string) => files.set(`workflows/${id}.yaml`, `id: ${id}\ntitle: ${id}\ntime_zone: UTC\ncase: { key: "\${run.id}" }\ntriggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR } }, required: [invoiceId, amount] }\nsteps: [{ id: assess, title: Assess, ${step} }]\noutput: { refund: "\${steps.assess.output.refund}" }\ndeadline: 1d\n`)
      workflow('team', 'kind: agent, agent: lead, with: { invoiceId: "${input.invoiceId}", amount: "${input.amount}", reason: late }, retry: { attempts: 2, wait: 1s, errors: any_error }')
      workflow('alone', 'kind: agent, agent: clerk, with: { invoiceId: "${input.invoiceId}", amount: "${input.amount}", reason: late }, retry: { attempts: 2, wait: 1s, errors: any_error }')
      workflow('around', 'kind: workflow, workflow: team, with: { invoiceId: "${input.invoiceId}", amount: "${input.amount}" }')
      change(files)
    })
  const says = (refund: string) => ({ kind: 'text' as const, text: [JSON.stringify({ refund })] })
  const calls = (name: string, invoiceId: string, amount = '900.00') => ({ kind: 'tool' as const, name, input: JSON.stringify({ invoiceId, amount, reason: 'late' }) })
  const asks = (id: string, key: string) => comesTo(id, `${key} asks`, () => (step(id, key)?.asks ?? []).some(({ state }) => state === 'open'))
  const decides = (id: string, key: string, answer: 'yes' | 'no', reason: string | null = null) => say(id, { do: 'decide', ask: openAsk(id, key).id, answer, reason })
  const [ONE_CALL, NO_ANSWER] = ['0.001125', { kind: 'error' as const, status: 400, message: 'made up' }]

  test('a helper is told as an entry of its own, and what it asks for is asked there', async () => {
    const invoiceId = await newInvoice(business)
    vendors.plan(calls('clerk', invoiceId), calls('book-refund', invoiceId), says('booked'), says('all is done'))
    const id = order({ start: { agent: 'lead' }, input: { invoiceId, amount: '900.00', reason: 'late' } }, withTeam())
    await asks(id, 'agent/clerk/1')
    expect([...stepsOf(id).keys()]).toEqual(['agent', 'agent/clerk/1'])
    expect(step(id, 'agent')).toMatchObject({ state: 'running', asks: [], tools: [] })
    const input = { value: { invoiceId, amount: '900.00', reason: 'late' } }
    const open = step(id, 'agent/clerk/1')!
    expect(open).toMatchObject({
      id: 'clerk', kind: 'agent', state: 'running', endedAt: null, input, output: null, problem: null, costUsd: ONE_CALL, waits: null, leftOut: 0,
      models: [{ role: 'main', model: 'careful-1', costUsd: ONE_CALL }], tools: [{ id: 'book-refund', state: 'asked' }], asks: [{ role: 'finance-lead', state: 'open', about: { kind: 'approval', given: 0, needed: 1 } }],
    })
    expect(Date.parse(open.startedAt!)).toBeGreaterThanOrEqual(Date.parse(step(id, 'agent')!.startedAt!))
    expect(refundsOf(business, invoiceId)).toEqual([])
    // it waits for no time and no event
    expect(await say(id, { do: 'go_on', step: 'agent/clerk/1' })).toBe('The step "agent/clerk/1" waits for no time and no event.')
    expect(await decides(id, 'agent/clerk/1', 'yes')).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { answer: { refund: 'all is done' } } } })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
    const ended = step(id, 'agent/clerk/1')!
    expect(ended).toMatchObject({ state: 'done', startedAt: open.startedAt, input, output: { value: { refund: 'booked' } }, problem: null, costUsd: '0.00225', tools: [{ id: 'book-refund', state: 'done' }], asks: [{ state: 'given' }] })
    expect(Date.parse(ended.endedAt!)).toBeGreaterThanOrEqual(Date.parse(ended.startedAt!))
    // the step costs what its agent and the helper cost together
    expect(step(id, 'agent')).toMatchObject({ state: 'done', costUsd: '0.0045', asks: [], tools: [] })
  }, 60_000)

  test('each call of a helper has its own entry, in a run that another workflow started, and a "no" goes to the one that was asked', async () => {
    const invoiceId = await newInvoice(business)
    vendors.plan(calls('clerk', invoiceId), calls('book-refund', invoiceId), says('refused'), calls('clerk', invoiceId, '20.00'), calls('book-refund', invoiceId, '20.00'), says('booked'), says('half of it'))
    const id = order({ start: { workflow: 'around' }, input: { invoiceId, amount: '900.00' } }, withTeam())
    await asks(id, 'assess>assess/clerk/1')
    expect(await decides(id, 'assess>assess/clerk/1', 'no', 'Not so much')).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { refund: 'half of it' } } })
    expect([...stepsOf(id).values()].map(({ key, id: name, state }) => [key, name, state])).toEqual([
      ['assess', 'assess', 'done'], ['assess>assess', 'assess', 'done'], ['assess>assess/clerk/1', 'clerk', 'done'], ['assess>assess/clerk/2', 'clerk', 'done'],
    ])
    expect(step(id, 'assess>assess/clerk/1')).toMatchObject({ output: { value: { refund: 'refused' } }, asks: [{ state: 'refused' }], tools: [{ state: 'refused' }] })
    expect(step(id, 'assess>assess/clerk/2')).toMatchObject({ input: { value: { amount: '20.00' } }, output: { value: { refund: 'booked' } }, asks: [], tools: [{ state: 'done' }] })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
  }, 60_000)

  test('an agent that begins anew after an error: what it and its helper do then is told and asked too', async () => {
    const [invoiceId, other] = [await newInvoice(business), await newInvoice(business)]
    vendors.plan(calls('clerk', invoiceId, '20.00'), says('nothing to do'), NO_ANSWER, calls('clerk', invoiceId), calls('book-refund', invoiceId), says('booked'), says('all is done'))
    const id = order({ start: { workflow: 'team' }, input: { invoiceId, amount: '900.00' } }, withTeam())
    await asks(id, 'assess/attempt-2/clerk/1')
    expect(await decides(id, 'assess/attempt-2/clerk/1', 'yes')).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect([...stepsOf(id).values()].map(({ key, id: name, state }) => [key, name, state])).toEqual([['assess', 'assess', 'done'], ['assess/clerk/1', 'clerk', 'done'], ['assess/attempt-2/clerk/1', 'clerk', 'done']])
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
    expect(step(id, 'assess')!.models.map(({ failure }) => failure !== null)).toEqual([false, true, false, false])

    vendors.plan(NO_ANSWER, calls('book-refund', other), says('booked'))
    const alone = order({ start: { workflow: 'alone' }, input: { invoiceId: other, amount: '900.00' } }, withTeam())
    await asks(alone, 'assess')
    expect(await decides(alone, 'assess', 'yes')).toBeNull()
    expect(await resultOf(alone)).toMatchObject({ state: 'done' })
    expect([...stepsOf(alone).keys()]).toEqual(['assess'])
    expect(step(alone, 'assess')).toMatchObject({ tools: [{ id: 'book-refund', state: 'done' }], asks: [{ state: 'given' }] })
    expect(step(alone, 'assess')!.models.length).toBe(3)
    expect(refundsOf(business, other)).toEqual(['booked'])
  }, 60_000)

  test('a helper that is refused before it begins, one that fails, and one whose try is ended', async () => {
    const invoiceId = await newInvoice(business)
    vendors.plan({ kind: 'tool', name: 'clerk', input: '{ "invoiceId": 5 }' }, calls('clerk', invoiceId), NO_ANSWER, says('no refund'))
    const id = order({ start: { workflow: 'team' }, input: { invoiceId, amount: '900.00' } }, withTeam())
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    const [refused, failed] = [step(id, 'assess/clerk/1')!, step(id, 'assess/clerk/2')!]
    expect(refused).toMatchObject({ state: 'failed', input: { value: { invoiceId: 5 } }, output: null, costUsd: '0', models: [] })
    expect(refused.problem!.message).not.toBe('')
    expect(failed).toMatchObject({ state: 'failed', output: null, costUsd: '0' })
    expect(failed.problem!.message).not.toBe('')
    expect(failed.models.length).toBe(1)

    vendors.reset()
    vendors.plan(calls('clerk', invoiceId), calls('book-refund', invoiceId))
    const left = order({ start: { workflow: 'team' }, input: { invoiceId, amount: '900.00' } }, withTeam())
    await asks(left, 'assess/clerk/1')
    expect(await stopped(left)).toBe('canceled')
    expect(refundsOf(business, invoiceId)).toEqual([])
  }, 60_000)

  test('a try that nobody ended in time: its step and the helper in it are told as ended, and what was asked is withdrawn', async () => {
    const invoiceId = await newInvoice(business)
    await program.stop()
    program = await start({ longestMs: 4_000 })
    try {
      vendors.plan(calls('clerk', invoiceId), calls('book-refund', invoiceId))
      const id = order({ start: { workflow: 'around' }, input: { invoiceId, amount: '900.00' } }, withTeam())
      await asks(id, 'assess>assess/clerk/1')
      expect(await resultOf(id)).toMatchObject({ state: 'canceled', problem: { message: 'Nobody ended this try within a day.' } })
      expect([...stepsOf(id).values()].map(({ key, state }) => [key, state])).toEqual([['assess', 'canceled'], ['assess>assess', 'canceled'], ['assess>assess/clerk/1', 'canceled']])
      const { endedAt, output, problem, asks: asked } = step(id, 'assess>assess/clerk/1')!
      expect({ endedAt, output, problem, asked }).toMatchObject({ endedAt: step(id, 'assess>assess')!.endedAt, output: null, problem: null, asked: [{ state: 'withdrawn' }] })
      expect(refundsOf(business, invoiceId)).toEqual([])
    } finally {
      await program.stop()
      program = await start()
    }
  }, 90_000)

  test('two people for what a helper asks', async () => {
    const invoiceId = await newInvoice(business)
    vendors.plan(calls('clerk', invoiceId), calls('book-refund', invoiceId), says('booked'), says('all is done'))
    const id = order({ start: { workflow: 'team' }, input: { invoiceId, amount: '900.00' } }, withTeam(replaced('ontology/actions/book-refund.yaml', 'by: role:finance-lead,', 'by: role:finance-lead, people: 2,')))
    await asks(id, 'assess/clerk/1')
    expect(openAsk(id, 'assess/clerk/1').about).toMatchObject({ given: 0, needed: 2 })
    expect(await decides(id, 'assess/clerk/1', 'yes')).toBeNull()
    await comesTo(id, 'one yes is told', () => (step(id, 'assess/clerk/1')!.asks[0]!.about as { given: number }).given === 1)
    expect(refundsOf(business, invoiceId)).toEqual([])
    expect(await decides(id, 'assess/clerk/1', 'yes')).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
  }, 60_000)
})

describe('what a draft reaches', () => {
  const refusal = (name: string) => `The connection "${name}" is not marked as one for tests in this area, and a draft that somebody tries reaches no other.`

  test('no connection that is not marked for tests: neither with a read nor with an action, and nothing leaves', async () => {
    const [one, other] = [await newInvoice(business), await newInvoice(business)]
    const before = business.calls.length
    const read = order({ area: 'half', input: { invoiceId: one, amount: '10.00' } })
    expect(await resultOf(read)).toMatchObject({ state: 'failed', problem: { code: 'no_access', message: refusal('ledgerly'), step: 'look' } })
    const act = order({ area: 'half', start: { workflow: 'short' }, input: { invoiceId: other, amount: '10.00' } })
    expect(await resultOf(act)).toMatchObject({ state: 'failed', problem: { code: 'no_access', message: refusal('ledgerly'), step: 'book' } })
    expect(business.calls.length).toBe(before)
  }, 60_000)

  test('a changed draft that names another connection of the area reaches it no more than the first one', async () => {
    const invoiceId = await newInvoice(business)
    const before = business.calls.length
    const changed = draft((files) => {
      replaced('ontology/actions/book-refund.yaml', 'connection: ledgerly', 'connection: ledgerly-live')(files)
      replaced('connections.yaml', 'connections:\n', 'connections:\n  ledgerly-live: { kind: http, title: The real one, access: itself }\n')(files)
    })
    const id = order({ start: { workflow: 'short' }, input: { invoiceId, amount: '10.00' } }, changed)
    expect(await resultOf(id)).toMatchObject({ state: 'failed', problem: { code: 'no_access', message: refusal('ledgerly-live') } })
    expect(business.calls.length).toBe(before)
    expect(refundsOf(business, invoiceId)).toEqual([])
  }, 60_000)

  test('of several accounts under one name the usual one (TOL-2), and the run says which one it was', async () => {
    const invoiceId = await newInvoice(business)
    const id = order({ area: 'accounts', start: { workflow: 'short' }, input: { invoiceId, amount: '10.00' } })
    // the other one leads nowhere
    expect(await resultOf(id)).toMatchObject({ state: 'done', problem: null })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
    expect(await runsIn('accounts')).toMatchObject([{ id, isTest: true, connections: [{ name: 'ledgerly', key: 'north' }] }])
  })

  test('no area for real work, no order without its sign, and no draft that cannot run', async () => {
    const failed = async (more: Partial<Order>, archive?: Uint8Array) => {
      const answer = await answered(order({ input: { invoiceId: 'inv-1', amount: '1.00' }, ...more }, archive))
      return 'failed' in answer ? [answer.failed, answer.message] : answer
    }
    expect(await failed({ area: 'finance' })).toEqual(['area_not_for_tests', expect.stringContaining('is for real work')])
    expect(await failed({ area: 'nowhere' })).toEqual(['area_unknown', expect.any(String)])
    expect(await failed({ start: { workflow: 'dance' } })).toEqual(['package_refused', 'The draft has no workflow "dance".'])
    expect(await failed({ start: { agent: 'dancer' } })).toEqual(['package_refused', 'The draft has no agent "dancer".'])
    expect(await failed({}, draft(replaced('workflows/practice.yaml', 'read: get-invoice', 'read: get-nothing')))).toEqual(['package_refused', expect.stringMatching(/ workflows\/practice\.yaml:\d+: /)])
    // also a comment that turns the text around it: the person who reads the draft sees another one
    expect(await failed({}, draft(replaced('workflows/practice.yaml', 'id: practice', '# It reads \u202eeciovni eht\nid: practice')))).toEqual(['package_refused', expect.stringMatching(/ workflows\/practice\.yaml:\d+: This line holds a sign that nobody sees.*U\+202E\.$/)])
    expect(await failed({}, new Uint8Array([1, 2, 3]))).toEqual(['package_refused', expect.any(String)])
    expect(await failed({ input: { invoiceId: 'inv-1' } })).toEqual(['input_refused', 'The input does not fit: The field "amount" is missing.'])
    expect(await failed({ input: null })).toEqual(['input_refused', expect.stringContaining('"invoiceId" is missing')])
    expect(await failed({ model: 'huge' })).toEqual(['input_refused', 'The settings of the Runtime name no model "huge" for the area "try-out".'])
  }, 60_000)

  test('the rules of the draft for its texts hold from its first word on, although nobody has installed it yet', async () => {
    const withRules = (then: string) => draft(replaced('agent-package.yaml', 'owner: role:finance-head', `owner: role:finance-head\ncontent_rules: { data: [{ kinds: [phone], places: [input], then: ${then} }] }`))
    const start = { start: { workflow: 'same' }, input: { note: 'Call +49 170 5551234' } }
    expect(await answered(order(start, withRules('refuse')))).toMatchObject({ failed: 'input_refused', message: 'The input has something in it that the rules of the area do not let in: 1 phone number.' })
    const noteOf = async (archive?: Uint8Array) => ((await resultOf(order(start, archive))).output as { value: { note: string } }).value.note
    expect(await noteOf(withRules('hide'))).toMatch(/^Call \[phone 1 \w+\]$/)
    expect(await noteOf()).toBe('Call +49 170 5551234')
  }, 60_000)

  test('Studio hears nothing of a try with a class that may not go there (GRD-3), also when a person gives it the class in the middle', async () => {
    const SAYS = 'PROTECTED\n\nThe convoy leaves at seven.\n\nPROTECTED'
    const told = (id: string) => JSON.stringify([studio.progress.get(id) ?? [], studio.answers.get(id) ?? []])
    const first = order({ start: { workflow: 'same' }, input: { note: SAYS } })
    expect(await answered(first)).toMatchObject({ failed: 'could_not_run' })
    expect(told(first)).not.toContain('convoy')

    const id = order({ input: { invoiceId: await newInvoice(business), amount: '20.00' } })
    await waits(id, 'pause')
    await say(id, { do: 'go_on', step: 'pause' })
    await waits(id, 'paid')
    studio.say(id, { do: 'go_on', step: 'paid', brings: { by: SAYS } })
    expect(await answered(id)).toMatchObject({ failed: 'could_not_run', message: expect.stringContaining('The try was ended, and Studio hears nothing of it.') })
    expect(told(id)).not.toContain('convoy')
    expect((await runsIn('try-out')).find((run) => run.id === id)).toMatchObject({ isTest: true, state: 'canceled' })
  }, 60_000)
})

describe('a connection whose settings say where a system is made for each try', () => {
  const INVOICE = 'inv-1001'
  const worlds = async (): Promise<Array<{ id: string; url: string }>> => ((await (await fetch(`${business.url}/_dev/worlds`)).json()) as { worlds: Array<{ id: string; url: string }> }).worlds
  const refundsIn = async (url: string) => ((await (await fetch(`${url}/_dev/state`)).json()) as { ledgerly: { refunds: Array<{ invoiceId: string }> } }).ledgerly.refunds.filter(({ invoiceId }) => invoiceId === INVOICE).length
  const book = { area: 'made', start: { workflow: 'short' }, input: { invoiceId: INVOICE, amount: '20.00' } }

  test('two tries of the same work: each has its own, and the system at the address of the connection hears nothing', async () => {
    const [before, calls] = [await worlds(), business.calls.length]
    const results = await Promise.all([order(book), order(book)].map(resultOf))
    expect(results.map(({ state }) => state)).toEqual(['done', 'done'])
    const made = (await worlds()).filter(({ id }) => !before.some((one) => one.id === id))
    expect(made.length).toBe(2)
    expect(await Promise.all(made.map(({ url }) => refundsIn(url)))).toEqual([1, 1])
    expect(business.calls.length).toBe(calls)
  }, 60_000)

  test('all steps of a try are in the same one, also those of a workflow that it starts and those after a restart; who goes on from it is there too', async () => {
    const before = await worlds()
    const first = await untilWhy({ area: 'made', input: { invoiceId: INVOICE, amount: '20.00' } })
    await program.stop()
    program = await start()
    studio.endLeases()
    await until('the program goes on', () => studio.open === 1)
    await say(first, { do: 'answer', ask: openAsk(first, 'why').id, answer: { note: 'Broken' } })
    expect(await resultOf(first)).toMatchObject({ state: 'done' })
    const news = async () => (await worlds()).filter(({ id }) => !before.some((one) => one.id === id))
    const [world, ...more] = await news()
    expect(more).toEqual([])
    expect(await refundsIn(world!.url)).toBe(1)

    // the refund of the first try is there, so the check of the package finds two of them
    const again = order({ area: 'made', input: { invoiceId: INVOICE, amount: '20.00' }, from: { order: first, step: 'book' } })
    await until('it books there too', async () => (await refundsIn(world!.url)) === 2)
    studio.stopOrder(again)
    expect((await news()).length).toBe(1)
    const outer = await resultOf(order({ ...book, start: { workflow: 'outer' } }))
    expect(outer.state).toBe('done')
    expect((await news()).length).toBe(2)
    await over(again, 'canceled', 'made')
  }, 90_000)

  test('when none can be made, nothing is sent, and no message names an address', async () => {
    const calls = business.calls.length
    const through = (connection: string) => draft((files) => {
      replaced('ontology/actions/book-refund.yaml', 'connection: ledgerly', `connection: ${connection}`)(files)
      replaced('connections.yaml', 'connections:\n', `connections:\n  ${connection}: { kind: http, title: Another one, access: itself }\n`)(files)
    })
    for (const name of ['away', 'other']) {
      const result = await resultOf(order(book, through(name)))
      expect(result).toMatchObject({ state: 'failed', problem: { code: 'no_test_system', message: `The connection "${name}" has a system for each try, and none could be made now. The log of the Runtime says why.`, step: 'book' } })
      expect(JSON.stringify(result)).not.toContain('127.0.0.1')
    }
    expect(business.calls.length).toBe(calls)
  }, 60_000)

  test('a day after the last try in them they are taken away, and nobody goes on from there', async () => {
    const before = await worlds()
    const done = order(book)
    await resultOf(done)
    const open = await untilWhy({ area: 'made', input: { invoiceId: INVOICE, amount: '20.00' } })
    const left = async () => (await worlds()).filter(({ id }) => !before.some((one) => one.id === id)).length
    expect(await left()).toBe(2)
    await program.stop()
    program = await start({ systemsMs: 0 })
    studio.endLeases()
    await until('that of the try that is over is gone', async () => (await left()) < 2)
    expect(await left()).toBe(1)
    expect(await answered(order({ ...book, from: { order: done, step: 'book' } }))).toMatchObject({ failed: 'input_refused', message: expect.stringContaining('are gone') })
    studio.stopOrder(open)
    await over(open, 'canceled', 'made')
  }, 90_000)
})

describe('pinned answers (FLW-10)', () => {
  const LISTED = { items: [{ id: 'inv-1', total: '99.00', currency: 'EUR', status: 'paid', description: 'A lamp' }] }
  const INVOICE = { id: 'inv-1', customerId: 'cus-1001', total: '99.00', currency: 'EUR', status: 'paid', refunded: '0.00' }
  const pins = (steps: Record<string, unknown>, reads: Record<string, unknown> = {}) => ({ steps: Object.entries(steps).map(([step, output]) => ({ step, output })), reads: Object.entries(reads).map(([read, output]) => ({ read, output })) }) as Order['pins']
  const statesOf = (id: string) => [...stepsOf(id).values()].map(({ key, state }) => [key, state])

  test('stand there in place of a read, an event and a person; the action is asked for and done as always, and the record says what was pinned', async () => {
    const invoiceId = await newInvoice(business)
    const id = order({ link: 5, input: { invoiceId, amount: '900.00' }, pins: pins({ look: INVOICE, paid: { by: 'cash' }, why: { note: 'Broken' } }) })
    await waits(id, 'pause')
    expect(step(id, 'look')).toMatchObject({ state: 'pinned', startedAt: null, input: null, output: { value: INVOICE }, tools: [], asks: [] })
    expect(await say(id, { do: 'go_on', step: 'pause' })).toBeNull()
    await comesTo(id, 'it asks whether to book', () => asksOf(id, 'book') > 0)
    expect(refundsOf(business, invoiceId)).toEqual([])
    studio.say(id, { do: 'decide', ask: openAsk(id, 'book').id, answer: 'yes', reason: null })
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { value: { by: 'cash', why: 'Broken', total: '99.00' } } })
    expect(statesOf(id)).toEqual([['look', 'pinned'], ['pause', 'done'], ['paid', 'pinned'], ['why', 'pinned'], ['book', 'done']])
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
    const { record } = program.runtime
    const events = (await record.read({ areaId: 'try-out', runId: id, after: 0, limit: 500 })).map(({ event }) => event)
    expect(events.slice(0, 2)).toMatchObject([{ type: 'run.started' }, { type: 'answers.pinned', steps: ['look', 'paid', 'why'], reads: [] }])
  }, 60_000)

  test('of a system hold for the agent and for a step: nothing asks it, and each call says that it was pinned', async () => {
    const answer = { invoiceId: 'inv-1', amount: '0.00', reason: 'late' }
    vendors.plan({ kind: 'tool', name: 'list-invoices', input: '{"customerId":"cus-77"}' }, { kind: 'text', text: [JSON.stringify(answer)] })
    const before = business.calls.length
    const id = order({ link: 5, start: { workflow: 'refund' }, input: { letterId: 'l-7', customerId: 'cus-77', letter: 'Money back.' }, pins: pins({}, { 'list-invoices': LISTED }) })
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect(step(id, 'read-letter')).toMatchObject({ state: 'done', output: { value: answer }, tools: [{ kind: 'read', id: 'list-invoices', state: 'done', pinned: true, output: { value: LISTED } }] })
    expect(business.calls.length).toBe(before)
    // an agent alone has the pins of the systems too, and none of a step
    vendors.plan({ kind: 'tool', name: 'list-invoices', input: '{"customerId":"cus-77"}' }, { kind: 'text', text: [JSON.stringify(answer)] })
    const alone = order({ link: 5, start: { agent: 'letter-reader' }, input: { customerId: 'cus-77', letter: 'Money back.' }, pins: pins({}, { 'list-invoices': LISTED }) })
    expect(await resultOf(alone)).toMatchObject({ state: 'done' })
    expect([step(alone, 'agent')!.tools[0]!.pinned, business.calls.length]).toEqual([true, before])
  }, 60_000)

  test('hold in the runs that a step starts, each at its place: one letter of three has the answer, and two ask the model', async () => {
    const none = { invoiceId: 'none', amount: '0.00', reason: 'other' }
    const letters = [1, 2, 3].map((number) => ({ letterId: `pin-${number}`, customerId: 'cus-1001', letter: 'Money back, please.' }))
    vendors.plan(...[1, 2].map((): VendorPlan => ({ kind: 'text', text: [JSON.stringify(none)] })))
    const id = order({ link: 5, start: { workflow: 'letters-of-a-day' }, input: { day: '2026-12-01', letters }, pins: pins({ 'one-letter/2>read-letter': none }) })
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect([1, 2, 3].map((number) => [step(id, `one-letter/${number}>read-letter`)!.state, step(id, `one-letter/${number}>read-letter`)!.models.length])).toEqual([['done', 1], ['pinned', 0], ['done', 1]])
  }, 60_000)

  test('in a try that begins in the middle, those of the steps before and of the step itself do not count', async () => {
    const invoiceId = await newInvoice(business)
    const mine = pins({ look: INVOICE, paid: { by: 'cash' }, why: { note: 'Broken' } })
    const first = order({ link: 5, input: { invoiceId, amount: '20.00' }, pins: mine })
    await waits(first, 'pause')
    await say(first, { do: 'go_on', step: 'pause' })
    expect(await resultOf(first)).toMatchObject({ state: 'done' })
    const again = order({ link: 5, input: { invoiceId, amount: '20.00' }, from: { order: first, step: 'why' }, pins: pins({ look: { ...INVOICE, total: '1.00' }, paid: { by: 'card' }, why: { note: 'Late' } }) })
    await comesTo(again, 'it asks', () => asksOf(again, 'why') > 0)
    expect(statesOf(again)).toEqual([['look', 'taken_over'], ['pause', 'taken_over'], ['paid', 'taken_over'], ['why', 'waiting']])
    expect([step(again, 'look')!.output, step(again, 'paid')!.output]).toMatchObject([{ value: { total: '99.00' } }, { value: { by: 'cash' } }])
    expect(await stopped(again)).toBe('canceled')
  }, 60_000)

  test('that cannot hold in this draft are refused with words, before anything is done', async () => {
    const refused = async (wrong: Order['pins'], more: Partial<Order> = {}) => {
      const id = order({ link: 5, input: { invoiceId: 'inv-1', amount: '1.00' }, pins: wrong, ...more })
      const answer = await answered(id)
      return 'failed' in answer ? [answer.failed, answer.message, stepsOf(id).size] : answer
    }
    const said = (text: string) => ['input_refused', expect.stringContaining(text), 0]
    expect(await refused(pins({ book: { id: 'x' } }))).toEqual(said('The pinned answer of the step "book" cannot be used: it changes something, or gives nothing.'))
    expect(await refused(pins({ dance: 1 }))).toEqual(said('The pinned answer of the step "dance" cannot be used: the draft does not have it. Take the pin out'))
    expect(await refused(pins({ look: { ...INVOICE, total: 'much' } }))).toEqual(said('The pinned answer of the step "look" cannot be used: it does not fit any more.'))
    expect(await refused(pins({}, { 'read-minds': 1 }))).toEqual(said('The pinned answer of the read "read-minds" cannot be used: the draft does not have it.'))
    expect(await refused(pins({ 'read-letter': {} }), { start: { agent: 'letter-reader' }, input: { customerId: 'c', letter: 'x' } })).toEqual(said('of the step "read-letter" cannot be used: the draft does not have it.'))
    expect(await refused(pins({ why: { note: 'x'.repeat(101) } }))).toEqual(said('it does not fit any more.'))
    expect(await refused(pins({}, { 'list-invoices': { items: Array.from({ length: 100 }, () => ({ ...LISTED.items[0]!, description: 'x'.repeat(1_100) })) } }))).toEqual(said('is too large: at most 100 KB can be pinned.'))
  }, 60_000)
})

describe('several tries', () => {
  test('the same work in two tries is done in each, and no try takes from the limits of the area', async () => {
    const invoiceId = await newInvoice(business)
    const archive = draft((files) => {
      replaced('ontology/actions/book-refund.yaml', 'max: "5000.00"', 'max: "300.00"')(files)
      replaced('ontology/actions/book-refund.yaml', '${output.refunded}) ==', '${output.refunded}) >=')(files)
    })
    const more = { start: { workflow: 'short' }, input: { invoiceId, amount: '200.00' } }
    const [one, other] = [await resultOf(order(more, archive)), await resultOf(order(more, archive))]
    expect([one.state, other.state]).toEqual(['done', 'done'])
    expect(refundsOf(business, invoiceId)).toEqual(['booked', 'booked'])
    // the limit itself holds
    const tooMuch = order({ ...more, input: { invoiceId, amount: '301.00' } }, archive)
    await until('it is over', () => studio.answers.has(tooMuch) || asksOf(tooMuch, 'book') > 0)
    expect(refundsOf(business, invoiceId).length).toBe(2)
    studio.stopOrder(tooMuch)

    // All tries change the one test system. The check of the package does not hold there any more: nobody knows whether the action was done,
    // and whoever tries it reads why
    const doubted = order(more, draft(replaced('ontology/actions/book-refund.yaml', 'check: { read: get-invoice,', 'check: { read: get-invoice, late: 2s,')))
    expect(await resultOf(doubted)).toMatchObject({ state: 'failed', problem: { code: 'action_unknown', step: 'book' } })
    expect(step(doubted, 'book')).toMatchObject({ state: 'failed', tools: [{ state: 'unknown', problem: { code: 'not_shown', message: expect.stringContaining('does not show it') } }] })
  }, 60_000)

  test('the same input with two models at the same time: each run says which model answered and what it cost', async () => {
    // both ask the model at once, so both plans are the same
    const answer: VendorPlan = { kind: 'text', text: [JSON.stringify({ invoiceId: 'none', amount: '0.00', reason: 'other' })] }
    vendors.plan(answer, answer)
    const input = { letterId: 'l-1', customerId: 'cus-1001', letter: 'Money back, please.' }
    const [careful, quick] = [order({ start: { workflow: 'refund' }, input }), order({ start: { workflow: 'refund' }, input, model: 'quick' })]
    const results = [await resultOf(careful), await resultOf(quick)]
    expect(results).toMatchObject([{ state: 'done' }, { state: 'done' }])
    expect([step(careful, 'read-letter'), step(quick, 'read-letter')].map((one) => one!.models.map(({ role, model }) => [role, model]))).toEqual([[['main', 'careful-1']], [['quick', 'quick-1']]])
    expect(results.map(({ costUsd }) => Number(costUsd) > 0)).toEqual([true, true])
    expect(Number(results[0]!.costUsd)).toBeCloseTo(Number(results[1]!.costUsd) * 10, 4)
    expect([...stepsOf(quick).values()].map(({ key, state }) => [key, state])).toEqual([['read-letter', 'done'], ['found', 'done'], ['not-found', 'done']])
    // with "models" Studio also hears what stands in the list of the vendors' models about each one
    const facts = ALL_ON ? { facts: expect.any(Object) } : {}
    expect(studio.asked.at(-1)!.areas.find(({ id }) => id === 'try-out')!.models).toEqual([{ role: 'main', model: 'careful-1', ...facts }, { role: 'quick', model: 'quick-1', ...facts }])
    expect(studio.asked.at(-1)!.areas.find(({ id }) => id === 'finance')!.models).toBeUndefined()
  }, 60_000)

  test('a try costs what all runs in it cost, also those that others in it have started, while it runs and at its end', async () => {
    const letters = [1, 2, 3].map((number) => ({ letterId: `letter-${number}`, customerId: 'cus-1001', letter: 'Money back, please.' }))
    vendors.plan(...letters.map((): VendorPlan => ({ kind: 'text', text: [JSON.stringify({ invoiceId: 'none', amount: '0.00', reason: 'other' })] })))
    const text = example().get('workflows/letters-of-a-day.yaml')!
    const steps = text.indexOf('\nsteps:')
    const again = `${text.slice(0, steps).replace('id: letters-of-a-day', 'id: week')}
steps:
  - { id: day, title: A day, kind: workflow, workflow: letters-of-a-day, with: { day: "\${input.day}", letters: "\${input.letters}" } }
  - { id: rest, title: Rest, kind: wait, for: 2d }
deadline: 14d
`
    const id = order({ start: { workflow: 'week' }, input: { day: '2026-12-01', letters } }, draft((files) => files.set('workflows/week.yaml', again)))
    await waits(id, 'rest')
    const costOf = (key: string) => step(id, key)!.costUsd
    const read = [1, 2, 3].map((number) => `day>one-letter/${number}>read-letter`)
    expect(read.map((key) => Number(costOf(key)) > 0)).toEqual([true, true, true])
    // 1,000 tokens in and 25 out for each letter, at 1.00 and 5.00 US dollars for a million
    expect(TryProgress.parse(studio.progress.get(id)!.at(-1)).costUsd).toBe('0.003375')
    expect(await say(id, { do: 'go_on', step: 'rest' })).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done', costUsd: '0.003375' })
  }, 60_000)

  test('a try goes on from a step of an earlier one, with another input for it: what came before is taken over and not done again', async () => {
    const invoiceId = await newInvoice(business)
    const first = await untilWhy({ input: { invoiceId, amount: '20.00' } })
    await say(first, { do: 'answer', ask: openAsk(first, 'why').id, answer: { note: 'Broken' } })
    expect(await resultOf(first)).toMatchObject({ state: 'done' })
    await fetch(`${business.urls.ledgerly}/refunds`, { headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk } })

    const other = await newInvoice(business)
    const reads = callsTo(invoiceId, 'GET').length
    const again = order({ input: { invoiceId, amount: '20.00' }, from: { order: first, step: 'book', input: { invoiceId: other, amount: '30.00', reason: 'late' } } })
    expect(await resultOf(again)).toMatchObject({ state: 'done', output: { value: { by: 'transfer', why: 'Broken', total: '1500.00' } } })
    expect([...stepsOf(again).values()].map(({ key, state }) => [key, state])).toEqual([['look', 'taken_over'], ['pause', 'taken_over'], ['paid', 'taken_over'], ['why', 'taken_over'], ['book', 'done']])
    expect(step(again, 'why')).toMatchObject({ output: { value: { note: 'Broken' } }, startedAt: null, tools: [], asks: [] })
    expect(step(again, 'book')).toMatchObject({ input: { value: { invoiceId: other, amount: '30.00', reason: 'late' } } })
    expect(refundsOf(business, other)).toEqual(['booked'])
    expect(callsTo(invoiceId, 'GET').length).toBe(reads)

    // the draft says something else about one of the steps now: this one is done again, and what comes after it too
    const changed = draft(replaced('workflows/practice.yaml', 'event: bank-told', 'event: bank-said'))
    const third = order({ input: { invoiceId, amount: '20.00' }, from: { order: again, step: 'book' } }, changed)
    await waits(third, 'paid')
    expect([...stepsOf(third).values()].map(({ key, state }) => [key, state])).toEqual([['look', 'taken_over'], ['pause', 'taken_over'], ['paid', 'waiting']])
    expect(await stopped(third)).toBe('canceled')
  }, 60_000)

  test.each(['strands', 'strand-of-rounds'])('the earlier try had ended beside the step (%s): the next one ends there too, and does nothing that stands behind it', async (workflow) => {
    const invoiceId = await newInvoice(business)
    const first = order({ start: { workflow }, input: { invoiceId, amount: '20.00', isClosed: true } })
    const ended = await resultOf(first)
    expect(ended.state).toBe('done')
    const inside = workflow === 'strands' ? 'stop' : 'stop/1'
    expect(step(first, inside)).toMatchObject({ state: 'done' })

    const again = order({ start: { workflow }, input: { invoiceId, amount: '20.00', isClosed: true }, from: { order: first, step: 'tell' } })
    const { state, output, problem } = await resultOf(again)
    expect({ state, output, problem }).toStrictEqual({ state: ended.state, output: ended.output, problem: ended.problem })
    expect(step(again, inside)).toMatchObject({ state: 'done' })
    expect(step(again, 'book')).toBeUndefined()
    expect(refundsOf(business, invoiceId)).toEqual([])

    // whoever begins behind the end wants to see what stands there
    const behind = order({ start: { workflow }, input: { invoiceId, amount: '20.00', isClosed: true }, from: { order: first, step: 'book' } })
    await resultOf(behind)
    expect([step(behind, 'guard')?.state, step(behind, 'book')?.state]).toEqual(['taken_over', 'done'])
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
  }, 60_000)

  test('what cannot be gone on from is refused with words', async () => {
    const first = await untilWhy()
    const failed = async (from: Order['from'], more: Partial<Order> = {}) => {
      const answer = await answered(order({ input: { invoiceId: 'inv-1', amount: '1.00' }, from, ...more }))
      return 'failed' in answer ? [answer.failed, answer.message] : answer
    }
    expect(await failed({ order: first, step: 'dance' })).toEqual(['input_refused', expect.stringContaining('has no step "dance" to begin at')])
    expect(await failed({ order: Bun.randomUUIDv7(), step: 'book' })).toEqual(['input_refused', expect.stringContaining('is not kept here')])
    expect(await failed({ order: first, step: 'book' }, { start: { workflow: 'short' } })).toEqual(['input_refused', expect.stringContaining('another workflow')])
    expect(await failed({ order: first, step: 'book', input: { amount: '3.00', reason: 'late' } })).toEqual(['input_refused', 'The input of the step "book" does not fit: The field "invoiceId" is missing.'])
    expect(await failed({ order: first, step: 'pause', input: {} })).toEqual(['input_refused', 'The step "pause" takes no input of its own.'])
    expect(await stopped(first)).toBe('canceled')
  }, 60_000)

  test('two people try at once, one with a newer draft: each run stays on the one that it began with', async () => {
    const [old, next] = await Promise.all([untilWhy(), untilWhy({}, draft(replaced('workflows/practice.yaml', 'question: Why?', 'question: Why so late?')))])
    expect([old, next].map((id) => (openAsk(id, 'why').about as { text: string }).text)).toEqual(['Why?', 'Why so late?'])
    for (const id of [old, next]) await say(id, { do: 'answer', ask: openAsk(id, 'why').id, answer: { note: id } })
    expect((await Promise.all([old, next].map(resultOf))).map(({ output }) => (output as { value: { why: string } }).value.why)).toEqual([old, next])
  }, 60_000)
})

describe('what a draft keeps from one run for the next one', () => {
  const COUNTS = `id: counts
title: Counts
time_zone: UTC
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { note: { type: string } }, required: [note] }
kept:
  rounds: { schema: { type: integer }, begin: 0, keep: 30d }
  seen: { entries: { type: string, maxLength: 100 }, keep: 30d }
steps:
  - { id: one, title: One more, kind: remember, name: rounds, add: 1 }
  - { id: seen, title: Was it here before?, kind: remember, name: seen, put: "\${input.note}" }
  - { id: pause, title: Wait, kind: wait, for: 2d }
  - { id: ten, title: Ten more, kind: remember, name: rounds, add: 10 }
output: { rounds: "\${steps.ten.output.value}", was_there: "\${steps.seen.output.wasThere}" }
deadline: 10d
`
  const counts = () => draft((files) => void files.set('workflows/counts.yaml', COUNTS))
  const outputOf = async (id: string) => {
    await waits(id, 'pause')
    expect(await say(id, { do: 'go_on', step: 'pause' })).toBeNull()
    return (await resultOf(id)).output
  }

  test('stays in the try: another one, the area and its real runs know nothing of it, and one that goes on from it does', async () => {
    const { store, clock, content, settings, kept } = program.runtime
    const real = { package: 'refund', workflow: 'counts', name: 'rounds', key: null, value: 5, entries: [], keepMs: 86_400_000 }
    await fillKept({ store, clock, content, keys: settings.encryptionKeys }, 'try-out', [real])
    const work = { start: { workflow: 'counts' }, input: { note: 'a letter' } }
    const [first, second] = [order(work, counts()), order(work, counts())]
    expect(await Promise.all([outputOf(first), outputOf(second)])).toEqual([{ value: { rounds: 11, was_there: false } }, { value: { rounds: 11, was_there: false } }])
    // the step before is not done again, and what the last one had added before does not count
    const again = order({ ...work, from: { order: first, step: 'pause' } }, counts())
    expect(await outputOf(again)).toEqual({ value: { rounds: 11, was_there: false } })
    const last = order({ ...work, from: { order: again, step: 'ten' } }, counts())
    expect((await resultOf(last)).output).toEqual({ value: { rounds: 11, was_there: false } })

    const { values } = await kept.list('try-out', { text: null, package: null, workflow: null, after: null, limit: 10 })
    expect(values.map(({ name, value, version }) => [name, value, version])).toEqual([['rounds', 5, 1]])
  }, 60_000)
})

describe('what is long, and what never ends', () => {
  test('an input of 5 MB: the first step comes within 5 seconds, and the page gets the beginning of the value', async () => {
    const note = 'x'.repeat(5 * 1024 * 1024)
    const began = performance.now()
    const id = order({ start: { workflow: 'long' }, input: { note } })
    await comesTo(id, 'the first step is told', () => stepsOf(id).size > 0)
    expect(performance.now() - began).toBeLessThan(5_000)
    expect(await resultOf(id)).toMatchObject({ state: 'done', output: { cut: expect.stringMatching(/^\{"note":"x+$/), bytes: note.length + '{"note":""}'.length } })
    expect(Buffer.byteLength(JSON.stringify(studio.progress.get(id)))).toBeLessThan(1024 * 1024)
  }, 60_000)

  test('an agent that only calls its tool ends at the limits of its file', async () => {
    vendors.plan(...Array.from({ length: 30 }, () => ({ kind: 'tool', name: 'list-invoices', input: '{"customerId":"cus-1001"}' }) as const))
    const id = order({ start: { agent: 'letter-reader' }, input: { customerId: 'cus-1001', letter: 'x' } })
    expect(await resultOf(id)).toMatchObject({ state: 'failed', problem: { step: 'agent' } })
    expect(step(id, 'agent')!.models.length).toBeLessThanOrEqual(8)
    expect(step(id, 'agent')!.tools.length).toBeGreaterThan(0)
  }, 60_000)

  test('sixteen tries that wait, for a time and for a person, hold nobody up: the next ones run, and what is said to the first is heard at once (FIN-5)', async () => {
    const invoiceId = await newInvoice(business)
    const waiting = Array.from({ length: 16 }, (_, i) => (i % 2 ? order({ start: { workflow: 'short' }, input: { invoiceId, amount: `${900 + i}.00` } }) : order({ input: { invoiceId, amount: '900.00' } })))
    for (const [i, id] of waiting.entries()) await comesTo(id, 'it waits', () => (i % 2 ? asksOf(id, 'book') > 0 : step(id, 'pause')?.state === 'waiting'))
    const next = Array.from({ length: 4 }, () => order({ start: { workflow: 'same' }, input: { note: 'x' } }))
    for (const id of next) expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect(studio.asked.at(-1)!.waiting!.toSorted()).toEqual(waiting.toSorted())
    const { id: ask } = openAsk(waiting[1]!, 'book')
    const began = performance.now()
    studio.say(waiting[1]!, { do: 'decide', ask, answer: 'no', reason: 'Too much' })
    expect(await resultOf(waiting[1]!)).toMatchObject({ state: 'failed', problem: { code: 'approval_refused' } })
    expect(performance.now() - began).toBeLessThan(4_000)
    for (const id of waiting.filter((one) => one !== waiting[1])) expect(await stopped(id)).toBe('canceled')
  }, 90_000)

  test('a run whose model does not answer is stopped from the page', async () => {
    vendors.plan({ kind: 'silent' })
    const id = order({ start: { agent: 'letter-reader' }, input: { customerId: 'cus-1001', letter: 'x' } })
    await comesTo(id, 'the agent is at work', () => step(id, 'agent')?.state === 'running' && vendors.seen.length > 0)
    const began = performance.now()
    expect(await stopped(id)).toBe('canceled')
    expect(performance.now() - began).toBeLessThan(5_000)
    // nobody waits for an answer to it
    expect(studio.answers.has(id)).toBe(false)
  }, 60_000)
})

describe('programs that end', () => {
  test('the next one goes on with the try, and what the person said before is not done twice', async () => {
    const invoiceId = await newInvoice(business)
    const id = order({ start: { workflow: 'short' }, input: { invoiceId, amount: '900.00' } }, draft(replaced('ontology/actions/book-refund.yaml', 'by: role:finance-lead,', 'by: role:finance-lead, people: 2,')))
    await comesTo(id, 'it asks', () => asksOf(id, 'book') > 0)
    const { id: ask } = openAsk(id, 'book')
    await say(id, { do: 'decide', ask, answer: 'yes', reason: null })
    const began = performance.now()
    expect(await program.stop()).toEqual([])
    // it does not wait for the person
    expect(performance.now() - began).toBeLessThan(10_000)
    studio.progress.delete(id)
    program = await start()
    studio.endLeases()
    await comesTo(id, 'the steps are told again', () => asksOf(id, 'book') > 0)
    await comesTo(id, 'it has heard again what was said', () => saidOf(id).length > 0)
    await Bun.sleep(1_000)
    expect(openAsk(id, 'book').about).toMatchObject({ given: 1, needed: 2 })
    expect(refundsOf(business, invoiceId)).toEqual([])
    studio.say(id, { do: 'decide', ask, answer: 'yes', reason: null })
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect(refundsOf(business, invoiceId)).toEqual(['booked'])
  }, 90_000)

  test('what a person typed is hidden as the area says, and gone after 30 days; a try that nobody watches ends', async () => {
    const address = 'mia.chen@example.com'
    const done = order({ start: { workflow: 'long' }, input: { note: `Write to ${address}` } })
    expect(JSON.stringify(await resultOf(done))).not.toContain(address)
    const next = order({ start: { workflow: 'long' }, input: { note: 'Nothing' }, from: { order: done, step: 'second' } })
    const { output } = await resultOf(next)
    expect((output as { value: { note: string } }).value.note).toMatch(/^Write to \[email 1 \w+\]$/)
    expect(JSON.stringify(output)).not.toContain(address)
    const left = await untilWhy()
    const eventsOf = async (id: string) => JSON.stringify((await call(program, reader, 'GET', `/api/v1/areas/try-out/runs/${id}/events`)).body)
    expect(await eventsOf(done)).toContain('Write to')

    await program.stop()
    studio.stopOrder(left)
    // five minutes later
    await t.owner`update cases set key_until = now() - interval '1 second' where run_id = ${left}`
    program = await start()
    await until('nobody goes on with it', async () => (await stateOf(left)) === 'canceled')
    expect(await eventsOf(done)).toContain('Write to')

    await program.stop()
    program = await start({ keepMs: 0 })
    await until('the values are gone', async () => !(await eventsOf(done)).includes('Write to'))
    const [input] = (await t.owner`select input::text as input from runs where id = ${done}`) as Array<{ input: string }>
    expect(input).toEqual({ input: 'null' })
    // and nobody goes on from it any more
    const late = await answered(order({ start: { workflow: 'long' }, input: { note: 'x' }, from: { order: done, step: 'second' } }))
    expect(late).toMatchObject({ result: { state: 'failed', problem: { code: 'earlier_try_gone', step: null } } })
  }, 90_000)
})

const asksOf = (id: string, key: string): number => step(id, key)?.asks.length ?? 0
/** A try of `practice` that waits for the answer to its question. */
async function untilWhy(more: Partial<Order> = {}, archive?: Uint8Array): Promise<string> {
  const id = order({ input: { invoiceId: await newInvoice(business), amount: '20.00' }, ...more }, archive)
  await waits(id, 'pause')
  await say(id, { do: 'go_on', step: 'pause' })
  await waits(id, 'paid')
  await say(id, { do: 'go_on', step: 'paid', brings: { by: 'transfer' } })
  await comesTo(id, 'it asks', () => asksOf(id, 'why') > 0)
  return id
}
/** The person presses Stop. */
async function stopped(id: string): Promise<string> {
  studio.stopOrder(id)
  await over(id)
  return (await stateOf(id))!
}
const runsIn = async (area: string) => {
  const { body } = await call(program, reader, 'GET', `/api/v1/areas/${area}/runs?limit=200`)
  return Promise.all((body.runs as Array<{ id: string }>).map(async ({ id }) => (await call(program, reader, 'GET', `/api/v1/areas/${area}/runs/${id}`)).body as { id: string; state: string }))
}
const stateOf = async (id: string, area = 'try-out') => (await program.runtime.store.inArea(area, (tx) => listRuns(tx, { ids: [id], limit: 1 })))[0]?.state
const over = (id: string, state = 'canceled', area = 'try-out') => until(`the run is ${state}`, async () => (await stateOf(id, area)) === state)
