/** The example "turnover" (TLK-1): its agent puts charts, tables, documents and pages beside a conversation. Its model and its finance system are those of `helpdesk.ts`. */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { type HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'

export const TURNOVER = { package: 'turnover', agent: 'turnover' }

const PRODUCTS = ['Lamps', 'Bulbs'] as const
/** Two products in the months of 2026: whole numbers, cents, and one that is below zero. */
export const soldIn2026 = (): HelpdeskWorld['turnover'] =>
  ['42100.00', '31050.00', '48300.50', '33200.00', '45000.00', '38400.00', '19200.00', '16000.00', '-310.25', '18000.10', '21000.00', '0.00'].map((amount, at) => ({ month: `2026-0${Math.floor(at / 2) + 1}`, product: PRODUCTS[at % 2]!, amount }))

export async function turnoverIn(program: Program, areaId = 'finance', change: NonNullable<Parameters<typeof installedRelease>[1]> = {}): Promise<string> {
  const { releases, identities, clock } = program.runtime
  const releaseId = await installedRelease(program, { files: exampleFiles('turnover'), models: { main: 'made-up' }, ...change }, areaId)
  const result = await releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  const sponsor = await addPerson(program, `Sponsor of ${areaId}`, { [areaId]: ['builder'] })
  const until = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await identities.put(areaId, { kind: 'agent', package: TURNOVER.package, id: TURNOVER.agent, sponsor: sponsor.id, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  return releaseId
}

export const turnoverTalker = async (program: () => Program, name: string, roles: string[], area = 'finance'): Promise<Talker> => new Talker(program, await addPerson(program(), name, { [area]: roles }), area, TURNOVER)

export const reads = (first: string, last: string): Says => ({ tool: 'list-turnover', input: { first, last } })
export const shows = (input: JsonObject): Says => ({ tool: 'show-sheet', input })
export const BY_MONTH: JsonObject = { columns: [{ title: 'Month', field: 'month' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }], split: 'product' }
/** What the model says, one after the other, to each message. */
export const inTurn = (...says: Says[]) => ({ turns }: { turns: number }): Says => says[turns] ?? { status: 500 }
/** A chart of the first three months. */
export const CHART = [reads('2026-01', '2026-03'), shows({ kind: 'chart', title: 'Turnover by month', data: [{ source: 1, ...BY_MONTH }], chart: { form: 'columns' } }), 'Both grew [source 1].']
