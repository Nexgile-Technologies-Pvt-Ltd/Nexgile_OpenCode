/**
 * New terms hold from 1 January 2027, and the order is of December (docs/agents/which-day-counts.md), in the whole program: the agent hears it beside the document
 * and once more before any money is gone, and whoever decides reads both days. Who may not read the values does not read it here either.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const TERMS = '---\nid: late\ntitle: When a parcel is late\n---\n\n# When a parcel is late\n\nValid from 1 January 2027.\n\n## What the customer gets\n\nA lamp that comes more than five days late gives 20 EUR back.\n'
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
  files.set('documents/late.md', new TextEncoder().encode(TERMS))
  const change = (from: string, to: string, pairs: Array<[string, string]>) => files.set(to, new TextEncoder().encode(pairs.reduce((text, [one, other]) => text.replaceAll(one, other), new TextDecoder().decode(files.get(from)))))
  // somebody else decides than whoever asks: these read what the check has found
  change('ontology/actions/book-refund.yaml', 'ontology/actions/give-back.yaml', [['id: book-refund', 'id: give-back'], ['title: Book a refund', 'title: Give money back'], ['when: always, by: role:employee, deadline: 24h, stand_in: role:finance-lead, own: { reason: Whoever asks for a small refund answers for it. }', 'when: never, reason: A small refund does no harm.']])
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

const search = (): Says => ({ tool: 'find-rules', input: { question: 'a lamp that comes late' } })
const pays = (amount: string): Says => ({ tool: 'give-back', input: { invoiceId: invoice, amount } })
const asks = (day: string): string => `I ordered a lamp on ${day} (${invoice}), and it came ten days late. What do I get?`

test('the agent hears it twice, then a person reads both days, and a no keeps the money here', async () => {
  does = [search(), pays('20.00'), pays('20.00'), 'A colleague looks at it.']
  const took = await emma.begin(asks('28 December 2026'))
  const id = await asksFor(emma, took)
  expect(heard[0]).toContain('only from 2027-01-01 on, and the order of this case is of 2026-12-28.')
  expect(heard[1]).toContain('“20.00 EUR” stands in a document that holds only from 2027-01-01 on, and the order of this case is of 2026-12-28.')
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({
    role: 'finance-head', you: { may: true }, input: { amount: '20.00' },
    otherDay: { says: ['20.00 EUR'], documents: [{ title: 'When a parcel is late', from: '2027-01-01', until: null }], of: { kind: 'order', day: '2026-12-28' }, askedOn: null },
  })
  const { body: theirs } = await aldo.ask('GET', `/approvals/${id}`)
  expect(theirs.otherDay).toEqual(theirs.values === 'shown' ? body.otherDay : null)
  expect((await decide(hana, id, { answer: 'no', reason: 'It was 10 euros then.' })).status).toBe(200)
  await emma.answer(took)
  expect(world.refunds).toEqual([])
})

test('nobody hears anything about an order of January', async () => {
  does = [search(), pays('20.00')]
  const took = await emma.begin(asks('2 January 2027'))
  const { body } = await hana.ask('GET', `/approvals/${await asksFor(emma, took)}`)
  expect([body.askedBy, body.otherDay, heard.some((text) => text.includes('only from 2027-01-01'))]).toEqual(['documents-check', null, false])
  expect((await decide(hana, body.id, { answer: 'yes' })).status).toBe(200)
  await emma.answer(took)
  expect(world.refunds).toMatchObject([{ invoiceId: invoice, amount: '20.00' }])
})
