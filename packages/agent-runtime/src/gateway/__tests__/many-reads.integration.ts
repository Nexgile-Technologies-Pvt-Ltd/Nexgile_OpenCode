/** An action that rests on very many reads, such as the sum after an `each` over 20,000 invoices (#1722): each of them counts, or nothing is done. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MOST_OBSERVATIONS, type RunScope } from '../../contracts/index.ts'
import { book, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())

/** So many reads of the run that say nothing about an invoice. */
async function others(scope: RunScope, count: number): Promise<string[]> {
  const at = w.people.clock.now()
  await w.people.sql`
    insert into observations (area_id, id, run_id, tool_kind, tool, input, at, digest, kept_digest, kept_size, keep_until)
    select 'finance', ${scope.runId} || '-' || n, ${scope.runId}, 'read', 'get-weather', '{}', ${at}, 'd', 'k', 1, ${at} from generate_series(1, ${count}) n`
  return Array.from({ length: count }, (_, at) => `${scope.runId}-${at + 1}`)
}

test('the last of 20,001 reads has changed: the action is not done, and with the same data it is', async () => {
  const scope = await w.newRun()
  const invoice = { invoiceId: 'inv-last', amount: '900.00' }
  w.finance.invoices.set('inv-last', invoice)
  const read = await w.gateway.act({ scope, requestKey: 'look', tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-last' }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
  if (read.kind !== 'done') throw new Error(JSON.stringify(read))
  const request = { ...book(scope, { invoiceId: 'inv-last', amount: '10.00' }), observationIds: [...(await others(scope, 20_000)), read.receipt] }
  invoice.amount = '0.00'
  expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'data_changed', changed: [read.receipt] })
  expect(w.finance.writes).toEqual([])
  invoice.amount = '900.00'
  expect(await w.gateway.act({ ...request, requestKey: 'again' })).toMatchObject({ kind: 'done' })
})

test('a list of the full length may have been longer: nothing is done, and nobody is asked for an approval', async () => {
  const scope = await w.newRun()
  const observationIds = Array.from({ length: MOST_OBSERVATIONS }, (_, at) => `seen-${at}`)
  const before = w.finance.writes.length
  // 600 euros need a person
  for (const amount of ['10.00', '600.00']) {
    expect(await w.gateway.act({ ...book(scope, { invoiceId: 'inv-full', amount }), requestKey: `book/${amount}`, observationIds })).toEqual({
      kind: 'refused', code: 'unavailable',
      message: 'This rests on 100,000 answers of business systems or more, and nobody can look again at so many before something is changed. Do it for a part of the list at a time.',
    })
  }
  expect(w.finance.writes).toHaveLength(before)
  expect((await w.events(scope.runId)).filter(({ type }) => type.startsWith('approval.'))).toEqual([])
})
