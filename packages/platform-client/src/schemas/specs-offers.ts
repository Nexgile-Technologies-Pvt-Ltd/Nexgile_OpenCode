/**
 * RVW-4: one press takes the change that a finding offers.
 *
 * POST /api/v1/orgs/:orgId/documents/:documentId/comment-threads/take-offers   specs.offers.take       specs.document.suggest
 * POST /api/v1/orgs/:orgId/documents/:documentId/comment-threads/take-back     specs.offers.takeBack   specs.document.suggest
 *
 * `take`: the change that each finding offers becomes a suggestion at its passage, by the person, with the agent that wrote the
 * finding as its source. It answers the finding: accepted, it settles it. With `accept` it is accepted at once where the person may.
 * `side: 'there'` changes the other place that a finding contradicts, for which the person needs the right on that document.
 * `waiting` names the suggestions that wait for the findings already, whatever answer they are: those are accepted then, and no other.
 *
 * A finding has one suggestion that waits: a second press, or a second person, gets the one there is. The change is written
 * only where the words it was offered for still stand; `changed` says that they do not, and nothing is written.
 *
 * `takeBack`: a suggestion that waits is withdrawn (its author only); an accepted one is undone where nobody changed its text since
 * (needs `specs.suggestion.decide`), and its finding is open again.
 *
 * Each finding has an answer of its own, and one that is refused does not stop the others.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { COMMENT_LIMITS } from './limits-and-names.ts'
import { OFFER_SIDES } from './specs-suggestions.ts'

/** Findings one request takes the offers of. */
export const OFFERS_AT_ONCE = 50

/**
 * Why the change of a finding is not in the text yet, or was not suggested:
 * - it waits: `may_not_accept` (the person may not decide there), `approved` (the document is approved: accepting opens it again,
 *   which is a decision of its own), `not_accepted` (somebody changed the suggestion, or another one writes other words for the text),
 *   `text_waits` (the section that it belongs to is only suggested yet);
 * - nothing was written: `not_waiting` (the suggestion of `waiting` was taken back or rejected), `gone` (no such finding in the document), `settled` (it is resolved), `no_offer`, `changed` (the words it was
 *   offered for are others by now, or it does not fit there), `rewritten` (it offers another text now than the person saw, `texts`),
 *   `other_waits` (another change for this finding waits: `suggestionId`), `may_not_suggest` (the other document is not theirs to change), `full` (as many suggestions wait there as may).
 */
export const OFFER_REASONS = ['may_not_accept', 'approved', 'not_accepted', 'text_waits', 'gone', 'settled', 'no_offer', 'changed', 'rewritten', 'other_waits', 'not_waiting', 'may_not_suggest', 'full'] as const
export type OfferReason = (typeof OFFER_REASONS)[number]

export const TakeOffersBody = z
  .strictObject({
    threadIds: z.array(Id).min(1).max(OFFERS_AT_ONCE),
    /** What each finding offered when the person pressed, in the order of `threadIds`: one that was written again since is not taken. */
    texts: z.array(z.string().max(COMMENT_LIMITS.offerChars)).max(OFFERS_AT_ONCE).optional(),
    /** The suggestion that the person saw waiting for each finding, in the order of `threadIds`: to accept it, whoever made it from whatever. */
    waiting: z.array(Id).max(OFFERS_AT_ONCE).optional(),
    /** `there`: the change of the place that the finding contradicts. */
    side: z.enum(OFFER_SIDES).default('here'),
    accept: z.boolean().default(false),
  })
  .refine((v) => v.texts === undefined || v.texts.length === v.threadIds.length, { message: 'must have one text for each finding', path: ['texts'] })
  .refine((v) => v.waiting === undefined || v.waiting.length === v.threadIds.length, { message: 'must have one suggestion for each finding', path: ['waiting'] })
export type TakeOffersBody = z.input<typeof TakeOffersBody>

export const TakenOffer = z.strictObject({
  threadId: Id,
  state: z.enum(['accepted', 'waits', 'refused']),
  reason: z.enum(OFFER_REASONS).nullable(),
  /** The suggestion that was accepted or waits, in which document. */
  suggestionId: Id.nullable(),
  documentId: Id.nullable(),
})
export type TakenOffer = z.infer<typeof TakenOffer>

export const TakenOffers = z.strictObject({ items: z.array(TakenOffer).max(OFFERS_AT_ONCE) })
export type TakenOffers = z.infer<typeof TakenOffers>

export const TakeBackBody = z.strictObject({ suggestionIds: z.array(Id).min(1).max(OFFERS_AT_ONCE) })
export type TakeBackBody = z.input<typeof TakeBackBody>

/**
 * `gone`: no suggestion for a finding of this document. `decided`: it was rejected, taken back or is outdated already.
 * `not_yours`: it waits, and somebody else made it; or the person may not decide there. `changed`: somebody changed the text since,
 * or it cannot be undone. `approved`: the document is approved.
 */
export const TAKE_BACK_REASONS = ['gone', 'decided', 'not_yours', 'changed', 'approved'] as const
export type TakeBackReason = (typeof TAKE_BACK_REASONS)[number]

export const TakenBack = z.strictObject({
  items: z.array(z.strictObject({ suggestionId: Id, state: z.enum(['taken_back', 'refused']), reason: z.enum(TAKE_BACK_REASONS).nullable() })).max(OFFERS_AT_ONCE),
})
export type TakenBack = z.infer<typeof TakenBack>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

export const SPECS_OFFER_ROUTES = {
  'specs.offers.take': defineRoute({
    id: 'specs.offers.take',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/comment-threads/take-offers',
    params: DocumentParams,
    body: TakeOffersBody,
    response: TakenOffers,
    auth: 'session',
    scope: 'org',
  }),
  'specs.offers.takeBack': defineRoute({
    id: 'specs.offers.takeBack',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/comment-threads/take-back',
    params: DocumentParams,
    body: TakeBackBody,
    response: TakenBack,
    auth: 'session',
    scope: 'org',
  }),
} as const
