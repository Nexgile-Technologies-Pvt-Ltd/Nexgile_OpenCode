/**
 * The letter goes to the customer, and something for colleagues stands in it, in the whole program (docs/agents/for-colleagues.md): the agent hears it and
 * writes it without that. What it insists on, a person reads with where it stood. What somebody of the company has told it themselves goes out.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Says, Talker, withLetters } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
/** The address of the repair in the system of the workshop: whoever has no account there reads a sign-in. */
const REPAIR = 'https://lamps.atlassian.net/browse/SUP-12'
const CUSTOMER = { id: 'C-1001', name: 'Anna Miller', purchase_price: '31.20', comments: [{ text: 'You get a new lamp, the old one can stay with you.', isPublic: true }, { text: 'The whole batch of March was faulty, do not tell customers before the recall.', isPublic: false }, { text: `Repair: ${REPAIR}`, isPublic: false }] }
const FIND = `id: list-customers
title: Customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string, maxLength: 100 } }, required: [name] }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, purchase_price: { type: string, format: decimal }, comments: { type: array, items: { type: object, properties: { text: { type: string }, isPublic: { type: boolean } } } } }, required: [id] } } }, required: [customers] }
state: approved
source: { kind: document, ref: returns.md }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`

const world = new HelpdeskWorld()
world.customers = [CUSTOMER]
let t: TestInstallation
let program: Program
let emma: Talker
let hana: Talker
/** What the agent does, one after the other. */
let does: Says[] = []
const heard: string[] = []

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text))
  program = await t.start({ fetch: world.fetch })
  world.invoices.set('INV-3001', { invoiceId: 'INV-3001', customerId: 'C-1001', amount: '120.00', status: 'paid' })
  const files = withLetters(helpdeskFiles())
  files.delete('tests/a-talk-about-a-refund.yaml')
  const put = (path: string, text: string) => files.set(path, new TextEncoder().encode(text))
  const read = (path: string) => new TextDecoder().decode(files.get(path)!)
  put('ontology/actions/write-to-customer.yaml', read('ontology/actions/write-to-customer.yaml').replace(/^approval: .*$/mu, 'approval: { when: never, reason: A letter is only an answer. }'))
  put('ontology/reads/list-customers.yaml', FIND)
  put('agents/refunds.yaml', read('agents/refunds.yaml').replaceAll('read:find-rules, action:', 'read:find-rules, read:list-customers, action:'))
  put('policies/helpdesk.cedar', read('policies/helpdesk.cedar').replaceAll('Action::"book-refund",', 'Action::"book-refund", Action::"list-customers",'))
  await helpdeskIn(program, { files })
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, hana] = await Promise.all([talker('Emma', 'employee'), talker('Hana', 'finance-head')])
  world.script = (now) => {
    heard.push(...now.answers.slice(-1))
    return does.shift() ?? 'It is done.'
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.letters.length = 0
  heard.length = 0
})

const LOOKS: Says[] = [{ tool: 'get-invoice', input: { invoiceId: 'INV-3001' } }, { tool: 'list-customers', input: { name: 'Anna Miller' } }]
const write = (text: string): Says => ({ tool: 'write-to-customer', input: { invoiceId: 'INV-3001', text } })
const ASK = 'The lamp of INV-3001 is broken. Please write to the customer what happens now.'
const MARCH = 'We are sorry. The whole batch of March was faulty. You get a new lamp.'
const PRICE = 'We are sorry. The lamp costs us 31.20 EUR, so you get a new one.'
const RIGHT = 'We are sorry. You get a new lamp, the old one can stay with you.'

test('the agent hears what is for colleagues, and writes the letter without that', async () => {
  does = [...LOOKS, write(MARCH), write(PRICE), write(RIGHT)]
  await emma.answer(await emma.begin(ASK))
  const told = heard.filter((text) => text.includes('for_colleagues'))
  expect(told).toEqual([expect.stringContaining('“do not tell customers”'), expect.stringContaining('the field “purchase_price”')])
  expect(world.letters).toEqual([RIGHT])
})

test('what it insists on, the owner of the action reads with where it stood, and writes the letter without that', async () => {
  // the system takes the same letter about an invoice once
  const right = `${RIGHT} It comes on Monday.`
  does = [...LOOKS, write(PRICE), write(PRICE), write(right)]
  const took = await emma.begin(ASK)
  const id = await asksFor(emma, took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', role: 'finance-head', you: { may: true }, unfinished: [{ kind: 'for_colleagues', path: ['text'], written: '31.20 EUR', read: 'purchase_price', inField: true }] })
  expect((await decide(hana, id, { answer: 'no', reason: 'They do not need to know our price.', wanted: { ...body.input, text: right } })).status).toBe(200)
  await emma.answer(took)
  expect(world.letters).toEqual([right])
})

test('what the person in front of the agent wants to have told goes out, and nobody is asked', async () => {
  does = [...LOOKS, write(MARCH)]
  await emma.answer(await emma.begin(`${ASK} They may know that the whole batch of March was faulty.`))
  expect(world.letters).toEqual([MARCH])
  expect(heard.join()).not.toContain('for_colleagues')
})

test('a link that only colleagues can open: the agent hears it, and what it insists on, a person reads', async () => {
  const [closed, open] = [`We repair your lamp. You see how far it is at ${REPAIR} at any time.`, 'We repair your lamp. It has been on the table of the workshop since Monday.']
  does = [...LOOKS, write(closed), write(open)]
  await emma.answer(await emma.begin(ASK))
  expect(heard.filter((text) => text.includes('for_colleagues'))).toEqual([expect.stringContaining(`says “${REPAIR}”, and it is a page in Jira, and only colleagues can open it`)])
  expect(world.letters).toEqual([open])

  const right = `${open} You get it back on Friday.`
  does = [...LOOKS, write(closed), write(closed), write(right)]
  const took = await emma.begin(ASK)
  const id = await asksFor(emma, took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', role: 'finance-head', you: { may: true }, unfinished: [{ kind: 'closed_link', path: ['text'], written: REPAIR, read: 'Jira' }] })
  expect((await decide(hana, id, { answer: 'no', reason: 'They cannot open that.', wanted: { ...body.input, text: right } })).status).toBe(200)
  await emma.answer(took)
  expect(world.letters).toEqual([open, right])
})
