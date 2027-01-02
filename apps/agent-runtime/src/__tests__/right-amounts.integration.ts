/**
 * "You get 84.03 euros back", and the customer has paid 100, in the whole program (docs/agents/right-amounts.md): the agent hears that the tax is not in it and
 * writes the right amount. What it insists on, a person reads with the field and with how much it is.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Says, Talker, withLetters } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const ORDER = { id: 'C-1001', name: 'Anna Miller', net_amount: '84.03', tax_amount: '15.97', gross_amount: '100.00', currency: 'EUR' }
const FIND = `id: list-customers
title: Orders of a customer
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string, maxLength: 100 } }, required: [name] }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, net_amount: { type: string }, tax_amount: { type: string }, gross_amount: { type: string }, currency: { type: string } }, required: [id] } } }, required: [customers] }
state: approved
source: { kind: document, ref: returns.md }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`

const world = new HelpdeskWorld()
world.customers = [ORDER]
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
const ASK = 'The customer of INV-3001 has sent the lamp back. Please write what happens now.'
const NET = 'We have your lamp. You get 84.03 euros back within five days.'
const GROSS = 'We have your lamp. You get 100.00 euros back within five days.'

test('the agent hears that the tax is not in it, and writes the letter with the right amount', async () => {
  does = [...LOOKS, write(NET), write(GROSS)]
  await emma.answer(await emma.begin(ASK))
  expect(heard.filter((text) => text.includes('wrong_amount'))).toEqual([expect.stringContaining('“84.03 euros”: you have read it in the field “net_amount”, and there the tax is not in it. With the tax it is 100.00 EUR')])
  expect(world.letters).toEqual([GROSS])
})

test('what it insists on, the owner of the action reads with the right amount, and writes the letter with it', async () => {
  // the system takes the same letter about an invoice once
  const right = `${GROSS} Thank you.`
  does = [...LOOKS, write(NET), write(NET), write(right)]
  const took = await emma.begin(ASK)
  const id = await asksFor(emma, took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', role: 'finance-head', you: { may: true }, unfinished: [{ kind: 'wrong_amount', path: ['text'], written: '84.03 euros', amountIs: 'without_tax', read: 'net_amount', is: '100.00 EUR' }] })
  expect((await decide(hana, id, { answer: 'no', reason: 'Write what they have paid.', wanted: { ...body.input, text: right } })).status).toBe(200)
  await emma.answer(took)
  expect(world.letters).toEqual([right])
})

test('an employee asks the agent how much it was: it hears the same before they read its answer', async () => {
  does = [...LOOKS, 'Anna Miller has paid 84.03 euros.', 'Anna Miller has paid 100.00 euros.']
  expect(JSON.stringify(await emma.answer(await emma.begin('How much has the customer of INV-3001 paid for the lamp?')))).toContain('has paid 100.00 euros.')
  // it has written both
  expect(does).toEqual([])
})

test('the amount that the person in front of the agent names goes out, and nobody is asked', async () => {
  does = [...LOOKS, write(NET)]
  await emma.answer(await emma.begin(`${ASK} We have agreed on 84.03 euros.`))
  expect(world.letters).toEqual([NET])
  expect(heard.join()).not.toContain('wrong_amount')
})
