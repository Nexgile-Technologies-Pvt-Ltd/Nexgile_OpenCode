/** Three open cases of the area `sales`: one waits for a person's yes, one for a system that is away, one for a model that is away. */
import { expect } from 'bun:test'
import type { Program } from '../program.ts'
import { activeBookings, forBookings, type OutsideOfBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const DAY = 24 * 3_600_000
type Which = 'person' | 'system' | 'model'

export interface OpenCases {
  t: TestInstallation
  /** The program that began them. */
  program: Program
  otto: TestCaller
  runs: Record<Which, string>
  start(change?: (text: string) => string): Promise<Program>
  state(which: Which): Promise<string>
  states(): Promise<Record<Which, string>>
  /** The system and the model are back. The two that waited for them come to their end, and the third one goes on to wait for its person. */
  goOn(): Promise<void>
  /** What a start brings to what the settings say. */
  rows(): Promise<unknown>
  drop(): Promise<void>
}

export async function openCases(outside: OutsideOfBookings): Promise<OpenCases> {
  const t = await createInstallation(forBookings(outside.origin))
  const start: OpenCases['start'] = (change = (text) => text) => t.start({ env: t.env, fetch: (url, init) => fetch(url, init) }, t.settings(change))
  const program = await start()
  const otto = await addPerson(program, 'Otto', { sales: ['operator', 'administrator'] })
  await activeBookings(program, { area: 'sales', pays: true, looks: true })
  const lastDay = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10)
  for (const [kind, id] of [['agent', 'refund-booker'], ['workflow', 'pay'], ['workflow', 'look']] as const)
    await program.runtime.identities.put('sales', { kind, package: 'bookings', id, sponsor: otto.id, until: lastDay, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
  outside.refuses.set('INV-away', 503)
  outside.modelRefuses.set('INV-asks', 503)
  const begin = async (workflow: string, input: object): Promise<string> => (await call(program, otto, 'POST', `/api/v1/areas/sales/workflows/${workflow}/runs`, { input })).body.runId
  const runs = { person: await begin('pay', { invoiceId: 'INV-large', amount: '900.00' }), system: await begin('look', { invoiceId: 'INV-away' }), model: await begin('mail', { invoiceId: 'INV-asks', amount: '10.00' }) }
  const state = async (which: Which): Promise<string> => (await t.owner`select state from runs where id = ${runs[which]}`)[0].state
  const states = async () => ({ person: await state('person'), system: await state('system'), model: await state('model') })
  await until('one of them waits for a person', async () => (await state('person')) === 'waiting')
  return {
    t, program, otto, runs, start, state, states,
    async goOn() {
      outside.refuses.clear()
      outside.modelRefuses.clear()
      await until('two of them are done', async () => (await state('system')) === 'done' && (await state('model')) === 'done')
      expect(await states()).toEqual({ person: 'waiting', system: 'done', model: 'done' })
    },
    rows: async () => (await t.owner`select (select jsonb_agg(to_jsonb(a) order by id)::text from areas a) as areas, (select jsonb_agg(to_jsonb(c) order by area_id, name)::text from connections c) as connections, (select count(*)::int from recoveries) as recoveries, (select count(*)::int from runs where ended_at is not null) as ended`)[0],
    async drop() {
      await t.drop()
      outside.refuses.clear()
      outside.modelRefuses.clear()
      outside.booked.clear()
      outside.arrived = 0
    },
  }
}
