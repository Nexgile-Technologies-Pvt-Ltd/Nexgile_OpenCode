/**
 * The letter goes to one customer, and something of another one stands in it, in the whole program (docs/agents/of-somebody-else.md): the agent hears it and
 * takes the right one. What it insists on, a person reads with whose it is. Who may not read the values does not read them here either.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Heard, type Says, Talker, withLetters } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const CONTENT = `    content:
      places: { input: { name: hide }, from_outside: { name: hide }, to_model: { name: hide } }
`
const MAGDALENA = { id: 'C-1001', name: 'Magdalena Hollerbach', street: '12 Lime Street', account: 'DE89 3704 0044 0532 0130 00' }
const FRIEDRICH = { id: 'C-1002', name: 'Friedrich Hollerbach', street: '5 Oak Road', account: 'DE02 1203 0000 0000 2020 51' }
const FIND = `id: list-customers
title: Customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string, maxLength: 100 } }, required: [name] }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string, title: Name }, street: { type: string, title: Street }, account: { type: string, title: Account } }, required: [id] } } }, required: [customers] }
state: approved
source: { kind: document, ref: returns.md }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`

const world = new HelpdeskWorld()
world.customers = [MAGDALENA, FRIEDRICH]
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
  world.letters.length = 0
  heard.length = 0
})

/** The names as the model reads them. */
const find = (number: number) => ({ asked }: Heard): Says => ({ tool: 'list-customers', input: { name: new RegExp(String.raw`\[person ${number} \w{5}\]`, 'u').exec(asked.join('\n'))![0] } })
const invoice: Says = { tool: 'get-invoice', input: { invoiceId: 'INV-3001' } }
const write = (text: string): Says => ({ tool: 'write-to-customer', input: { invoiceId: 'INV-3001', text } })
const LOOKS = [invoice, find(1), find(2)]
const ASK = 'Magdalena Hollerbach and Friedrich Hollerbach have both written. Please tell the customer of INV-3001 where the money goes.'

test('the agent hears whose account it is, and takes the one of the customer who gets the letter', async () => {
  // the model reads signs in the place of the names and of the accounts, and writes them
  const pays = (number: number) => (): Says => write(`We pay it back to ${new RegExp(String.raw`\[iban ${number} \w{5}\]`, 'u').exec(heard.join('\n'))![0]}.`)
  does = [...LOOKS, pays(2), pays(1)]
  await emma.answer(await emma.begin(ASK))
  const told = heard.find((text) => text.includes('of_somebody_else'))!
  expect(told).toMatch(/"text" has the account “\[iban 2 \w{5}\]”, and you have read it at \[person 2 \w{5}\] \(C-1002\) alone/u)
  expect(heard.join('\n')).not.toMatch(/Hollerbach|DE02|DE89/u)
  expect(world.letters).toEqual([`We pay it back to ${MAGDALENA.account.replaceAll(" ", "")}.`])
})

test('the owner of the action reads whose it is and writes what belongs there; an auditor reads no more than the values allow', async () => {
  const wrong = write(`It goes to ${FRIEDRICH.street}, as you have asked.`)
  const right = `It goes to ${MAGDALENA.street}, as you have asked.`
  does = [...LOOKS, wrong, wrong, write(right)]
  const took = await emma.begin(ASK)
  const id = await asksFor(emma, took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', role: 'finance-head', you: { may: true }, unfinished: [{ kind: 'of_another', path: ['text'], written: '5 Oak Road', read: 'Friedrich Hollerbach (C-1002)' }] })
  const { body: theirs } = await aldo.ask('GET', `/approvals/${id}`)
  expect([theirs.values, theirs.unfinished.length]).toEqual(theirs.values === 'shown' ? ['shown', 1] : [theirs.values, 0])
  expect((await decide(hana, id, { answer: 'no', reason: 'That is the other one.', wanted: { ...body.input, text: right } })).status).toBe(200)
  await emma.answer(took)
  expect(world.letters).toEqual([right])
})

test('what the person in front of the agent has written themselves goes out, and nobody is asked', async () => {
  const letter = `It goes to ${FRIEDRICH.street} this time.`
  does = [...LOOKS, write(letter)]
  await emma.answer(await emma.begin(`${ASK} This time send it to ${FRIEDRICH.street}.`))
  expect(world.letters).toEqual([letter])
  expect(heard.join()).not.toContain('of_somebody_else')
})
