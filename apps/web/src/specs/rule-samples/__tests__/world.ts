/** OLD-5: a sample and its rules for the tests of the screens. */
import type { OldSpecsOfRule, RuleGraded, RuleSample, RuleToGrade } from '@nexgile/platform-client'

export const uid = (n: number) => `0198f1b0-0000-7000-8000-${String(n).padStart(12, '0')}`
export const AT = '2026-12-28T09:00:00.000Z'
export const ANNA = { id: uid(1), name: 'Anna Actuary' }
export const BEN = { id: uid(2), name: 'Ben Broker' }
export const SAMPLE = uid(100)

export const sample = (over: Partial<RuleSample> = {}): RuleSample => ({
  id: SAMPLE,
  number: 2,
  createdAt: AT,
  state: 'open',
  goal: { share: 0.97, within: 0.03 },
  size: 208,
  graded: 148,
  figure: { share: 0.9401, from: 0.8903, to: 0.9681 },
  createdBy: ANNA,
  endedAt: null,
  endedBy: null,
  seed: '0123456789abcdef0123456789abcdef',
  population: 8_420,
  firstSize: 140,
  more: 60,
  moreOfMoney: true,
  unknown: 0,
  reworded: 0,
  stand: null,
  answers: { right: 139, nearly: 4, wrong: 3, handbook: 2 },
  layers: [
    { title: 'Premiums', money: true, rules: 2_100, size: 104, graded: 74, figure: { share: 0.95, from: 0.87, to: 0.98 } },
    { title: 'Claims', money: false, rules: 6_300, size: 100, graded: 70, figure: { share: 0.94, from: 0.86, to: 0.975 } },
    { title: null, money: false, rules: 20, size: 4, graded: 4, figure: null },
  ],
  twice: { graded: 15, agree: 14 },
  people: [{ ...ANNA, graded: 100, mayGrade: true }, { ...BEN, graded: 63, mayGrade: false }],
  experts: [],
  mine: { isAsked: true, graded: 100, left: 40 },
  ...over,
})

export const rule = (over: Partial<RuleToGrade> = {}): RuleToGrade => ({
  id: uid(200),
  place: 12,
  text: 'A policy that was unpaid for 61 days ends.',
  ref: 'REQ-POL-117',
  heading: 'Reminders',
  title: 'Premiums',
  money: true,
  ruleId: uid(300),
  feature: { id: uid(400), name: 'premiums', title: 'Premiums' },
  now: 'same',
  nowText: null,
  newWords: null,
  answers: [],
  ...over,
})

export const graded = (over: Partial<RuleGraded> = {}): RuleGraded => ({ by: ANNA, expert: null, sure: null, remark: null, answer: 'right', right: null, at: AT, counts: true, replacedAt: null, ...over })

export const said = (quote: string | null, over: { hidden?: boolean } = {}): OldSpecsOfRule =>
  ({
    looked: true,
    differences: [{ planId: uid(500), difference: { id: 'x', kind: 'value', state: 'open', handbook: { hidden: over.hidden ?? false, quote, silent: 'age', files: [] } } }],
    same: [],
  }) as unknown as OldSpecsOfRule
