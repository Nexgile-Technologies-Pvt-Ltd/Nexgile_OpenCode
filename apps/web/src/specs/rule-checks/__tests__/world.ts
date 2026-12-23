/** Made-up checks, people and features of the tests of RUL-3.2. */
import { MyRuleChecks, RuleCheck, RuleCheckAreas, type AnsweredRuleCheck, type RuleCheckArea } from '@nexgile/platform-client'

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const T0 = '2026-12-20T10:00:00.000Z'
export const BILLING = { id: id(100), name: 'billing', title: 'Billing' }

export const check = (n: number, over: Partial<RuleCheck> = {}): RuleCheck =>
  RuleCheck.parse({
    id: id(n),
    rule: { id: id(1_000 + n), ref: `REQ-BIL-${String(n).padStart(3, '0')}`, text: `Rule number ${n} holds.`, section: 'requirements', heading: null },
    feature: BILLING,
    before: null,
    after: null,
    concluded: null,
    observed: null,
    code: 0,
    changed: null,
    sentBy: { id: id(2), name: 'Eddie Editor' },
    sentAt: T0,
    passedBy: null,
    proposal: null,
    answer: null,
    suggestion: null,
    openPoint: null,
    ...over,
  })

type Answer = NonNullable<RuleCheck['answer']>
export const answer = (state: Answer['state'], over: Partial<Answer> = {}): Answer => ({ state, at: T0, wording: 'Rule number 1 holds.', right: null, codeWrong: null, ...over })

export const page = (items: RuleCheck[], waiting = items.length, answered = 0) => MyRuleChecks.parse({ items, nextCursor: null, counts: { waiting, answered } })

export const done = (before: RuleCheck, over: Partial<AnsweredRuleCheck> = {}): AnsweredRuleCheck => ({ check: { ...before, answer: answer('confirmed', { wording: before.rule.text }) }, counts: { waiting: 0, answered: 1 }, confirmed: true, passedTo: null, notSuggested: null, ...over })

export const area = (n: number, title: string, over: Partial<RuleCheckArea> & { rules?: [concluded: number, without: number, read: number, observed?: number] } = {}): RuleCheckArea => {
  const { rules = [3, 2, 4], ...rest } = over
  const [concluded, withoutEvidence, read, observed = 0] = rules
  return { feature: { id: id(n), name: title.toLowerCase(), title }, parentId: null, level: 1, counts: { read, concluded, observed, confirmed: 1, withoutEvidence }, waiting: 0, proposed: [], ...rest }
}
export const person = (n: number, name: string, waiting = 0) => ({ id: id(n), name, role: 'commenter' as const, waiting })
export const areasOf = (areas: RuleCheckArea[], people: ReturnType<typeof person>[]) => RuleCheckAreas.parse({ areas, people })
