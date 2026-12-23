/** RPL-6: the compared runs of a made-up shop, for the page's tests. */
import type { ParityRun, ParityRuns, RunGroup, RunRule } from '@nexgile/platform-client'
import { uid } from '../../__tests__/fixtures'

const EDDIE = { id: uid(7), name: 'Eddie Editor' }
export const G = { shipping: uid(61), tax: uid(62), note: uid(63) } as const
export const R = { rounded: uid(71), over: uid(72) } as const

export const group = (over: Partial<RunGroup> = {}): RunGroup => ({
  id: G.shipping,
  version: 1,
  field: 'Shipping cost',
  pattern: { kind: 'pair', old: '4.90', new: '0.00' },
  state: 'open',
  again: null,
  note: null,
  bug: null,
  point: null,
  by: null,
  at: null,
  firstDay: '2026-12-19',
  lastDay: '2026-12-20',
  runId: uid(81),
  rows: 48,
  cases: 48,
  facts: { groups: [{ name: 'AT', rows: 48 }], groupsInAll: 1, fits: { when: { kind: 'values', old: ['4.90'], new: ['0.00'] }, groups: ['AT'] } },
  suggestion: null,
  ...over,
})
export const rule = (over: Partial<RunRule> = {}): RunRule => ({
  id: R.rounded,
  version: 1,
  field: 'Total',
  when: { kind: 'rounded', places: 1 },
  groups: null,
  reason: 'Rounded per line now.',
  item: { id: uid(91), name: 'Invoices' },
  until: null,
  by: EDDIE,
  at: '2026-12-10T08:00:00.000Z',
  rows: 2_950,
  ...over,
})
export const run = (over: Partial<ParityRun> = {}): ParityRun => ({
  id: uid(81),
  day: '2026-12-20',
  cases: 10_000,
  equal: 7_010,
  rows: 3_000,
  expected: 2_950,
  known: 1,
  fresh: 49,
  open: 2,
  by: EDDIE,
  at: '2026-12-21T04:00:00.000Z',
  replaced: 0,
  kept: true,
  ...over,
})
export const runs = (over: Partial<ParityRuns> = {}): ParityRuns => ({
  planId: uid(1),
  enabled: true,
  mayEdit: true,
  mayFile: true,
  goal: 10,
  quiet: { count: 7, since: '2026-12-14' },
  runs: [run()],
  runsInAll: 1,
  open: [group()],
  openInAll: 1,
  decided: [],
  decidedInAll: 0,
  rules: [rule()],
  ...over,
})
