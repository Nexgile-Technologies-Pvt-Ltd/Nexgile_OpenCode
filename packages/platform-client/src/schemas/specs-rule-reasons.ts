/**
 * SOU-5: which tickets and change requests are the reasons of a project's rules, for all of them at once
 * (docs/specs/rule-evidence.md#why-the-rules-are-as-they-are; service: `apps/platform-api/src/specs/rule-reasons`).
 * Below `/orgs/:orgId/spec-projects/:projectId/rule-reasons`:
 *
 * GET    /                 specs.ruleReasons.get      specs.document.read: how far the comparison is, and the numbers
 * GET    /rules            specs.ruleReasons.rules    specs.document.read: the rules, each with its best reason, a page at a time
 * GET    /rules/:ruleId    specs.ruleReasons.rule     specs.document.read: what was compared with one rule
 * GET    /wishes           specs.ruleReasons.wishes   specs.document.read: the tickets and change requests that fit no rule
 * GET    /report.xlsx      specs.ruleReasons.report   specs.document.read: all of it as an Excel file
 * POST   /compare          specs.ruleReasons.compare  specs.document.edit: compares what was not compared yet
 * POST   /stop             specs.ruleReasons.stop     specs.document.edit
 * POST   /decisions        specs.ruleReasons.decide   specs.document.edit: a person says what is the reason and what does not fit
 *
 * A **wish** is what somebody asked for: a ticket, an entry of a list of change requests in Knowledge, or a change of the code
 * whose text says why. What a person may not open (a file of Knowledge, a repository) is not there for them, in no list and no
 * number.
 *
 * 409 `conflict` has `details.reason`: `nothing_to_compare`, `no_rules`, `decided_meanwhile`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'

export const RULE_REASON_REVIEW_LIMITS = {
  /** What a comparison may cost, in US dollars. */
  budgetMinUsd: 0.1,
  budgetMaxUsd: 1_000,
  budgetUsd: 2,
  /** Pairs that one decision may name. */
  decide: 100,
  page: 100,
  searchChars: 200,
  /** Kept of a wish. */
  titleChars: 300,
  textChars: 8_000,
  /** Pieces of merged work and entries of Knowledge of one project, the newest first. */
  changes: 5_000,
  requests: 5_000,
  /** Tickets that are compared, the newest first. */
  tickets: 20_000,
} as const
const L = RULE_REASON_REVIEW_LIMITS

export const RULE_WISH_KINDS = ['ticket', 'request', 'change'] as const
export type RuleWishKind = (typeof RULE_WISH_KINDS)[number]
export const RULE_WISH_OUTCOMES = ['done', 'open', 'dropped'] as const
export type RuleWishOutcome = (typeof RULE_WISH_OUTCOMES)[number]

export const RULE_REASON_CHECK_STATES = ['reading', 'running', 'paused', 'stopped', 'done'] as const
export type RuleReasonCheckState = (typeof RULE_REASON_CHECK_STATES)[number]
export const RULE_REASON_PAUSES = [
  'budget',
  /** The organisation's agent jobs reached the limit of the day: it goes on by itself. */
  'daily_limit',
  'failures',
  /** `error` says why: no AI connection, a switch that is off, or the person who started it may not any more. */
  'agent_unavailable',
] as const
export type RuleReasonPause = (typeof RULE_REASON_PAUSES)[number]
/** What the project's activity says of a comparison. */
export const RULE_REASON_CHANGES = ['started', 'continued', 'paused', 'stopped', 'done', 'kept', 'refused', 'taken_back'] as const
export type RuleReasonChange = (typeof RULE_REASON_CHANGES)[number]

/**
 * `kept`: a person said what the reason is. `reason`: one fits with 80 or more. `maybe`: the best one has 50 to 79.
 * `none`: nothing that was written down fits. `waiting`: not compared yet.
 */
export const RULE_REASON_STATES = ['kept', 'reason', 'maybe', 'none', 'waiting'] as const
export type RuleReasonState = (typeof RULE_REASON_STATES)[number]
/** What a list of rules can be asked for: one of these, or `fits`, those that have a reason, whoever said so. */
export const RULE_REASON_LISTS = [...RULE_REASON_STATES, 'fits'] as const
export type RuleReasonList = (typeof RULE_REASON_LISTS)[number]
export const RULE_REASON_DECISIONS = ['kept', 'refused'] as const
export type RuleReasonDecision = (typeof RULE_REASON_DECISIONS)[number]

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const Count = z.number().int().min(0)
const Person = z.object({ id: Id, name: z.string().max(200).nullable() })

export const RuleWish = z.object({
  id: Id,
  kind: z.enum(RULE_WISH_KINDS),
  /** What people call it: `SHP-77`, `CR-19`, `Audit 2024, Finding 3`, `#12`; a change without a number has the beginning of its commit. */
  name: z.string().min(1).max(500),
  title: z.string().max(L.titleChars),
  outcome: z.enum(RULE_WISH_OUTCOMES),
  /** The day on which it was asked for, and the one on which it was done. */
  on: Day.nullable(),
  done: Day.nullable(),
  /** Where it is outside of the app. */
  url: z.string().max(8_000).nullable(),
  /** The file of Knowledge that it stands in. */
  file: z.object({ id: Id, name: z.string().max(500) }).nullable(),
  /** The repository of a change. */
  repository: z.string().max(500).nullable(),
  /** The ticket was deleted over there, or the file has the entry no more. */
  gone: z.boolean(),
})
export type RuleWish = z.infer<typeof RuleWish>

export const RuleReasonPair = z.object({
  wish: RuleWish,
  /** 0 to 100; null: not read by an agent yet. */
  fit: z.number().int().min(0).max(100).nullable(),
  /** Words and numbers of the wish that say the same as the rule. */
  words: z.array(z.string().max(100)).max(12),
  /** Files with lines of the rule that its work changed, without their folders. */
  files: z.array(z.string().max(300)).max(10),
  /** Its work wrote lines of the rule. */
  lines: z.boolean(),
  /** Days from its work to the lines of the rule as they are: 2 means that it came two days before them. Null: not known. */
  days: z.number().int().nullable(),
  /** A sentence of the wish. */
  quote: z.string().max(500).nullable(),
  /** The rule or the wish has other words now than when they were compared. */
  outdated: z.boolean(),
  decision: z.enum(RULE_REASON_DECISIONS).nullable(),
  decidedBy: Person.nullable(),
  decidedAt: Timestamp.nullable(),
})
export type RuleReasonPair = z.infer<typeof RuleReasonPair>

const RuleOfRow = {
  ruleId: Id,
  documentId: Id,
  /** The name of the feature, and the one in its address. */
  feature: z.string(),
  slug: z.string(),
  ref: z.string().nullable(),
  /** Its place in the document, for a link to it. */
  anchor: z.string().nullable(),
  text: z.string(),
  state: z.enum(RULE_REASON_STATES),
}
export const RuleReasonRow = z.object({
  ...RuleOfRow,
  /** The reason that a person kept, or the best one that nobody refused; null without one of 50 or more. */
  best: RuleReasonPair.nullable(),
  /** Others that fit with 50 or more. */
  others: Count,
  /** One that asked for this rule or its opposite, and that somebody decided against. */
  dropped: RuleWish.nullable(),
})
export type RuleReasonRow = z.infer<typeof RuleReasonRow>
export const RuleReasonRows = z.object({ rules: z.array(RuleReasonRow), nextCursor: z.string().nullable() })
export type RuleReasonRows = z.infer<typeof RuleReasonRows>

export const RuleReasonsOfRule = z.object({
  ...RuleOfRow,
  /** The day of the newest change of its lines, where the history says it. */
  since: Day.nullable(),
  /** Everything that fits with 50 or more, was decided, or was decided against over there; the best first. */
  pairs: z.array(RuleReasonPair),
})
export type RuleReasonsOfRule = z.infer<typeof RuleReasonsOfRule>

export const RuleWishRow = z.object({
  wish: RuleWish,
  /** The rule that comes nearest, with under 50. */
  nearest: z.object({ ruleId: Id, documentId: Id, slug: z.string(), ref: z.string().nullable(), anchor: z.string().nullable(), text: z.string(), fit: z.number().int().min(0).max(100) }).nullable(),
})
export type RuleWishRow = z.infer<typeof RuleWishRow>
export const RuleWishRows = z.object({ wishes: z.array(RuleWishRow), nextCursor: z.string().nullable() })
export type RuleWishRows = z.infer<typeof RuleWishRows>

export const RuleReasons = z.object({
  /** Null: nothing was compared yet. */
  check: z
    .object({
      state: z.enum(RULE_REASON_CHECK_STATES),
      pause: z.enum(RULE_REASON_PAUSES).nullable(),
      error: z.string().max(80).nullable(),
      budgetUsd: z.number(),
      spentUsd: z.number(),
      /** It compares new tickets and changed rules by itself, within the budget. */
      follows: z.boolean(),
      startedAt: Timestamp,
      startedBy: Person.nullable(),
      endedAt: Timestamp.nullable(),
      /** Repositories whose history could not be read: the comparison knows no lines of code of them. */
      notRead: z.array(z.object({ repository: z.string(), error: z.string().max(80) })),
      /** While the history of the code is asked who wrote the lines of the rules: of how many it was asked. Null before that and after it. */
      lines: z.object({ done: Count, all: Count }).nullable(),
    })
    .nullable(),
  /** The rules in the text of the project's features. */
  rules: z.object({ all: Count, kept: Count, reason: Count, maybe: Count, none: Count, waiting: Count }),
  /** What is there to compare them with; `fitNone`: tickets and change requests that were compared and fit no rule. */
  wishes: z.object({ tickets: Count, requests: Count, changes: Count, fitNone: Count }),
  /** What the rules that wait will cost, in US dollars; null when nothing waits, or nobody entered a price for the model. */
  estimate: z.object({ lowUsd: z.number(), highUsd: z.number(), measured: z.boolean() }).nullable(),
  enabled: z.boolean(),
  /** What the person may do now. */
  allowed: z.array(z.enum(['compare', 'stop', 'decide'])),
})
export type RuleReasons = z.infer<typeof RuleReasons>

// ---- requests ----

const Cursor = z.string().min(1).max(NAME_CURSOR_CHARS)
const Search = z.string().trim().min(1).max(L.searchChars)
export const ListRuleReasonsQuery = z.strictObject({
  state: z.enum(RULE_REASON_LISTS).optional(),
  documentId: Id.optional(),
  /** Words of the rule, or its id. */
  search: Search.optional(),
  cursor: Cursor.optional(),
})
export type ListRuleReasonsQuery = z.infer<typeof ListRuleReasonsQuery>
export const ListRuleWishesQuery = z.strictObject({ kind: z.enum(RULE_WISH_KINDS).optional(), search: Search.optional(), cursor: Cursor.optional() })
export type ListRuleWishesQuery = z.infer<typeof ListRuleWishesQuery>
export const CompareRuleReasonsBody = z.strictObject({
  /** What the comparison may cost from now on, in US dollars. */
  budgetUsd: z.number().min(L.budgetMinUsd).max(L.budgetMaxUsd),
  /** Compare new tickets and changed rules by itself, for as much as is left of the budget. */
  follows: z.boolean().default(false),
})
export type CompareRuleReasonsBody = z.infer<typeof CompareRuleReasonsBody>
export const DecideRuleReasonsBody = z.strictObject({
  /** `keep`: it is the reason. `refuse`: it does not fit. `take_back`: nobody said anything. */
  decision: z.enum(['keep', 'refuse', 'take_back']),
  /** `seen`: what the person saw that was decided; 409 `decided_meanwhile` when somebody said something else since. */
  pairs: z.array(z.strictObject({ ruleId: Id, wishId: Id, seen: z.enum(RULE_REASON_DECISIONS).nullable().optional() })).min(1).max(L.decide),
})
export type DecideRuleReasonsBody = z.infer<typeof DecideRuleReasonsBody>

export const RuleReasonsDecided = z.object({
  /** The rules as they are now, in the order of the request; those that are gone are left out. */
  rules: z.array(RuleReasonsOfRule),
  /** Pairs that a person said something about. */
  decided: Count,
  /** Rules that have the reason among their sources now. */
  sources: Count,
  /** `document_locked`: an approved document takes no source; what the person said counts all the same. */
  withoutSource: z.array(z.object({ ruleId: Id, reason: z.enum(['document_locked', 'no_place', 'no_words', 'off', 'full']) })),
})
export type RuleReasonsDecided = z.infer<typeof RuleReasonsDecided>

const REASONS = '/api/v1/orgs/:orgId/spec-projects/:projectId/rule-reasons'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const RuleParams = z.strictObject({ orgId: Id, projectId: Id, ruleId: Id })
export const RULE_REASONS_REPORT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_RULE_REASONS_ROUTES = {
  'specs.ruleReasons.get': defineRoute({ id: 'specs.ruleReasons.get', method: 'GET', path: REASONS, params: ProjectParams, response: RuleReasons, ...session }),
  'specs.ruleReasons.rules': defineRoute({ id: 'specs.ruleReasons.rules', method: 'GET', path: `${REASONS}/rules`, params: ProjectParams, query: ListRuleReasonsQuery, response: RuleReasonRows, ...session }),
  'specs.ruleReasons.rule': defineRoute({ id: 'specs.ruleReasons.rule', method: 'GET', path: `${REASONS}/rules/:ruleId`, params: RuleParams, response: RuleReasonsOfRule, ...session }),
  'specs.ruleReasons.wishes': defineRoute({ id: 'specs.ruleReasons.wishes', method: 'GET', path: `${REASONS}/wishes`, params: ProjectParams, query: ListRuleWishesQuery, response: RuleWishRows, ...session }),
  'specs.ruleReasons.report': defineRoute({ id: 'specs.ruleReasons.report', method: 'GET', path: `${REASONS}/report.xlsx`, params: ProjectParams, response: { kind: 'stream', contentTypes: [RULE_REASONS_REPORT_TYPE] }, answerSeconds: 60, ...session }),
  'specs.ruleReasons.compare': defineRoute({ id: 'specs.ruleReasons.compare', method: 'POST', path: `${REASONS}/compare`, params: ProjectParams, body: CompareRuleReasonsBody, response: RuleReasons, ...session }),
  'specs.ruleReasons.stop': defineRoute({ id: 'specs.ruleReasons.stop', method: 'POST', path: `${REASONS}/stop`, params: ProjectParams, response: RuleReasons, ...session }),
  'specs.ruleReasons.decide': defineRoute({ id: 'specs.ruleReasons.decide', method: 'POST', path: `${REASONS}/decisions`, params: ProjectParams, body: DecideRuleReasonsBody, response: RuleReasonsDecided, answerSeconds: 60, ...session }),
} as const
