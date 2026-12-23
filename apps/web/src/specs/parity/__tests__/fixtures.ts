/** RPL-1.2: a parity plan of a made-up shop for the page's tests. */
import type { ParityCompared, ParityCounts, ParityDecided, ParityEntity, ParityItem, ParityItemDetail, ParityPlan, ParityProposal } from '@nexgile/platform-client'

export const uid = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
export const AT = '2026-12-22T09:00:00.000Z'
export const OLIVIA = { id: uid(901), name: 'Olivia Owner' }
export const EDDIE = { id: uid(902), name: 'Eddie Editor' }

export const counts = (over: Partial<ParityCounts> = {}): ParityCounts => ({ total: 0, kept: 0, changed: 0, dropped: 0, open: 0, proved: 0, lookAgain: 0, waiting: 0, late: 0, gone: 0, added: 0, ...over })

export const plan = (over: Partial<ParityPlan> = {}): ParityPlan => ({
  id: uid(1),
  name: 'Old shop to new shop',
  old: { project: { id: uid(2), key: 'OLD' }, projectName: 'Old shop', folder: null, state: 'live', mayRead: true },
  new: { project: { id: uid(3), key: 'NEW' }, projectName: 'New shop', folder: { id: uid(4), title: 'Shop' }, state: 'live', mayRead: true },
  features: counts({ total: 60, kept: 41, changed: 9, dropped: 4, open: 6, proved: 33 }),
  rules: counts({ total: 1, kept: 1 }),
  agent: { looked: 20, left: 40, proposed: 18, noPartner: 2, next: { id: uid(5), title: 'Checkout' } },
  full: false,
  mayDecide: true,
  mayAgree: false,
  mayDelete: false,
  version: 1,
  createdBy: OLIVIA,
  createdAt: AT,
  ...over,
})

export const entity = (over: Partial<ParityEntity> = {}): ParityEntity => ({ featureId: uid(10), ruleId: null, name: 'Vouchers', ref: null, text: null, gone: null, ...over })
export const ruleOf = (n: number, text: string | null, ref: string | null = null, over: Partial<ParityEntity> = {}) => entity({ ruleId: uid(n), text, ref, ...over })

export const proposal = (over: Partial<ParityProposal> = {}): ParityProposal => ({
  state: 'waiting',
  with: [entity({ featureId: uid(20), name: 'Gift codes' })],
  note: 'Both take an amount off with a code.',
  rules: { same: 3, different: 1, onlyOld: 1, onlyNew: 2 },
  outOfDate: false,
  by: EDDIE,
  at: AT,
  ...over,
})
export const compared = (over: Partial<ParityCompared> = {}): ParityCompared => ({ result: 'different', with: [ruleOf(21, 'At most 7 codes in one order.', 'GIF-002')], note: 'The limit is 7 instead of 5.', outOfDate: false, ...over })
export const decided = (over: Partial<ParityDecided> = {}): ParityDecided => ({ state: 'kept', reason: null, by: OLIVIA, at: AT, second: null, agreedBy: null, agreedAt: null, oldText: null, newTexts: [], ...over })

export const item = (over: Partial<ParityItem> = {}): ParityItem => ({
  id: uid(100),
  level: 'feature',
  parentId: null,
  depth: 1,
  old: entity(),
  new: [],
  state: 'open',
  decision: null,
  lookAgain: null,
  waiting: false,
  withFeature: false,
  proved: false,
  proof: { testCase: null, old: null, new: null },
  since: AT,
  late: false,
  rules: counts({ total: 5, open: 5 }),
  proposal: null,
  compared: null,
  numbers: null,
  mayAgree: false,
  version: 1,
  ...over,
})
export const rule = (over: Partial<ParityItem> = {}): ParityItem => item({ id: uid(200), level: 'rule', parentId: uid(100), old: ruleOf(11, 'At most 5 vouchers in one order.', 'VOU-002'), rules: null, ...over })
export const detail = (over: Partial<ParityItemDetail> = {}): ParityItemDetail => ({ ...item(over), onlyNew: [], history: [], ...over })
