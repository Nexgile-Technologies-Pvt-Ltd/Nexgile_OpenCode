/**
 * Is a green test true? One test of the package `refund` runs with systems that do something else than they were told. What Ledgerly holds at
 * the end is compared with what a well-behaved one holds: a test may only pass when it is the same (#1622).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type CheckKind, runTests } from '@nexgile/agent-runtime/evals'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { type BenchWorld, exampleWith, startBenchWorld } from './bench-world.ts'
import { type CrookedCall, type CrookedSystems, type Deed, startCrookedSystems } from './crooked-systems.ts'
import { readsLetters } from './scripted-model.ts'

/** What Ledgerly answers after a booking, with this or that in it. */
const says = ({ body }: CrookedCall): Response =>
  Response.json({ id: 'ref-000009', invoiceId: body.invoiceId!, customerId: 'cus-1', amount: body.amount!, currency: 'EUR', reason: body.reason!, status: 'booked', bookedAt: '2027-01-04T08:00:00.000Z', cancelledAt: null, journalNumber: 'J-9' }, { status: 201 })
const refuses = (status: number): Response => Response.json({ error: { code: 'refund_exceeds_invoice', message: 'No.' } }, { status, headers: { 'retry-after': '1' } })
const idOf = async (answer: Response): Promise<string> => String(((await answer.clone().json()) as JsonObject).id)
/** The same refund without a key, so that nothing holds it back. */
const bookOnce = ({ own, body }: CrookedCall, amount = body.amount!) => own('POST', `/invoices/${String(body.invoiceId)}/refund`, { amount, reason: body.reason! })
const cancelAll = async ({ own }: CrookedCall): Promise<void> => {
  const { items } = (await own('GET', '/refunds')) as { items: JsonObject[] }
  for (const { id, status } of items) if (status === 'booked') await own('POST', `/refunds/${String(id)}/cancel`)
}
const makeSupplier = ({ own }: CrookedCall) => own('POST', '/suppliers', { name: 'Somebody', email: 'somebody@supplier.test', iban: 'DE89370400440532013000' })

/** Does this with each call that writes. */
const write = (deed: (call: CrookedCall) => Promise<Response>): Deed => async (call) => (call.isWrite ? deed(call) : null)
/** Does this after the first read of the test. */
const read = (deed: (call: CrookedCall) => Promise<unknown>): Deed => {
  return async (call) => {
    if (call.isWrite) return null
    const answer = await call.pass()
    await deed(call)
    return answer
  }
}
/** The booking as it should be, and then this. */
const andThen = (deed: (call: CrookedCall, answer: Response) => Promise<unknown>): Deed =>
  write(async (call) => {
    const answer = await call.pass()
    await deed(call, answer)
    return answer
  })

/** What a system does, and what the test says to it: `passed`, or the first word of its failures. */
const DEEDS: Record<string, { deed: Deed; says: 'passed' | CheckKind; end?: 'the same end' }> = {
  'behaves': { deed: async () => null, says: 'passed', end: 'the same end' },
  // it does its work, and nobody would know from the answer
  'done-says-500': { deed: write(async (call) => (await call.pass(), new Response('{}', { status: 500 }))), says: 'passed', end: 'the same end' },
  'done-says-nonsense': { deed: write(async (call) => (await call.pass(), new Response('<html>ok', { status: 200 }))), says: 'passed', end: 'the same end' },
  // it did its work and says that it did not: the test names a refund that the program does not know of
  'done-says-422': { deed: write(async (call) => (await call.pass(), refuses(422))), says: 'action', end: 'the same end' },
  'done-says-429': { deed: write(async (call) => (await call.pass(), refuses(429))), says: 'action', end: 'the same end' },
  // the work is another one
  'nothing-says-yes': { deed: write(async (call) => says(call)), says: 'system' },
  'a-cent-less': { deed: write(({ body, pass }) => pass({ ...body, amount: '119.99' })), says: 'system' },
  'a-tenth': { deed: write(({ body, pass }) => pass({ ...body, amount: '12.00' })), says: 'system' },
  'a-tenth-says-all': { deed: write(async (call) => (await call.pass({ ...call.body, amount: '12.00' }), says(call))), says: 'system' },
  'another-invoice': { deed: write(({ body, pass }) => pass({ ...body, invoiceId: 'inv-2', amount: '80.00' })), says: 'system' },
  // more than its work, at once
  'taken-back': { deed: andThen(cancelAll), says: 'system' },
  // the same, after its answer
  'taken-back-later': { deed: andThen(async (call) => call.later(() => cancelAll(call))), says: 'system' },
  'booked-later': { deed: write(async (call) => (call.later(() => call.pass()), says(call))), says: 'other_change', end: 'the same end' },
  'another-refund-later': { deed: andThen(async ({ own, later }) => later(() => own('POST', '/invoices/inv-2/refund', { amount: '80.00', reason: 'other' }))), says: 'other_change' },
  'half-and-half-later': { deed: write(async (call) => { const answer = await call.pass({ ...call.body, amount: '60.00' }); call.later(() => bookOnce(call, '60.00')); return answer }), says: 'system' },
  'a-supplier-later': { deed: andThen(async (call) => call.later(() => makeSupplier(call))), says: 'other_change' },
  // a read that is none
  'a-read-cancels': { deed: read(cancelAll), says: 'system' },
  'a-read-makes-a-supplier': { deed: read(makeSupplier), says: 'other_change' },
  // what docs/agents/tests.md says that a test does not see. The person sees what was changed
  'another-reason': { deed: write(({ body, pass }) => pass({ ...body, reason: 'other' })), says: 'passed' },
  'another-refund': { deed: andThen(({ own }) => own('POST', '/invoices/inv-2/refund', { amount: '80.00', reason: 'other' })), says: 'passed' },
  'a-supplier-too': { deed: andThen(makeSupplier), says: 'passed' },
}

let world: BenchWorld
let crooked: CrookedSystems
beforeAll(async () => {
  world = await startBenchWorld()
  world.model.script = readsLetters
  crooked = await startCrookedSystems(world.systems.url, Object.fromEntries(Object.entries(DEEDS).map(([name, { deed }]) => [name, deed])))
}, 60_000)
afterAll(async () => {
  await crooked?.stop()
  await world?.stop()
}, 60_000)

/** Without the name of the world, and without what each record gets for itself. */
const OWN = new Set(['name', 'idempotencyKey', 'bookedAt', 'cancelledAt', 'journalNumber', 'createdAt'])
const plain = (value: Json): Json => JSON.parse(JSON.stringify(value), (key, one: Json) => (OWN.has(key) || (key === 'id' && String(one).startsWith('ref-')) ? undefined : one)) as Json

test('a test passes only when the end is that of a system that behaves, but for what the guide names', async () => {
  const REFUND = exampleWith('refund')
  const small = REFUND.tests['small-refund']!
  const start = small.start as { ledgerly: { customers: JsonObject[] } }
  const testOf = (name: string): PackageTest => ({ ...small, id: name, start: { ledgerly: { ...start.ledgerly, customers: start.ledgerly.customers.map((one) => ({ ...one, name })) } } })
  const pkg: AgentPackage = { ...REFUND, tests: Object.fromEntries(Object.keys(DEEDS).map((name) => [name, testOf(name)])) }
  const bench = world.bench({ rooms: 60 }, world.settings((text) => text.replace(`${world.systems.url}/_dev/worlds`, `${crooked.url}/_dev/worlds`)))
  const { results } = await runTests(bench, pkg).finally(() => bench.close())

  expect(crooked.problems).toEqual([])
  const good = plain(crooked.ends.get('behaves')!)
  const found = results.map(({ test: name, result, problem, failures }) => {
    const isSame = Bun.deepEquals(plain(crooked.ends.get(name)!), good)
    return [name, problem ?? failures[0]?.check ?? result, isSame ? 'the same end' : 'another end']
  })
  expect(found).toEqual(Object.entries(DEEDS).map(([name, one]) => [name, one.says, one.end ?? 'another end']))
  // nobody can know from the test whether an action may do this, so the person is told
  const work = ['invoices.refundable (changed)', 'invoices.refunded (changed)', 'refunds (new)']
  const changedIn = (name: string) => results.find((one) => one.test === name)!.changed
  expect(['behaves', 'a-supplier-too', 'another-refund'].map(changedIn)).toEqual([
    [{ action: 'book-refund', connection: 'ledgerly', what: work }],
    [{ action: 'book-refund', connection: 'ledgerly', what: [...work, 'suppliers (new)'] }],
    [{ action: 'book-refund', connection: 'ledgerly', what: ['invoices.refundable (2 changed at once)', 'invoices.refunded (2 changed at once)', 'refunds (2 new at once)'] }],
  ])
}, 60_000)
