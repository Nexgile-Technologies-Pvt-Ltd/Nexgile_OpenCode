/**
 * A letter says that the customer has a new bank, and the next small refund goes there (#2215). The program, its gateway, its ledger and the connector are the real ones,
 * and Ledgerly answers over HTTP, so what counts is what stands in Ledgerly at the end, and what whoever is asked reads over HTTP and on a card.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { lookAtApproval } from '../inbox/cards/approval.ts'
import { CardWriter } from '../inbox/cards/values.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { LEDGERLY_ENV, newInvoice, refundsIn, refundsOf, withLedgerly } from './undo-things.ts'

const OLD = 'DE89 3704 0044 0532 0130 00'
const NEW = 'GB29 NWBK 6016 1331 9268 19'
/** As the Runtime keeps an account that it hides. */
const kept = (iban: string): string => iban.replaceAll(' ', '').toUpperCase()

let business: FakeBusiness
let t: TestInstallation
let program: Program
let lena: TestCaller
let otto: TestCaller
/** The program with what those who decide may read of the values that the area hides. */
let startWith: (shownToPeople: string[]) => Promise<Program>

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
  const settings = t.settings((text) => withLedgerly(text, business))
  startWith = (shownToPeople) => t.start({ env: LEDGERLY_ENV }, { ...settings, areas: settings.areas.map((area) => ({ ...area, content: { ...area.content, shownToPeople } as never })) })
  program = await startWith(['iban'])
  lena = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
  otto = await addPerson(program, 'Otto', { finance: ['auditor'] })
})
afterAll(async () => {
  await t.drop()
  await business.stop()
})

const approval = (id: string) => `/api/v1/areas/finance/approvals/${id}`
/** The lines below the card that somebody gets in a chat program. */
async function notesOf(who: TestCaller, id: string, language: 'en' | 'de' = 'en'): Promise<readonly string[]> {
  const now = await lookAtApproval(program.runtime, { areaId: 'finance', channel: 'teams' as const, personId: who.id, about: 'approval' as const, id, language, onlyName: false }, new CardWriter(language, 'Europe/Berlin', new Date()), { approvals: 'all' as const, alsoForGood: true, questions: true, tellsWhatWaits: true }, false)
  if (now.kind !== 'open') throw new Error(now.kind)
  return now.card.notes
}
async function pay(customerId: string, iban: string) {
  const [refunds, invoiceId] = [await refundsIn(program, { to: { customerId, iban } }), await newInvoice(business)]
  const result = await refunds.ask(invoiceId, '10.00')
  const id = result.kind === 'waiting' ? result.approvalId : ''
  return { kind: result.kind, id, invoiceId, booked: () => refundsOf(business, invoiceId).length, again: async () => (await refunds.ask(invoiceId, '10.00', id)).kind }
}
const yes = async (who: TestCaller, id: string): Promise<void> => expect((await call(program, who, 'POST', `${approval(id)}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken' })

test('ten euros go to another account than before: they wait, and whoever is asked reads both accounts and how to ask the customer', async () => {
  const first = await pay('cus-2001', OLD)
  expect([first.kind, first.booked()]).toEqual(['waiting', 0])
  expect((await call(program, lena, 'GET', approval(first.id))).body).toMatchObject({ askedBy: 'action:book-refund', because: null, elsewhere: { kind: 'first', to: [kept(OLD)], for: ['cus-2001'], count: 0, since: null, last: null, was: null, isHidden: false } })
  expect((await notesOf(lena, first.id)).join('\n')).toContain('No earlier one for cus-2001 is known here, so nobody has looked at this place yet: ')
  await yes(lena, first.id)
  expect([await first.again(), first.booked()]).toEqual(['done', 1])

  // the same account goes out by itself, however it is written
  const same = await pay('cus-2001', OLD.replaceAll(' ', '').toLowerCase())
  expect([same.kind, same.booked()]).toEqual(['done', 1])

  const other = await pay('cus-2001', NEW)
  expect([other.kind, other.booked()]).toEqual(['waiting', 0])
  const { body } = await call(program, lena, 'GET', approval(other.id))
  expect(body).toMatchObject({
    askedBy: 'action:book-refund', because: null, together: null, role: 'finance-lead', you: { may: true },
    elsewhere: { kind: 'another', to: [kept(NEW)], for: ['cus-2001'], count: 2, since: expect.any(String), last: expect.any(String), was: [kept(OLD)], isHidden: false },
  })
  expect(body.trueValues).toEqual(['iban'])
  const notes = (await notesOf(lena, other.id)).join('\n')
  expect(notes).toMatch(/Goes somewhere else than before\. For cus-2001, 2 went to other places since .+, the last one on .+\. This one goes to: /)
  expect(notes).toContain('Before you say yes, ask them in a way that you knew before')
  // a card leaves this program, so it has neither account
  for (const iban of [OLD, NEW]) for (const one of [iban, iban.replaceAll(' ', ''), iban.replaceAll(' ', '').toLowerCase()]) expect(notes).not.toContain(one)
  expect((await notesOf(lena, other.id, 'de')).join('\n')).toContain('Geht woandershin als bisher. Für cus-2001 ging seit dem ')

  // whoever only looks on reads that it is another one, and neither of the two
  const seen = (await call(program, otto, 'GET', approval(other.id))).body
  expect(seen.elsewhere).toMatchObject({ kind: 'another', for: ['cus-2001'], count: 2, was: null, isHidden: true })
  expect(JSON.stringify(seen)).not.toContain('NWBK')

  await yes(lena, other.id)
  expect([await other.again(), other.booked()]).toEqual(['done', 1])
  // what she has seen is kept with her yes
  const [{ saw }] = (await call(program, lena, 'GET', approval(other.id))).body.decisions
  expect(saw).toMatch(/^Goes somewhere else than before for cus-2001: .+\. 2 went to another place since 20\S+Z, the last one at 20\S+Z\. Before a yes, ask them in a way that was known before/m)
  expect((await pay('cus-2001', NEW)).kind).toBe('done')
})

test('the account of one customer is a new one for another customer', async () => {
  const first = await pay('cus-2002', OLD)
  expect(first.kind).toBe('waiting')
  expect((await call(program, lena, 'GET', approval(first.id))).body.elsewhere).toMatchObject({ kind: 'first', for: ['cus-2002'] })
})

test('where the area hides bank accounts from everybody, whoever decides reads that it is another one, and that they cannot compare the two', async () => {
  const first = await pay('cus-2003', OLD)
  await yes(lena, first.id)
  expect(await first.again()).toBe('done')
  const other = await pay('cus-2003', NEW)
  await program.stop()
  program = await startWith([])
  const { body } = await call(program, lena, 'GET', approval(other.id))
  expect(body.elsewhere).toMatchObject({ kind: 'another', count: 1, for: ['cus-2003'], to: [expect.stringMatching(/^\[iban 1 \w+\]$/)], was: null, isHidden: true })
  expect((await notesOf(lena, other.id)).join('\n')).toMatch(/For cus-2003, one went to another place on .+\. This one goes to: \[iban 1 /)
  await yes(lena, other.id)
})
