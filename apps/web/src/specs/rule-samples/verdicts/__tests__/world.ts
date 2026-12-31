/** Made-up tables of verdicts for the tests of the page. */
import type { VerdictFile, VerdictFileRow } from '@nexgile/platform-client'
import { ANNA, AT, SAMPLE, uid } from '../../__tests__/world'

export const FILE = uid(700)
export const counts = (over: Partial<VerdictFile['counts']> = {}): VerdictFile['counts'] => ({ all: 60, take: 54, differ: 0, changed: 0, problem: 0, changes: 0, empty: 6, same: 0, left_out: 0, ...over })

export const file = (over: Partial<VerdictFile> = {}): VerdictFile => ({
  id: FILE,
  number: 1,
  name: 'verdicts.xlsx',
  state: 'read',
  experts: ['Kim'],
  broughtBy: ANNA,
  broughtAt: AT,
  takenBy: null,
  takenAt: null,
  takenBackBy: null,
  takenBackAt: null,
  verdicts: 0,
  sampleId: SAMPLE,
  sampleNumber: 2,
  system: { id: uid(800), name: 'Policies' },
  sampleState: 'open',
  expert: 'Kim',
  needsExpert: false,
  counts: counts(),
  doubled: 0,
  waiting: 0,
  kept: 0,
  isBusy: false,
  isLate: false,
  seen: 'seen',
  ...over,
})

export const row = (over: Partial<VerdictFileRow> = {}): VerdictFileRow => ({
  id: uid(900),
  sheet: 'Rules',
  row: 14,
  rule: { id: uid(200), place: 12, ref: 'POL-117', text: 'A policy that was unpaid for 61 days ends.', title: 'Premiums', feature: 'premiums' },
  words: null,
  expert: 'Kim',
  said: 'Right',
  answer: 'right',
  right: null,
  sure: null,
  remark: null,
  state: 'new',
  problem: null,
  decided: false,
  before: null,
  others: [],
  now: 'same',
  nowText: null,
  does: 'confirm',
  effect: null,
  point: null,
  ...over,
})
