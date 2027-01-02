/**
 * The scan of a pile in the whole program (#2215): an agent gets a file with three invoices in a conversation and takes the amount of one for the number of another.
 * It hears that first. What it asks for again all the same, a person reads with the pages on which it stands, and who may not read the values does not read where they are.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { handIn } from './handed-in.ts'
import { asksFor, decide, helpdeskIn, HELPER, HelpdeskWorld, Talker, type Took } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
let hana: Talker
let aldo: Talker
/** What the agent asks for, one after the other. */
let books: Array<{ invoiceId: string; amount: string }> = []
let heard: string[] = []

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replace('features: [', 'features: [files, '))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program)
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, hana, aldo] = await Promise.all([talker('Emma', 'employee'), talker('Hana', 'employee'), talker('Aldo', 'auditor')])
  world.script = (now) => {
    heard = now.answers.map((answer) => JSON.stringify(answer))
    const next = books[now.answers.length]
    return next === undefined ? 'It is done.' : { tool: 'book-refund', input: next }
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.invoices.clear()
})

/** Each test has invoices of its own: a refund of one is booked once. */
async function begin(nth: number): Promise<{ took: Took; file: string; bills: Array<{ invoiceId: string; amount: string }> }> {
  const bills = [1, 2, 3].map((one) => ({ invoiceId: `INV-${nth}00${one}`, amount: `${nth}${one}8.5${one}` }))
  for (const { invoiceId, amount } of bills) world.invoices.set(invoiceId, { invoiceId, customerId: 'C-1', amount, status: 'paid' })
  const pages = bills.map(({ invoiceId, amount }) => ({ lines: ['Lamp House Ltd', `Invoice no. ${invoiceId}`, `Total ${amount} EUR`] }))
  const { id } = await handIn(program, 'pile.pdf', pdfFile(pages), emma.who)
  const { status, body } = await emma.ask('POST', '/conversations', { ...HELPER, text: 'Please refund the first invoice in this file.', files: [id] })
  expect([status, body]).toEqual([201, expect.anything()])
  return { took: body as Took, file: id, bills }
}

test('the agent hears that it has mixed two invoices, takes all of it from one, and whoever is asked reads on which page that stands', async () => {
  books = [{ invoiceId: 'INV-1001', amount: '128.52' }, { invoiceId: 'INV-1001', amount: '118.51' }]
  const { took, file, bills } = await begin(1)
  expect(books[1]).toEqual(bills[0]!)
  const id = await asksFor(emma, took)
  expect(heard[0]).toContain('Refused (mixed_papers)')
  expect(JSON.parse(heard[0]!)).toContain('"invoiceId" on page 1; "amount" on page 2')
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'action:book-refund', papers: { file, documents: 3, isMixed: false, parts: [{ from: 1, to: 1, fields: [['invoiceId'], ['amount']] }] } })
  expect((await decide(hana, id, { answer: 'yes' })).status).toBe(200)
  await emma.answer(took)
  expect(world.refunds.at(-1)).toMatchObject(bills[0]!)
})

test('what it asks for again all the same, a person reads with the pages of both, and a no with words brings the right one', async () => {
  const wrong = { invoiceId: 'INV-2001', amount: '238.53' }
  books = [wrong, wrong, { invoiceId: 'INV-2001', amount: '218.51' }]
  const { took, file } = await begin(2)
  const id = await asksFor(emma, took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body.papers).toEqual({ file, documents: 3, isMixed: true, parts: [{ from: 1, to: 1, fields: [['invoiceId']] }, { from: 3, to: 3, fields: [['amount']] }] })
  const { body: theirs } = await aldo.ask('GET', `/approvals/${id}`)
  expect(theirs.papers === null).toBe(theirs.values !== 'shown')
  expect((await decide(hana, id, { answer: 'no', reason: 'That is the amount of the third invoice.' })).status).toBe(200)
  let right = id
  await until('the next approval', async () => (right = (await emma.answer(took, ['waits'])).parts.findLast(({ kind }: { kind: string }) => kind === 'approval').id) !== id)
  expect((await hana.ask('GET', `/approvals/${right}`)).body.papers).toMatchObject({ isMixed: false })
  expect((await decide(hana, right, { answer: 'yes' })).status).toBe(200)
  await emma.answer(took)
  expect(world.refunds.at(-1)).toMatchObject({ invoiceId: 'INV-2001', amount: '218.51' })
})
