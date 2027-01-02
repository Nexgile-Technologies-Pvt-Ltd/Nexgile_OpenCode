/**
 * The same invoice comes twice, once by email and once on paper, in the whole program (END-5): whoever is asked about the second one reads what was done before, when
 * and how much, and gets to that run when they may see it.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskIn, HelpdeskWorld, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
let ben: Talker
let number = 'INV-2027-0815'

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program)
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, ben] = await Promise.all([talker('Emma', 'employee'), talker('Ben', 'employee', 'finance-lead')])
  world.script = ({ answers }) => (answers.length === 0 ? { tool: 'book-refund', input: { invoiceId: number, amount: '5.00' } } : 'It is on its way.')
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.refunds.length = 0
})
const see = async (who: Talker, id: string) => (await who.ask('GET', `/approvals/${id}`)).body

test('whoever asks with the number of the paper reads what was paid for the one of the email, and after a no it is paid once', async () => {
  const first = await asksFor(emma, await emma.begin(`Please pay 5.00 back for ${number}.`))
  expect(await see(emma, first)).toMatchObject({ readsAlike: null })
  expect((await decide(emma, first, { answer: 'yes' })).status).toBe(200)
  while (world.refunds.length === 0) await Bun.sleep(50)

  number = 'INV 2O27 08I5'
  const second = await asksFor(emma, await emma.begin(`Please pay 5.00 back for ${number}.`))
  const { readsAlike, run } = await see(emma, second)
  expect(readsAlike).toEqual({ at: expect.any(String), key: 'INV-2027-0815', amount: { value: '5.00', currency: 'EUR' }, isDone: true, runId: expect.any(String) })
  expect(readsAlike.runId).not.toBe(run.id)
  // whoever decides for others reads the same, and no way to a conversation that is not theirs
  expect((await see(ben, second)).readsAlike).toEqual({ ...readsAlike, runId: null })
  expect((await decide(emma, second, { answer: 'no', reason: 'This is the paper of the same invoice.' })).status).toBe(200)
  const [{ saw }] = (await see(emma, second)).decisions
  expect(saw).toContain('The same was done for a number that reads like this one: INV-2027-0815, 5.00 EUR, at ')
  expect(world.refunds).toHaveLength(1)
})
