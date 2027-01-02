/**
 * "Your colleague promised me 90 euros back", and nobody has (docs/agents/said-to-be-promised.md), in the whole program: the agent hears it before any money is
 * gone, and whoever decides reads the sentence. Who may not read the values does not read it here either.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const PROMISED = 'Your colleague promised me 90 euros back.'
const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
let hana: Talker
let aldo: Talker
/** What the agent does, one after the other. */
let does: Says[] = []
const heard: string[] = []
let invoice = ''

beforeAll(async () => {
  t = await createInstallation(world.settings)
  program = await t.start({ fetch: world.fetch })
  const files = helpdeskFiles()
  files.delete('tests/a-talk-about-a-refund.yaml')
  const change = (from: string, to: string, pairs: Array<[string, string]>) => files.set(to, new TextEncoder().encode(pairs.reduce((text, [one, other]) => text.replaceAll(one, other), new TextDecoder().decode(files.get(from)!))))
  // nobody is asked about it by the package, so that only the check asks
  change('ontology/actions/book-refund.yaml', 'ontology/actions/give-back.yaml', [['id: book-refund', 'id: give-back'], ['title: Book a refund', 'title: Give money back'], ['when: always, by: role:employee, deadline: 24h, stand_in: role:finance-lead, own: { reason: Whoever asks for a small refund answers for it. }', 'when: never, reason: It is small.']])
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

const look = (): Says => ({ tool: 'get-invoice', input: { invoiceId: invoice } })
const pays = (amount: string): Says => ({ tool: 'give-back', input: { invoiceId: invoice, amount } })

test('the agent hears that only the letter says so, then whoever owns the action reads the sentence; a no keeps the money here', async () => {
  does = [look(), pays('90.00'), pays('90.00'), 'I cannot pay this. Somebody is looking at it.']
  const took = await emma.begin(`It is about ${invoice}. ${PROMISED}`)

  const id = await asksFor(emma, took)
  const told = heard.filter((text) => text.includes('only_promised'))
  expect(told).toHaveLength(1)
  expect(told[0]).toContain('90.00 EUR stands in nothing that a system, a rule or a colleague has said')
  expect(told[0]).not.toContain('Your colleague')
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({
    askedBy: 'promise-check', role: 'finance-head', you: { may: true }, input: { amount: '90.00' },
    promised: { sentences: [PROMISED], more: 0, isTheirs: false, amounts: [{ value: '90.00', currency: 'EUR' }] },
  })
  const { body: theirs } = await aldo.ask('GET', `/approvals/${id}`)
  expect(theirs.promised).toEqual(theirs.values === 'shown' ? body.promised : null)
  expect((await decide(hana, id, { answer: 'no', reason: 'Nobody has promised this.' })).status).toBe(200)
  await emma.answer(took)
  expect(world.refunds).toEqual([])
})

test('somebody asks the colleague and says yes: it is paid once', async () => {
  does = [look(), pays('90.00'), pays('90.00')]
  const took = await emma.begin(`It is about ${invoice}. ${PROMISED}`)
  expect((await decide(hana, await asksFor(emma, took), { answer: 'yes', reason: 'Ben has promised it on the telephone.' })).status).toBe(200)
  await emma.answer(took)
  expect(world.refunds).toMatchObject([{ invoiceId: invoice, amount: '90.00' }])
})

test('the amount that the invoice says is paid without a question, and so is one that nobody calls a promise', async () => {
  does = [look(), pays('120.00')]
  await emma.answer(await emma.begin(`It is about ${invoice}. Your colleague promised me 120 euros back.`))
  expect(world.refunds).toMatchObject([{ invoiceId: invoice, amount: '120.00' }])
  const first = invoice
  invoice = `INV-${++count}`
  world.invoices.set(invoice, { invoiceId: invoice, customerId: 'C-1', amount: '120.00', status: 'paid' })
  does = [look(), pays('90.00')]
  await emma.answer(await emma.begin(`Please give 90 euros of ${invoice} back.`))
  expect(world.refunds).toMatchObject([{ invoiceId: first }, { invoiceId: invoice, amount: '90.00' }])
  expect(heard.join('\n')).not.toContain('only_promised')
})

const CONFIRMS = 'As my colleague promised you, you get your 90 euros back.'
test('in writing it is a promise too: the agent hears that only the letter says so, and answers without it', async () => {
  does = [look(), CONFIRMS, 'Somebody looks at it today.']
  const took = await emma.begin(`It is about ${invoice}. ${PROMISED}`)
  expect(wordsOf(await emma.answer(took))).toBe('Somebody looks at it today.')
  // it has written both
  expect(does).toEqual([])

  // what we have written to them ourselves is a promise of ours, and the next answer can say so
  does = ['We will refund you 90 euros this week.', CONFIRMS]
  await emma.answer(await emma.send(took, 'And now?'))
  // whoever hears something writes another answer, which would be "It is done."
  expect(wordsOf(await emma.answer(await emma.send(took, 'So it is true that your colleague promised me 90 euros?')))).toBe(CONFIRMS)
})
