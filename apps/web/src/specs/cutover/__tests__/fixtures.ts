/** RPL-5: a made-up night in five steps and a run of it, for the page's tests. */
import type { CutoverEntry, CutoverPlan, CutoverRun, CutoverStep } from '@nexgile/platform-client'
import { uid } from '../../parity/__tests__/fixtures'

export const S = { close: uid(1), copy: uid(2), tell: uid(3), decide: uid(4), open: uid(5) } as const
export const OLIVIA = { userId: uid(91), name: 'Olivia Owner' }
export const EDDIE = { userId: uid(92), name: 'Eddie Editor' }
export const LEA = { userId: null, name: 'Lea Typed' }

const step = (id: string, over: Partial<CutoverStep>): CutoverStep => ({ id, version: 1, kind: 'work', name: 'A step', owner: EDDIE, deputy: null, startsAt: null, minutes: 10, waitsFor: [], check: null, undo: 'Undo it.', conditions: [], ...over })
/** Close, then copy and tell beside each other, then the decision, then the point of no return. */
export const STEPS: CutoverStep[] = [
  step(S.close, { name: 'Close the old shop', minutes: 15, deputy: LEA, check: 'It shows the notice.', undo: 'Open it again.' }),
  step(S.copy, { name: 'Copy the orders', minutes: 90, owner: LEA, waitsFor: [S.close] }),
  step(S.tell, { name: 'Tell the call centre', kind: 'check', undo: null, waitsFor: [S.close] }),
  step(S.decide, { name: 'Go or no go', kind: 'decision', owner: OLIVIA, undo: null, waitsFor: [S.copy, S.tell], conditions: ['All orders are there', 'The totals are equal'] }),
  step(S.open, { name: 'Open the new shop', kind: 'no_return', minutes: 5, undo: null, waitsFor: [S.decide] }),
]
const WINDOW = { name: 'The night', timeZone: 'Europe/Berlin', startsAt: '2027-05-01T22:00', endsAt: '2027-05-02T02:00' }
/** 22:00 in Berlin. */
export const T0 = Date.parse('2027-05-01T20:00:00Z')
export const at = (minute: number) => new Date(T0 + minute * 60_000).toISOString()

export const plan = (over: Partial<CutoverPlan> = {}): CutoverPlan => ({ id: uid(10), version: 1, ...WINDOW, contacts: 'The call stays open.', parityPlan: null, enabled: true, mayEdit: true, steps: STEPS, proposal: null, runs: [], ...over })

type Said = [kind: CutoverEntry['kind'], minute: number, stepId?: string | null, over?: Partial<CutoverEntry>]
export const entries = (...said: Said[]): CutoverEntry[] => said.map(([kind, minute, stepId = null, over], n) => ({ n: n + 1, at: at(minute), by: EDDIE, kind, stepId, condition: null, text: null, open: [], ...over }))
export const run = (said: Said[] = [], over: Partial<CutoverRun> = {}): CutoverRun => ({
  id: uid(20),
  planId: uid(10),
  kind: 'real',
  plan: { ...WINDOW, contacts: 'The call stays open.', steps: STEPS },
  startedAt: at(0),
  startedBy: EDDIE,
  endedAt: null,
  outcome: null,
  entries: entries(...said),
  now: at(60),
  enabled: true,
  mayRun: true,
  mine: [],
  document: null,
  ...over,
})
/** Everything up to the decision. */
export const BEFORE: Said[] = [['started', 0, S.close], ['done', 12, S.close], ['started', 12, S.copy], ['started', 12, S.tell], ['done', 20, S.tell], ['done', 100, S.copy]]
