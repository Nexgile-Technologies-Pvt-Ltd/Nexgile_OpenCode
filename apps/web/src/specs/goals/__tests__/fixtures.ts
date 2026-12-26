/** SCP-14's made-up goals and requirements, checked by the wire's own schemas. */
import { DocumentGoals, GoalLink, GoalRequirement, SpecGoal, SpecGoals, type GoalLinkState } from '@nexgile/platform-client'

export const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
export const DAY = '2026-12-23T09:00:00.000Z'
export const DOCUMENT = id(900)
export const AT = { orgSlug: 'acme', projectKey: 'CLIN' }
const NO_COUNTS = { serves: 0, open: 0, change: 0, dropped: 0, proposed: 0 }

export const goal = (number: number, words: string, over: Partial<SpecGoal> = {}): SpecGoal =>
  SpecGoal.parse({ id: id(number), number, words, isGone: false, document: { id: id(800), name: 'problem', title: 'Problem and goals', line: 9 }, isRepeated: false, changes: [], ...over, counts: { ...NO_COUNTS, ...over.counts } })

export const link = (number: number, state: GoalLinkState, over: Partial<GoalLink> = {}): GoalLink =>
  GoalLink.parse({ id: id(1000 + number), goalId: id(number), number, state, isGone: false, reason: '', decided: null, isTextChanged: false, ...over })

export const requirement = (n: number, links: GoalLink[], over: Partial<GoalRequirement> = {}): GoalRequirement =>
  GoalRequirement.parse({
    key: `${DOCUMENT} ${n}`, documentId: DOCUMENT, specId: id(700), specSlug: 'ordering', specTitle: 'Ordering', anchor: String(n), title: `Requirement number ${n}`, importance: null,
    links: links.map((l) => ({ ...l, id: id(n * 10_000 + l.number) })), openItems: 0, items: [], ...over,
  })

export const goals = (list: SpecGoal[], over: Partial<SpecGoals> = {}): SpecGoals =>
  SpecGoals.parse({ enabled: true, goals: list, requirements: 20, withoutGoal: 0, open: 0, proposed: 0, change: 0, dropped: 0, work: 0, ...over })

export const documentGoals = (over: Partial<DocumentGoals> = {}): DocumentGoals =>
  DocumentGoals.parse({ enabled: true, goals: [{ id: id(1), number: 1, words: 'Clinics can order by phone', isGone: false, isHere: false, open: 0 }], items: [], ...over })
