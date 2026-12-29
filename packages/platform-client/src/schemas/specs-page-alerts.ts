/**
 * PGE-6: what somebody has to look at on a page, said beside it (docs/specs/checks.md#alerts-beside-a-page; service:
 * `apps/platform-api/src/specs/page-alerts`). Below `/orgs/:orgId/documents/:documentId/alerts`, all of them for whoever may read the
 * document with a role on its project:
 *
 * GET    /              specs.alerts.get      the heaviest five, and which are hidden
 * PUT    /:kind         specs.alerts.answer   "Not now", with one of three reasons, or `show` to have it back
 * POST   /:kind/tell    specs.alerts.tell     the person who looks after the page is told, by somebody who can do nothing about it
 *
 * Nothing is worked out for them, least of all by a model: each is read from what is stored, so it is gone the moment its cause is.
 * There is one for each kind, however many causes it has. The words are the reader's: the answer has the facts that they are made of,
 * and never a word of a document that the person may not open.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SpecPhaseSchema } from './specs-approvals.ts'
import { FINDING_KINDS } from './specs-comments.ts'

/** In the order of their weight, the heaviest first; the list "Waits for you" of the home has the same order. */
export const PAGE_ALERT_KINDS = ['difference', 'contradiction', 'flags', 'value_elsewhere', 'untested', 'source_changed', 'summary_behind', 'design_behind', 'work_behind', 'ready'] as const
export type PageAlertKind = (typeof PAGE_ALERT_KINDS)[number]

export const PAGE_ALERT_LIMITS = {
  /** Alerts of one answer; `total` counts all. */
  items: 5,
  /** For how many days "Not now" hides one. */
  hiddenDays: 14,
  /** A page that somebody writes in is not called ready before it was left alone for this long. */
  quietMinutes: 10,
  /** Causes of one alert that are kept with an answer; of more, their number decides whether there are new ones. */
  causes: 1000,
  /** Criteria that are named. */
  criteria: 3,
  /** Places with an earlier value that are named. */
  places: 3,
  /** Of an earlier value: "14 days". */
  valueChars: 40,
  /** Work items that are named. */
  workItems: 3,
  /** Sources of a summary that are named. */
  sources: 3,
  /** Rows of `hidden`. */
  hidden: 50,
} as const

/** Why somebody does not want an alert now. `not_a_problem` of an editor hides it for everybody. */
export const PAGE_ALERT_REASONS = ['later', 'not_a_problem', 'not_my_part'] as const
export type PageAlertReason = (typeof PAGE_ALERT_REASONS)[number]

const Name = z.string().max(200).nullable()
const Count = z.number().int().min(1)
const Common = {
  /** How many things it is about. */
  count: Count,
  /** Since when the oldest of them is there. */
  since: Timestamp,
  /** The person may do something about it; whoever may not tells the person who looks after the page. */
  mayAct: z.boolean(),
  /** Whom this person told about it, since when nothing came to it. */
  told: z.strictObject({ name: Name, at: Timestamp }).nullable(),
}
/** The one that waits longest. `question` is null for somebody who may see only a part of the project: it may quote another page. */
const Difference = { ...Common, number: Count, question: z.string().max(300).nullable() }

export const PageAlert = z.discriminatedUnion('kind', [
  /** The code and this page say two different things (DFT-1). */
  z.strictObject({ kind: z.literal('difference'), ...Difference }),
  /** This page and another one do. */
  z.strictObject({ kind: z.literal('contradiction'), ...Difference }),
  /** Open comments that say what is wrong (RVW-1), those that can be gone through (RVW-5); `threadId`: the first. */
  z.strictObject({ kind: z.literal('flags'), ...Common, threadId: Id, kinds: z.array(z.strictObject({ kind: z.enum(FINDING_KINDS), count: Count })).max(FINDING_KINDS.length) }),
  /**
   * QAL-2: a rule here has another value than when its code was read, "21 days" for "14 days", and other places still say the old one: rules
   * of this and of other features, by their number or the title of their page, and the design of the feature. `rule` is the first of the rules
   * whose value changed, `others` how many more there are, and `places` those that say what the first said; `count`: the places of all.
   * `page` is the name of the document in its address.
   */
  z.strictObject({
    kind: z.literal('value_elsewhere'),
    ...Common,
    rule: z.string().max(200),
    was: z.string().max(PAGE_ALERT_LIMITS.valueChars),
    now: z.string().max(PAGE_ALERT_LIMITS.valueChars).nullable(),
    others: z.number().int().min(0),
    places: z.array(z.strictObject({ on: z.enum(['rule', 'design']), name: z.string().max(200), page: z.string().max(200) })).min(1).max(PAGE_ALERT_LIMITS.places),
  }),
  /** Criteria that no active test case checks, on a page that somebody agreed to, that is being built, or that has tests already. */
  z.strictObject({ kind: z.literal('untested'), ...Common, criteria: z.array(z.string().max(200)).max(PAGE_ALERT_LIMITS.criteria), of: Count }),
  /** What a requirement rests on changed, or does not count any more, and nobody looked at it (TRC-2). */
  z.strictObject({ kind: z.literal('source_changed'), ...Common }),
  /** Pages, dates or decisions that this one-page summary was made from are other ones now (PGE-7): the first by their titles; `gone`: how many are no more. */
  z.strictObject({ kind: z.literal('summary_behind'), ...Common, titles: z.array(z.string().max(300)).max(PAGE_ALERT_LIMITS.sources), gone: z.number().int().min(0) }),
  /**
   * The design is older than what it was made for. `requirements`: those of the same spec, with the version that was the newest when the
   * design was last written. `finished_specs`: specs that changed the feature or the part since (MAP-4), and `spec` is the newest.
   */
  z.strictObject({
    kind: z.literal('design_behind'),
    ...Common,
    because: z.enum(['requirements', 'finished_specs']),
    source: z.strictObject({ documentId: Id, kind: z.enum(['requirements', 'bugfix']), versionId: Id.nullable() }).nullable(),
    spec: z.strictObject({ title: z.string().max(200), slug: z.string().max(64) }).nullable(),
  }),
  /**
   * QAL-1: work items that somebody began, or finished, with other words of these requirements than they have now. `items`: the first of
   * them, those that are still being built before those that are done.
   */
  z.strictObject({
    kind: z.literal('work_behind'),
    ...Common,
    items: z.array(z.strictObject({ key: z.string().max(40), title: z.string().max(300), isDone: z.boolean() })).min(1).max(PAGE_ALERT_LIMITS.workItems),
  }),
  /** Written, left alone, nothing else open, and nobody was asked to approve it yet. */
  z.strictObject({ kind: z.literal('ready'), ...Common, phase: SpecPhaseSchema }),
])
export type PageAlert = z.infer<typeof PageAlert>

/** What somebody said to an alert: the person themselves, or an editor for everybody. */
export const HiddenPageAlert = z.strictObject({
  id: Id,
  kind: z.enum(PAGE_ALERT_KINDS),
  reason: z.enum(PAGE_ALERT_REASONS),
  forAll: z.boolean(),
  by: z.strictObject({ name: Name, isMe: z.boolean() }),
  at: Timestamp,
  /** Null: until something new comes to it. */
  until: Timestamp.nullable(),
  count: Count,
  /** It hides nothing any more: somebody had it shown again, or something new came. */
  shownAgain: z.strictObject({ by: Name, at: Timestamp }).nullable(),
  mayShowAgain: z.boolean(),
})
export type HiddenPageAlert = z.infer<typeof HiddenPageAlert>

export const PageAlerts = z.strictObject({
  items: z.array(PageAlert).max(PAGE_ALERT_LIMITS.items),
  total: z.number().int().min(0),
  /** What was hidden on this page, the newest first: the person's own, and those that an editor hid for everybody. */
  hidden: z.array(HiddenPageAlert).max(PAGE_ALERT_LIMITS.hidden),
  /** Kinds that could not be read: the others are there, and the page does not say that nothing is open. */
  missing: z.array(z.enum(PAGE_ALERT_KINDS)).max(PAGE_ALERT_KINDS.length),
})
export type PageAlerts = z.infer<typeof PageAlerts>

export const AnswerPageAlertBody = z.strictObject({ answer: z.enum([...PAGE_ALERT_REASONS, 'show']) })
export type AnswerPageAlertBody = z.infer<typeof AnswerPageAlertBody>

/** Who was told: null for somebody with a part of the project, who does not see the others. `already`: they knew from this person. */
export const PageAlertTold = z.strictObject({ name: Name, already: z.boolean(), alerts: PageAlerts })
export type PageAlertTold = z.infer<typeof PageAlertTold>

const PATH = '/api/v1/orgs/:orgId/documents/:documentId/alerts'
const Document = z.strictObject({ orgId: Id, documentId: Id })
const OfKind = Document.extend({ kind: z.enum(PAGE_ALERT_KINDS) })
const common = { auth: 'session', scope: 'org' } as const

export const SPECS_PAGE_ALERT_ROUTES = {
  'specs.alerts.get': defineRoute({ id: 'specs.alerts.get', method: 'GET', path: PATH, ...common, params: Document, response: PageAlerts }),
  'specs.alerts.answer': defineRoute({ id: 'specs.alerts.answer', method: 'PUT', path: `${PATH}/:kind`, ...common, params: OfKind, body: AnswerPageAlertBody, response: PageAlerts }),
  'specs.alerts.tell': defineRoute({ id: 'specs.alerts.tell', method: 'POST', path: `${PATH}/:kind/tell`, ...common, params: OfKind, response: PageAlertTold }),
} as const
