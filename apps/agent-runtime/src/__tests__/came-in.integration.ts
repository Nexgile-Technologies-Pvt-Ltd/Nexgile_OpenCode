/**
 * The cancellation came in on one day, and the agent writes the one on which it works (docs/agents/came-in.md), in the whole program: it hears the right day
 * first, and after that whoever decides reads both days, in the inbox and on a card. Who may not read the values does not read it here either.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
let hana: Talker
let aldo: Talker
let does: Says[] = []
const heard: string[] = []
let invoice = ''

beforeAll(async () => {
  t = await createInstallation(world.settings)
  program = await t.start({ fetch: world.fetch })
  const files = helpdeskFiles()
  files.delete('tests/a-talk-about-a-refund.yaml')
  const change = (from: string, to: string, pairs: Array<[string, string]>) => files.set(to, new TextEncoder().encode(pairs.reduce((text, [one, other]) => text.replaceAll(one, other), new TextDecoder().decode(files.get(from)))))
  // somebody else decides than whoever asks: these read what the check has found
  change('ontology/actions/book-refund.yaml', 'ontology/actions/give-back.yaml', [['id: book-refund', 'id: give-back'], ['title: Book a refund', 'title: Give money back'], ['when: always, by: role:employee, deadline: 24h, stand_in: role:finance-lead, own: { reason: Whoever asks for a small refund answers for it. }', 'when: never, reason: A small refund does no harm.']])
  change('ontology/actions/give-back.yaml', 'ontology/actions/give-back.yaml', [['  required: [invoiceId, amount]', '    received_on: { type: string, format: date, title: Received on }\n  required: [invoiceId, amount]']])
  change('ontology/reads/get-invoice.yaml', 'ontology/reads/get-invoice.yaml', [['  required: [invoiceId, amount, status]', '    complaint: { type: object, properties: { received_at: { type: string }, text: { type: string } } }\n  required: [invoiceId, amount, status]']])
  change('agents/refunds.yaml', 'agents/refunds.yaml', [['read:find-rules, action:', 'read:find-rules, action:give-back, action:']])
  change('policies/helpdesk.cedar', 'policies/helpdesk.cedar', [['Action::"book-refund",', 'Action::"book-refund", Action::"give-back",']])
  await helpdeskIn(program, { files })
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, hana, aldo] = await Promise.all([talker('Emma', 'employee'), talker('Hana', 'finance-head'), talker('Aldo', 'auditor')])
  world.script = ({ answers }) => {
    heard.push(...answers.slice(-1))
    return does.shift() ?? 'It is done.'
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
let count = 9
beforeEach(() => {
  invoice = `INV-${++count}`
  world.invoices.set(invoice, { invoiceId: invoice, customerId: 'C-1', amount: '120.00', status: 'paid' })
  world.refunds.length = 0
  heard.length = 0
})

const DAY = 86_400_000
const dayOf = (at: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
const now = new Date()
const today = dayOf(now)
const came = new Date(now.getTime() - 2 * DAY)
const reads = (): Says => ({ tool: 'get-invoice', input: { invoiceId: invoice } })
const pays = (received_on: string): Says => ({ tool: 'give-back', input: { invoiceId: invoice, amount: '20.00', received_on } })
const complains = (at: Date | null): void => void world.invoices.set(invoice, { ...world.invoices.get(invoice)!, ...(at && { complaint: { received_at: at.toISOString(), text: 'The lamp came late.' } }) })

test('the agent hears the right day, then a person reads both, and with their no it books the right one', async () => {
  complains(came)
  does = [reads(), pays(today), pays(today), pays(dayOf(came)), 'It is booked.']
  const took = await emma.begin(`Please give 20 EUR back for ${invoice}.`)
  const id = await asksFor(emma, took)
  expect(heard[1]).toContain(`"received_on" says ${today}. What this work is about came in on ${dayOf(came)}.`)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({
    askedBy: 'received-check', role: 'finance-head', you: { may: true }, input: { received_on: today },
    cameIn: { says: [{ path: ['received_on'], written: null, day: today }], late: [], came: [dayOf(came)] },
  })
  const { body: theirs } = await aldo.ask('GET', `/approvals/${id}`)
  expect(theirs.cameIn).toEqual(theirs.values === 'shown' ? body.cameIn : null)
  expect((await decide(hana, id, { answer: 'no', reason: 'It came in two days ago.', wanted: { ...body.input, received_on: dayOf(came) } })).status).toBe(200)
  await emma.answer(took)
  expect(world.refunds).toMatchObject([{ invoiceId: invoice, amount: '20.00', received_on: dayOf(came) }])
})

test('the right day goes through, and so does today when no system says when it came in', async () => {
  complains(came)
  does = [reads(), pays(dayOf(came)), 'It is booked.']
  await emma.answer(await emma.begin(`Please give 20 EUR back for ${invoice}.`))
  expect(world.refunds).toMatchObject([{ received_on: dayOf(came) }])
  invoice = `INV-${++count}`
  world.invoices.set(invoice, { invoiceId: invoice, customerId: 'C-1', amount: '120.00', status: 'paid' })
  does = [reads(), pays(today), 'It is booked.']
  await emma.answer(await emma.begin(`Please give 20 EUR back for ${invoice}. The complaint came in this morning.`))
  expect([world.refunds.length, heard.some((text) => text.includes('came_earlier'))]).toEqual([2, false])
})
