/**
 * Money goes to somebody of the company, and this person is one of those who may say yes to it (#2215). The program, its gateway, its inbox and the connector are
 * the real ones, and Ledgerly answers over HTTP: what counts is what each person reads over HTTP, and what stands in Ledgerly at the end.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { lookAtApproval } from '../inbox/cards/approval.ts'
import { lookAtQuestion } from '../inbox/cards/question.ts'
import { CardWriter } from '../inbox/cards/values.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, askQuestion } from './inbox-things.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { LEDGERLY_ENV, newInvoice, refundsIn, refundsOf, withLedgerly } from './undo-things.ts'

let business: FakeBusiness
let t: TestInstallation
let program: Program
let anna: TestCaller
let ben: TestCaller
let olga: TestCaller

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
  program = await t.start({ env: LEDGERLY_ENV }, t.settings((text) => withLedgerly(text, business)))
  anna = await addPerson(program, 'Anna', { finance: ['finance-lead'] }, { email: 'anna@acme.test' })
  ben = await addPerson(program, 'Ben', { finance: ['finance-lead'] }, { email: 'ben@acme.test' })
  olga = await addPerson(program, 'Olga', { finance: ['finance-lead', 'operator'] }, { email: 'olga@acme.test' })
})
afterAll(async () => {
  await t.drop()
  await business.stop()
})

const at = (kind: 'approvals' | 'questions', id: string) => `/api/v1/areas/finance/${kind}/${id}`
const get = (who: TestCaller, path: string) => call(program, who, 'GET', path)
const decide = async (who: TestCaller, id: string) => {
  const { status, body } = await call(program, who, 'POST', `${at('approvals', id)}/decide`, { answer: 'yes' })
  return [status, body.error?.code ?? body.problem?.code ?? body.outcome]
}
/** The lines below the card that somebody gets in a chat program. */
async function notesOf(who: TestCaller, about: 'approval' | 'question', id: string, language: 'en' | 'de' = 'en'): Promise<readonly string[] | null> {
  const [here, writer] = [{ areaId: 'finance', channel: 'teams' as const, personId: who.id, about, id, language, onlyName: false }, new CardWriter(language, 'Europe/Berlin', new Date())]
  const there = { approvals: 'all' as const, alsoForGood: true, questions: true, tellsWhatWaits: true }
  const now = await (about === 'approval' ? lookAtApproval(program.runtime, here, writer, there, false) : lookAtQuestion(program.runtime, here, writer, there))
  return now.kind === 'open' ? now.card.notes : null
}
const waitsFor = async (who: TestCaller): Promise<string[]> => (await get(who, '/api/v1/areas/finance/inbox')).body.entries.map(({ id }: { id: string }) => id)

/** A refund of 700 euros that goes to this person. */
async function waiting(employee: string): Promise<{ id: string; invoiceId: string; again: () => Promise<string> }> {
  const [refunds, invoiceId] = [await refundsIn(program, { employee }), await newInvoice(business)]
  const first = await refunds.ask(invoiceId, '700.00')
  if (first.kind !== 'waiting') throw new Error(JSON.stringify(first))
  return { id: first.approvalId, invoiceId, again: async () => (await refunds.ask(invoiceId, '700.00', first.approvalId)).kind }
}

test('700 euros go to Anna, who leads the finances: it waits for Ben, she finds nothing of it, and her yes books nothing', async () => {
  const { id, invoiceId, again } = await waiting('Anna@Acme.test')
  expect([await waitsFor(anna), await waitsFor(ben)]).toEqual([[], [id]])
  expect((await get(anna, '/api/v1/areas/finance/inbox/count')).body).toMatchObject({ waiting: 0 })

  // as an approval that is not there
  expect(await get(anna, at('approvals', id))).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  expect(await decide(anna, id)).toEqual([404, 'not_found'])
  expect([await again(), refundsOf(business, invoiceId)]).toEqual(['waiting', []])

  expect((await get(ben, at('approvals', id))).body).toMatchObject({ you: { may: true, why: null }, neverBy: ['Anna@Acme.test'], isAboutYou: false })
  // the card in a chat program has the same line, and there is none for her
  expect(await notesOf(ben, 'approval', id)).toContain('Not asked, because it is about them: Anna@Acme.test.')
  expect(await notesOf(anna, 'approval', id)).toBeNull()
  expect(await decide(ben, id)).toEqual([200, 'taken'])
  expect([await again(), refundsOf(business, invoiceId)]).toEqual(['done', ['booked']])
  const [decision] = (await get(ben, at('approvals', id))).body.decisions
  expect(decision).toMatchObject({ answer: 'yes', isAboutThem: false })
  expect(decision.saw).toMatch(/^Must not decide, because it is about them: Anna@Acme\.test$/m)
})

test('whoever sees every case of the area hears why they may not, and an address that is none books nothing and asks nobody', async () => {
  const { id } = await waiting('olga@acme.test')
  expect((await get(olga, at('approvals', id))).body).toMatchObject({ you: { may: false, why: 'kept_out' }, neverBy: ['olga@acme.test'] })
  expect(await decide(olga, id)).toEqual([200, 'kept_out'])

  const [refunds, invoiceId] = [await refundsIn(program, { employee: 'Anna Schmidt' }), await newInvoice(business)]
  const refused = await refunds.ask(invoiceId, '700.00')
  expect(refused).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('nobody can tell who') })
  expect(refundsOf(business, invoiceId)).toEqual([])
})

test('a package that says nothing: Anna is asked as before, reads that her own address stands there, and the record keeps it', async () => {
  const id = await askApproval(program, { role: 'finance-lead', input: { invoice_id: 'INV-1', amount: '800.00', employee: 'anna@acme.test' } })
  expect((await get(anna, at('approvals', id))).body).toMatchObject({ you: { may: true }, neverBy: [], isAboutYou: true })
  expect((await get(ben, at('approvals', id))).body).toMatchObject({ you: { may: true }, neverBy: [], isAboutYou: false })
  expect(await notesOf(anna, 'approval', id, 'de')).toContain('Ihre eigene E-Mail-Adresse steht darin. Wenn es um Sie geht, lassen Sie jemand anderen entscheiden.')
  expect((await notesOf(ben, 'approval', id))!.join(' ')).not.toMatch(/Your own email address|Not asked/)
  expect(await decide(anna, id)).toEqual([200, 'taken'])
  const [decision] = (await get(ben, at('approvals', id))).body.decisions
  expect(decision).toMatchObject({ person: 'Anna', answer: 'yes', isAboutThem: true })
  expect(decision.saw).toContain('The email address of whoever decides stands in this request.')
})

test('a question about Anna waits for Ben alone, and only he can answer it', async () => {
  const id = await askQuestion(program, { role: 'finance-lead', never: ['anna@acme.test'] })
  expect([(await waitsFor(anna)).includes(id), (await waitsFor(ben)).includes(id)]).toEqual([false, true])
  expect((await get(anna, at('questions', id))).status).toBe(404)
  expect((await get(ben, at('questions', id))).body).toMatchObject({ you: { may: true }, neverBy: ['anna@acme.test'] })
  expect([await notesOf(anna, 'question', id), (await notesOf(ben, 'question', id))?.includes('Not asked, because it is about them: anna@acme.test.')]).toEqual([null, true])
})
