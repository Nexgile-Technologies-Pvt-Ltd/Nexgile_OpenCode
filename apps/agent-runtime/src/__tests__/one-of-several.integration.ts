/**
 * Three customers are called Anna Miller, and the agent takes the first, in the whole program (docs/agents/one-of-several.md): the agent hears it and can ask the
 * person in front of it. After that a person sees all of them side by side and gives it the right one. Who may not read the values does not read them here either.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Heard, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const CONTENT = `    content:
      places: { input: { name: hide }, from_outside: { name: hide }, to_model: { name: hide } }
`
const CUSTOMERS: HelpdeskWorld['customers'] = [
  { id: 'K-1', name: 'Magdalena Hollerbach', city: 'Hamburg', orders: 2 },
  { id: 'K-2', name: 'Magdalena Hollerbach', city: 'Berlin', orders: 7 },
  { id: 'K-3', name: 'Magdalena Hollerbach', city: 'Munich', orders: 1 },
]
const STANDS = `state: approved
source: { kind: document, ref: returns.md }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
const FIND = `id: find-customers
title: Find customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string, maxLength: 100 }, limit: { type: integer } }, required: [name] }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string, title: Name }, city: { type: string, title: Town }, orders: { type: integer, title: Orders } }, required: [id] } } }, required: [customers] }
${STANDS}`
const CHANGE = `id: change-address
title: Change the address of a customer
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { customer: { type: string, title: Customer, maxLength: 40 }, street: { type: string, title: Street, maxLength: 200 } }, required: [customer, street] }
output: { type: object, properties: { changeId: { type: string } }, required: [changeId] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.customer}", "\${input.street}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.customer}" }, expect: "one_of(\${output.status}, 'booked', 'none')" }
limit: { count_of: actions, max: 40, per: day, for: area }
approval: { when: never, reason: An address can be changed back. }
${STANDS}`

const world = new HelpdeskWorld()
world.customers = CUSTOMERS
let t: TestInstallation
let program: Program
let emma: Talker
let hana: Talker
let aldo: Talker
/** What the agent does, one after the other. */
let does: Array<Says | ((heard: Heard) => Says)> = []
const heard: string[] = []

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replace(/^(  finance:\n)/mu, `$1${CONTENT}`))
  program = await t.start({ fetch: world.fetch })
  const files = helpdeskFiles()
  files.delete('tests/a-talk-about-a-refund.yaml')
  const put = (path: string, text: string) => files.set(path, new TextEncoder().encode(text))
  const change = (path: string, from: string, to: string) => put(path, new TextDecoder().decode(files.get(path)!).replaceAll(from, to))
  put('ontology/reads/find-customers.yaml', FIND)
  put('ontology/actions/change-address.yaml', CHANGE)
  change('agents/refunds.yaml', 'read:find-rules, action:', 'read:find-rules, read:find-customers, action:change-address, action:')
  change('policies/helpdesk.cedar', 'Action::"book-refund",', 'Action::"book-refund", Action::"find-customers", Action::"change-address",')
  await helpdeskIn(program, { files })
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, hana, aldo] = await Promise.all([talker('Emma', 'employee'), talker('Hana', 'finance-head'), talker('Aldo', 'auditor')])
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
  world.moved.length = 0
  heard.length = 0
})

/** The name as the model reads it. */
const find = (more: object = {}) => ({ asked }: Heard): Says => ({ tool: 'find-customers', input: { name: /\[person 1 \w{5}\]/u.exec(asked.join('\n'))![0], ...more } })
const change = (customer: string, street: string): Says => ({ tool: 'change-address', input: { customer, street } })

test('the agent hears that several fit, asks the person in front of it, and changes the right one without anybody else', async () => {
  does = [find({ limit: 1 }), change('K-1', 'Lindenstr. 1'), find(), change('K-1', 'Lindenstr. 1'), 'There is more than one customer with this name. In which town does she live?']
  const first = await emma.begin('Magdalena Hollerbach has moved to Lindenstr. 1. Please change her address.')
  expect(wordsOf(await emma.answer(first))).toContain('In which town')
  const [cut, several] = heard.filter((text) => text.includes('one_of_several'))
  expect(cut).toContain('You have not seen whether there are others with this name')
  expect(several).toContain('3 records fit')
  expect(several).toContain('They differ in city, orders.')
  // the name is hidden from the model here too
  expect(heard.join('\n')).not.toContain('Hollerbach')
  expect(world.moved).toEqual([])
  does = [find(), change('K-2', 'Lindenstr. 1')]
  await emma.answer(await emma.send(first, 'In Berlin.'))
  expect(world.moved).toEqual([{ customer: 'K-2', street: 'Lindenstr. 1' }])
})

test('the owner of the action sees all of them side by side and gives the agent the right one; an auditor sees no more than the values allow', async () => {
  does = [find(), change('K-1', 'Lindenstr. 2'), change('K-1', 'Lindenstr. 2'), change('K-3', 'Lindenstr. 2')]
  const took = await emma.begin('Magdalena Hollerbach has moved to Lindenstr. 2. Please change her address.')
  const id = await asksFor(emma, took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'one-of-several-check', role: 'finance-head', you: { may: true }, input: { customer: 'K-1' } })
  expect(body.oneOf).toEqual([{
    paths: [['customer']], by: 'name', name: 'Magdalena Hollerbach', tells: 'nothing', said: null, more: 0, isTheirs: false, isCut: false,
    took: { key: 'K-1', name: 'Magdalena Hollerbach', values: { city: 'Hamburg', orders: 2 } },
    others: [
      { key: 'K-2', name: 'Magdalena Hollerbach', values: { city: 'Berlin', orders: 7 }, puts: [{ path: ['customer'], value: 'K-2' }] },
      { key: 'K-3', name: 'Magdalena Hollerbach', values: { city: 'Munich', orders: 1 }, puts: [{ path: ['customer'], value: 'K-3' }] },
    ],
    fields: { titles: { city: 'Town', name: 'Name', orders: 'Orders' }, forms: {} },
  }])
  const { body: theirs } = await aldo.ask('GET', `/approvals/${id}`)
  expect([theirs.values, theirs.oneOf.length]).toEqual(theirs.values === 'shown' ? ['shown', 1] : [theirs.values, 0])
  expect((await decide(hana, id, { answer: 'no', reason: 'It is the one in Munich.', wanted: { ...body.input, customer: 'K-3' } })).status).toBe(200)
  await emma.answer(took)
  expect(world.moved).toEqual([{ customer: 'K-3', street: 'Lindenstr. 2' }])
})

test('only the first was asked for twice: whoever decides reads that nobody knows how many there are', async () => {
  does = [find({ limit: 1 }), change('K-1', 'Lindenstr. 3'), change('K-1', 'Lindenstr. 3')]
  const took = await emma.begin('Magdalena Hollerbach has moved to Lindenstr. 3. Please change her address.')
  const id = await asksFor(emma, took)
  expect((await hana.ask('GET', `/approvals/${id}`)).body.oneOf).toMatchObject([{ isCut: true, others: [], more: 0, took: { key: 'K-1', values: { city: 'Hamburg' } } }])
  expect((await decide(hana, id, { answer: 'yes', reason: null })).status).toBe(200)
  await emma.answer(took)
  expect(world.moved).toEqual([{ customer: 'K-1', street: 'Lindenstr. 3' }])
})
