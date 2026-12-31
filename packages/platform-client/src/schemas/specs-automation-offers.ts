/**
 * SWI-1: each automation is offered at the moment when it would have helped (docs/specs/automations.md, "Offered at the right moment").
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/automation-offers                 specs.automations.offers      automations.read
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/automation-offers/:offer          specs.automations.answerOffer automations.manage
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/automation-offers/:offer/try      specs.automations.tryOffer    automations.manage
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/automation-offers/:offer/close    specs.automations.closeOffer  automations.manage
 *
 * An offer is for the people who may switch automations of the project, and one answer counts for all of them. `offers` answers what the
 * caller is shown: nothing in their first ten minutes in the project, and at most one more in 24 hours; what they were shown stays until
 * somebody answers. Reading it notes what was shown, so it is a question of a page and never of a program.
 *
 * `answerOffer` and `tryOffer` name the `number` of the offer that the caller saw. When somebody answered it since: 409 `conflict` with
 * `details.reason` `offer_answered`, and who said what when (`details.answer`, `details.by`, `details.at`). **Yes** switches the line on as
 * `switchLine` does (the same 409 `needs_<what>` and `org_paused`), and does its work at once for what the offer named.
 */
import { z } from 'zod'
import { AUTOMATION_RUN_STATUSES, AUTOMATION_SKIP_REASONS } from '../automations.ts'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** What can be offered, in the order of the page: lines of `AUTOMATION_LINES`. */
export const AUTOMATION_OFFERS = ['compare', 'design', 'sort'] as const
export type AutomationOfferId = (typeof AUTOMATION_OFFERS)[number]

export const AUTOMATION_OFFER_ANSWERS = ['yes', 'not_now', 'never'] as const
export type AutomationOfferAnswer = (typeof AUTOMATION_OFFER_ANSWERS)[number]

/** For how many days **Not now** holds. */
export const OFFER_QUIET_DAYS = 14
/** Nobody is offered anything in so many minutes after they first opened the project. */
export const OFFER_SETTLED_MINUTES = 10
/** The next new offer for a person comes after so many hours at the earliest. */
export const OFFER_EVERY_HOURS = 24
/** Three messages, and none of them sorted. */
export const OFFER_SORT_FROM = 3
/** The messages that **Yes** and **Try it once** sort at once, the newest. */
export const OFFER_FIRST_MESSAGES = 10

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const OfferParams = ProjectParams.extend({ offer: z.enum(AUTOMATION_OFFERS) })
const Count = z.number().int().min(0)
const Usd = z.number().min(0)

/** Why it is offered now. */
export const OfferCause = z.discriminatedUnion('kind', [
  /** A repository is connected and nobody was asked yet: the question of DFT-6 (`specs.differences.checks`), with its own two ticks. */
  z.strictObject({ kind: z.literal('connected') }),
  /** Code was merged that pages name. */
  z.strictObject({ kind: z.literal('merge'), at: Timestamp, repository: z.string().max(400), documents: z.number().int().positive() }),
  /** Requirements were changed after their design was written. */
  z.strictObject({ kind: z.literal('requirement'), at: Timestamp, documentId: Id, title: z.string().max(400) }),
  /** Messages came, and none has a theme. */
  z.strictObject({ kind: z.literal('feedback'), at: Timestamp, count: z.number().int().positive() }),
  /** Somebody said **Not now** two weeks ago or longer, and nothing newer happened. */
  z.strictObject({ kind: z.literal('again'), at: Timestamp }),
])
export type OfferCause = z.infer<typeof OfferCause>

/**
 * What an automation costs. `each`: one run. `runs` and `usd`: a month, either at the pace of the project's last weeks (`pace`) or, while
 * there are no weeks to count, at a usual one (`usual`). Null: not known, because nothing says yet what the model costs; `withoutPrice`:
 * nobody entered its price. `mostUsd`: the limit of the month it starts with.
 */
export const AutomationMonthCost = z.strictObject({
  each: Usd.nullable(),
  runs: Count,
  usd: Usd.nullable(),
  basis: z.enum(['pace', 'usual']),
  mostUsd: z.number().gt(0),
  withoutPrice: z.boolean(),
})
export type AutomationMonthCost = z.infer<typeof AutomationMonthCost>

const OfferRun = z.strictObject({ runId: Id, status: z.enum(AUTOMATION_RUN_STATUSES), skippedReason: z.enum(AUTOMATION_SKIP_REASONS).nullable(), errorCode: z.string().max(64).nullable() })

export const AutomationOffer = z.strictObject({
  offer: z.enum(AUTOMATION_OFFERS),
  /** Which offer it is: it goes up with each answer. */
  number: Count,
  cause: OfferCause,
  cost: AutomationMonthCost,
  /** What **Yes** does at once: so many runs, or a first check of so many documents, and what that costs (null: not known). */
  first: z.strictObject({ runs: Count, documents: Count, usd: Usd.nullable() }),
})
export type AutomationOffer = z.infer<typeof AutomationOffer>

/** What came of a press of the caller, until they close it or a day is over. */
export const AutomationOfferOutcome = z.strictObject({
  offer: z.enum(AUTOMATION_OFFERS),
  what: z.enum(['on', 'tried']),
  at: Timestamp,
  /** Its automation, while it is there. */
  automationId: Id.nullable(),
  /** What it began at once. Empty: there was nothing to do yet. */
  runs: z.array(OfferRun).max(50),
})
export type AutomationOfferOutcome = z.infer<typeof AutomationOfferOutcome>

export const AutomationOffers = z.strictObject({
  offers: z.array(AutomationOffer).max(AUTOMATION_OFFERS.length),
  outcomes: z.array(AutomationOfferOutcome).max(AUTOMATION_OFFERS.length * 2),
})
export type AutomationOffers = z.infer<typeof AutomationOffers>

export const AnswerOfferBody = z.strictObject({ number: Count, answer: z.enum(AUTOMATION_OFFER_ANSWERS) })
export type AnswerOfferBody = z.input<typeof AnswerOfferBody>
export const TryOfferBody = z.strictObject({ number: Count })
export type TryOfferBody = z.input<typeof TryOfferBody>

const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/automation-offers'

export const SPECS_AUTOMATION_OFFER_ROUTES = {
  'specs.automations.offers': defineRoute({
    id: 'specs.automations.offers',
    method: 'GET',
    path: PATH,
    params: ProjectParams,
    response: AutomationOffers,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.answerOffer': defineRoute({
    id: 'specs.automations.answerOffer',
    method: 'POST',
    path: `${PATH}/:offer`,
    params: OfferParams,
    body: AnswerOfferBody,
    response: AutomationOffers,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.tryOffer': defineRoute({
    id: 'specs.automations.tryOffer',
    method: 'POST',
    path: `${PATH}/:offer/try`,
    params: OfferParams,
    body: TryOfferBody,
    response: AutomationOffers,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.closeOffer': defineRoute({
    id: 'specs.automations.closeOffer',
    method: 'POST',
    path: `${PATH}/:offer/close`,
    params: OfferParams,
    response: AutomationOffers,
    auth: 'session',
    scope: 'org',
  }),
}
