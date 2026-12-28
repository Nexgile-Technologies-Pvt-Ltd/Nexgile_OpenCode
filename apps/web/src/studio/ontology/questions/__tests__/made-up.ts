/** The tables and numbers of the example `sales` as the service sends them, for the tests of this folder (DAT-4). */
import type { StudioAsked, StudioAskedTable, StudioMapEntry, StudioMapKind, StudioTablesWork } from '@nexgile/platform-client'
import { IDS } from '../../../../shell/__tests__/fake-fetch'
import { EXAMPLES, entry } from '../../__tests__/made-up'

export const WORK_ID = '0190c6e2-7f1e-7abc-8def-0123456789ab'
type Fields = Record<string, { title?: string; column?: string }>

/** An entry of the example, as it is when it is open. */
export function shown(kind: StudioMapKind, id: string, over: Partial<StudioMapEntry> = {}, content: Record<string, unknown> = {}): StudioMapEntry {
  const from = EXAMPLES.find((one) => one.from.startsWith('sales/') && one.kind === kind && one.content.id === id)!
  return { ...entry(), kind, id, title: String(from.content.title), content: { ...from.content, ...content }, owner: String(from.content.owner), ...over }
}

const ofSales = (kind: StudioMapKind) => EXAMPLES.filter((one) => one.from.startsWith('sales/') && one.kind === kind).map(({ content }) => content)
const tableOf = (content: Record<string, unknown>): StudioAskedTable => ({
  id: String(content.id), title: String(content.title), state: 'draft', checks: null, table: String(content.table), connection: (content.questions as { connection: string }).connection, also: (content.questions as { also?: string[] }).also ?? [],
  columns: Object.entries(content.fields as Fields).map(([name, { title, column }]) => ({ name, title: title ?? null, column: column ?? null })),
})

export const SALES: StudioAsked = {
  tables: ofSales('object').filter((one) => one.questions !== undefined).map(tableOf),
  numbers: ofSales('number').map((content) => ({ id: String(content.id), title: String(content.title), state: 'approved', checks: 'passed', owner: String(content.owner), object: String(content.object), also: (content.also ?? []) as string[], says: content })),
  links: ofSales('link').map((content) => ({ id: String(content.id), title: String(content.title), state: 'approved', from: content.from as { object: string; fields: string[] }, to: content.to as { object: string; fields: string[] } })),
  others: 0, more: false,
}

export const work = (over: Partial<StudioTablesWork> = {}): StudioTablesWork => ({
  id: WORK_ID, do: 'draft', state: 'running', runtimeId: IDS.beta, runtime: 'plant-berlin', area: 'sales-test', connection: 'warehouse', startedAt: '2026-12-28T07:00:00.000Z', endedAt: null, startedBy: null, message: null, result: null, checked: null, ...over,
} as StudioTablesWork)
