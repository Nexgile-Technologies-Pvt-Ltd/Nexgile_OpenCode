/**
 * Somebody puts something right by hand in the business system, and the next run changes it back, in the whole program (docs/agents/changed-by-hand.md): the agent hears it before
 * anybody is asked, a person sees what stands there now beside what would come back, and their no holds for the next run that starts by itself.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Heard, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
/** An email address is hidden from the model, and whoever decides reads it. */
const CONTENT = `    content:
      places: { input: { email: hide }, from_outside: { email: hide }, to_model: { email: hide } }
      shownToPeople: [email]
`
const STANDS = `state: approved
source: { kind: document, ref: returns.md }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
const CARD = `id: get-card
title: Read the card of a customer
object: invoice
connection: ledgerly
call: { method: GET, path: /cards }
input: { type: object, properties: { customer: { type: string, maxLength: 40 } }, required: [customer] }
output: { type: object, properties: { limit: { type: string, format: decimal, currency: EUR }, contact: { type: string } }, required: [limit] }
${STANDS}`
const action = (id: string, title: string, field: string, shape: string, expect: string): string => `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /cards }
input: { type: object, properties: { customer: { type: string, title: Customer, maxLength: 40 }, ${field}: ${shape} }, required: [customer, ${field}] }
effect: final
undo: null
key: ["\${run.id}", "\${input.customer}", "${id}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-card, with: { customer: "\${input.customer}" }, expect: "${expect}" }
limit: { count_of: actions, max: 400, per: day, for: area }
approval: { when: never, reason: It can be set again. }
${STANDS}`
const NIGHTLY = `id: limits
title: Credit limits
time_zone: Europe/Berlin
triggers: [{ id: by-hand, kind: manual }, { id: clock, kind: api }]
case: { key: "\${run.id}" }
deadline: 1d
input: { type: object, properties: { customer: { type: string, maxLength: 40 }, limit: { type: string, format: decimal, currency: EUR } }, required: [customer, limit] }
steps:
  - { id: set, title: Set the limit, kind: action, action: set-limit, with: { customer: "\${input.customer}", limit: "\${input.limit}" }, on_failure: stop }
  - { id: over, title: Over, kind: end, result: set }
`

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
let hana: Talker
let otto: Talker
/** A program outside that starts the workflow in the night. */
let clockwork: Awaited<ReturnType<typeof addKey>>
/** What the agent does, one after the other. */
let does: Array<Says | ((heard: Heard) => Says)> = []
const heard: string[] = []
let customer = ''
let nth = 0

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replace(/^(  finance:\n)/mu, `$1${CONTENT}`))
  program = await t.start({ fetch: world.fetch })
  const files = helpdeskFiles()
  files.delete('tests/a-talk-about-a-refund.yaml')
  const put = (path: string, text: string) => files.set(path, new TextEncoder().encode(text))
  const change = (path: string, from: string, to: string) => put(path, new TextDecoder().decode(files.get(path)!).replaceAll(from, to))
  put('ontology/reads/get-card.yaml', CARD)
  put('ontology/actions/set-limit.yaml', action('set-limit', 'Set the credit limit', 'limit', '{ type: string, title: Credit limit, format: decimal, currency: EUR }', 'decimal(${output.limit}) == decimal(${input.limit})'))
  put('ontology/actions/set-contact.yaml', action('set-contact', 'Set the contact', 'contact', '{ type: string, title: Contact, maxLength: 200 }', '${output.contact} == ${input.contact}'))
  put('workflows/limits.yaml', NIGHTLY)
  change('agents/refunds.yaml', 'read:find-rules, action:', 'read:find-rules, read:get-card, action:set-limit, action:set-contact, action:')
  change('policies/helpdesk.cedar', 'Action::"book-refund",', 'Action::"book-refund", Action::"get-card", Action::"set-limit", Action::"set-contact",')
  put('policies/limits.cedar', 'permit (principal == Workflow::"limits", action == Action::"set-limit", resource);\n')
  await helpdeskIn(program, { files })
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, hana, otto] = await Promise.all([talker('Emma', 'employee'), talker('Hana', 'finance-head'), talker('Otto', 'operator')])
  const { id: sponsor } = await addPerson(program, 'Olga', { finance: ['builder'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await program.runtime.identities.put('finance', { kind: 'workflow', package: 'helpdesk', id: 'limits', sponsor, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  expect(given.kind).not.toBe('refused')
  clockwork = await addKey(program, 'finance', 'operator', { name: 'The clock of the night' })
  world.script = (now) => {
    heard.push(...now.answers.slice(-1))
    const next = does.shift()
    return next === undefined ? 'It is done.' : typeof next === 'function' ? next(now) : next
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  customer = `K-${++nth}`
  world.cards.set(customer, { limit: '500.00', contact: '' })
  heard.length = 0
})
const limitNow = () => world.cards.get(customer)!.limit
const setLimit = (limit: string): Says => ({ tool: 'set-limit', input: { customer, limit } })

/** A run of the workflow, until it is over or a person is asked. */
async function night(limit: string, who = clockwork) {
  const { status, body } = await call(program, who, 'POST', `${AREA}/workflows/limits/runs`, { input: { customer, limit } })
  expect([status, body.error]).toEqual([201, undefined])
  return next(body.runId)
}
async function next(run: string, states = ['done', 'failed', 'waiting']) {
  let state = ''
  await until('the run has ended or asks', async () => states.includes((state = (await otto.ask('GET', `/runs/${run}`)).body.state)))
  const events: any[] = (await otto.ask('GET', `/runs/${run}/events`)).body.events.map(({ event }: any) => event)
  return { run, state, events, approval: events.findLast(({ type }) => type === 'approval.asked')?.approvalId as string | undefined }
}

test('the agent hears that somebody has changed it since, then a person decides, with both values beside each other', async () => {
  does = [setLimit('10000.00')]
  const first = await emma.begin(`Please set the limit of ${customer} to 10,000.`)
  await emma.answer(first)
  expect(limitNow()).toBe('10000.00')
  // finance lowers it by hand
  world.cards.set(customer, { limit: '5000.00', contact: '' })
  does = [setLimit('10000.00'), 'Somebody has lowered the limit to 5,000 since. Shall I set it to 10,000 again?']
  const second = await emma.begin(`Please set the limit of ${customer} to 10,000.`)
  expect(wordsOf(await emma.answer(second))).toContain('Somebody has lowered')
  const told = heard.find((text) => text.includes('changed_since'))!
  expect(told).toContain('limit says “5000.00” there now, and this would set it to “10000.00” again.')
  expect(told).toContain('Nothing has happened.')
  expect(limitNow()).toBe('5000.00')
  // the person in front of it wants it all the same
  does = [setLimit('10000.00')]
  const third = await emma.send(second, 'Yes, please.')
  const id = await asksFor(emma, third)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'changed-back-check', role: 'finance-head', you: { may: true } })
  expect(body.putsBack).toEqual({ at: expect.any(String), about: 'value', fields: [{ field: 'limit', now: '5000.00', wanted: '10000.00' }], isTheirs: false, takenBack: null, saidNo: null, runId: null, inTurns: null })
  expect((await decide(hana, id, { answer: 'yes', reason: null })).status).toBe(200)
  await emma.answer(third)
  expect(limitNow()).toBe('10000.00')
})

test('what nobody has changed is done as always, and so is another value', async () => {
  expect((await night('1000.00')).state).toBe('done')
  expect((await night('1000.00')).state).toBe('done')
  world.cards.set(customer, { limit: '700.00', contact: '' })
  expect((await night('2000.00')).state).toBe('done')
  expect(limitNow()).toBe('2000.00')
})

test('a no holds for the next run that starts by itself, and a person who wants it now is asked about once more', async () => {
  await night('1000.00')
  world.cards.set(customer, { limit: '700.00', contact: '' })
  const asks = await night('1000.00')
  expect(asks.state).toBe('waiting')
  expect((await hana.ask('GET', `/approvals/${asks.approval}`)).body).toMatchObject({ askedBy: 'changed-back-check', agent: null, putsBack: { fields: [{ now: '700.00', wanted: '1000.00' }], saidNo: null } })
  expect((await decide(hana, asks.approval!, { answer: 'no', reason: 'They pay late.' })).status).toBe(200)
  expect((await next(asks.run, ['failed', 'refused', 'done'])).state).toBe('failed')
  const again = await night('1000.00')
  expect(again.state).toBe('failed')
  expect(again.approval).toBeUndefined()
  expect(again.events.find(({ type }) => type === 'action.refused')).toMatchObject({ problem: { code: 'approval_refused', message: expect.stringContaining('said that what stands there now is to stay'), details: { state: 'kept', approval: asks.approval } } })
  expect(limitNow()).toBe('700.00')
  // an operator starts it by hand: that is somebody who wants it now
  const wanted = await night('1000.00', otto.who)
  expect(wanted.state).toBe('waiting')
  expect((await hana.ask('GET', `/approvals/${wanted.approval}`)).body.putsBack).toMatchObject({ saidNo: { approvalId: asks.approval } })
  expect((await decide(hana, wanted.approval!, { answer: 'yes', reason: null })).status).toBe(200)
  await next(wanted.run, ['done', 'failed'])
  expect(limitNow()).toBe('1000.00')
})

test('the program starts again between the question and the answer: nobody is asked twice, and it is done once', async () => {
  await night('1000.00')
  world.cards.set(customer, { limit: '700.00', contact: '' })
  const asks = await night('1000.00')
  await program.stop()
  program = await t.start({ fetch: world.fetch })
  expect((await decide(hana, asks.approval!, { answer: 'yes', reason: null })).status).toBe(200)
  const end = await next(asks.run, ['done', 'failed'])
  expect(end.state).toBe('done')
  expect(end.events.filter(({ type }) => type === 'approval.asked')).toHaveLength(1)
  expect(limitNow()).toBe('1000.00')
})

test('a workflow and an agent set it in turns: a person decides once for each of them, and the page names both', async () => {
  const byAgent = async (limit: string, ...says: Says[]) => {
    does = [setLimit(limit), ...says]
    return emma.answer(await emma.begin(`Please set the limit of ${customer} to ${limit}.`))
  }
  expect((await night('1000.00')).state).toBe('done')
  await byAgent('700.00')
  // the first time a step does what it says
  expect((await night('1000.00')).state).toBe('done')
  heard.length = 0
  await byAgent('700.00', setLimit('700.00'))
  expect(heard.find((text) => text.includes('changed_since'))).toContain('since then the workflow “Credit limits” has set something else')
  expect(limitNow()).toBe('700.00')
  const asks = await night('1000.00')
  expect(asks.state).toBe('waiting')
  const { body } = await hana.ask('GET', `/approvals/${asks.approval}`)
  expect(body).toMatchObject({ askedBy: 'changed-back-check', putsBack: { fields: [{ now: '700.00', wanted: '1000.00' }], inTurns: { times: 2 } } })
  expect(body.putsBack.inTurns.by.map(({ isSame, kind, id, package: of }: any) => [isSame, kind, id, of])).toEqual([[false, 'agent', 'refunds', 'helpdesk'], [true, 'workflow', 'limits', 'helpdesk'], [false, 'agent', 'refunds', 'helpdesk'], [true, 'workflow', 'limits', 'helpdesk']])
  const { troubles } = (await otto.ask('GET', '/troubles')).body
  expect(troubles.filter(({ code }: any) => code === 'action.in_turns')).toMatchObject([{ about: { one: 'helpdesk/limits', other: 'helpdesk/refunds' }, message: expect.stringContaining('workflow “Credit limits” (helpdesk)') }])
  // the yes is not lost with the program
  await program.stop()
  program = await t.start({ fetch: world.fetch })
  expect((await decide(hana, asks.approval!, { answer: 'yes', reason: null })).status).toBe(200)
  expect((await next(asks.run, ['done', 'failed'])).state).toBe('done')
  expect(limitNow()).toBe('1000.00')
  // the other one has its own question
  does = [setLimit('700.00'), setLimit('700.00')]
  const took = await emma.begin(`Please set the limit of ${customer} to 700.`)
  const other = await asksFor(emma, took)
  expect((await hana.ask('GET', `/approvals/${other}`)).body.putsBack.inTurns.by[0]).toMatchObject({ isSame: false, isAgreed: true, id: 'limits' })
  expect((await decide(hana, other, { answer: 'yes', reason: null })).status).toBe(200)
  await emma.answer(took)
  expect(limitNow()).toBe('700.00')
  // and now both may
  expect((await night('1000.00')).state).toBe('done')
  await byAgent('700.00')
  expect(limitNow()).toBe('700.00')
})

test('an email address is a sign for the model, and whoever decides reads it', async () => {
  // the model knows an address only by its sign
  const contact = ({ asked }: Heard): Says => ({ tool: 'set-contact', input: { customer, contact: /\[email \d \w{5}\]/u.exec(asked.at(-1)!)![0] } })
  does = [contact]
  await emma.answer(await emma.begin(`Write to ${customer}: old.office@customer.test is the contact.`))
  expect(world.cards.get(customer)!.contact).toBe('old.office@customer.test')
  world.cards.set(customer, { limit: '500.00', contact: 'new.office@customer.test' })
  heard.length = 0
  does = [contact, contact]
  const took = await emma.begin(`Write to ${customer}: old.office@customer.test is the contact.`)
  const id = await asksFor(emma, took)
  expect(heard.find((text) => text.includes('changed_since'))).toMatch(/contact says “\[email \d \w{5}\]” there now/)
  expect(heard.join('\n')).not.toContain('office@customer.test')
  expect((await hana.ask('GET', `/approvals/${id}`)).body.putsBack.fields).toEqual([{ field: 'contact', now: 'new.office@customer.test', wanted: 'old.office@customer.test' }])
})
