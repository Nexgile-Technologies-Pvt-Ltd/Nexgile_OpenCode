/**
 * Change requests of a project (SCP-3, docs/specs/change-requests.md): what somebody wants changed after the scope was
 * agreed, with its effect, its cost and a decision.
 *
 * GET    …/spec-projects/:projectId/change-requests                        specs.changeRequests.list          specs.project.view
 * POST   …/spec-projects/:projectId/change-requests                        specs.changeRequests.create        specs.document.edit (201; Idempotency-Key)
 * GET    …/spec-projects/:projectId/change-requests/:number                specs.changeRequests.get           specs.project.view
 * PATCH  …/spec-projects/:projectId/change-requests/:number                specs.changeRequests.update        specs.document.edit, a draft only
 * DELETE …/spec-projects/:projectId/change-requests/:number                specs.changeRequests.delete        specs.document.edit, a draft only
 * GET    …/spec-projects/:projectId/change-requests/:number/effect         specs.changeRequests.effect        specs.project.view
 * POST   …/spec-projects/:projectId/change-requests/:number/send           specs.changeRequests.send          specs.document.edit
 * POST   …/spec-projects/:projectId/change-requests/:number/take-back      specs.changeRequests.takeBack      specs.document.edit
 * POST   …/spec-projects/:projectId/change-requests/:number/decisions      specs.changeRequests.decide        the people of the rule it was sent with
 * POST   …/spec-projects/:projectId/change-requests/:number/done           specs.changeRequests.finish        specs.project.manage
 * POST   …/spec-projects/:projectId/change-requests/:number/copies         specs.changeRequests.copy          specs.document.edit (201; Idempotency-Key)
 * GET    …/spec-projects/:projectId/change-requests.csv                    specs.changeRequests.export        specs.project.view
 * GET    …/spec-projects/:projectId/change-request-places                  specs.changeRequests.places        specs.project.view
 * PUT    …/spec-projects/:projectId/change-request-settings                specs.changeRequests.settings      specs.project.manage
 * GET    …/specs/:specId/phases/:phase/change-requests                     specs.changeRequests.ofPhase       specs.document.read
 * GET    …/guest/change-requests                                           guest.changeRequests.list          a guest who is to decide them
 * GET    …/guest/change-requests/:requestId                                guest.changeRequests.get           the same
 * POST   …/guest/change-requests/:requestId/decisions                      guest.changeRequests.decide        the same
 *
 * `draft` → `in_review` (sent: its effect and the rule that decides are kept as they are then) → `decided` → `done`, an
 * accepted one whose change is made. A decided request, its effect and its decisions never change; to ask again, a copy
 * is made. With the project's setting on, reopening an approved phase of a spec that is in a frozen version needs an
 * accepted request that names it, or an open urgent fix (409 `change_request_required`).
 *
 * Refusals: 409 `version_conflict`, 409 `conflict` with `details.reason` (`not_draft`, `not_sent`, `already_decided`,
 * `not_accepted`), 422 `change_request_incomplete` (`details.missing`), 422 `not_enough_approvers`, 422 `limit_reached`,
 * 403 `feature_disabled` for a change while `specs.change_requests` is off.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, SpreadsheetQuery, Timestamp } from './common.ts'
import { SpecPhaseSchema, StandingInFor, UntilPerson } from './specs-approvals.ts'
import { DEMAND_LIST_KINDS, FoundRequirement } from './specs-demands.ts'
import { OpenPointDocument } from './specs-open-points.ts'
import { RequirementDecision } from './specs-scope.ts'
import { SUGGESTION_SOURCES } from './specs-suggestions.ts'
import { WORK_ITEM_STATUSES } from './specs-work-items.ts'

export const CHANGE_REQUEST_STATES = ['draft', 'in_review', 'decided', 'done'] as const
export type ChangeRequestState = (typeof CHANGE_REQUEST_STATES)[number]

/** `postponed`: not now. To take it up again, a copy is made. */
export const CHANGE_REQUEST_DECISIONS = ['accepted', 'refused', 'postponed'] as const
export type ChangeRequestOutcome = (typeof CHANGE_REQUEST_DECISIONS)[number]

/** What a request does to a requirement, or to a document as a whole. */
export const CHANGE_KINDS = ['changed', 'added', 'removed'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]

/** What a request needs before it is sent for decision (422 `change_request_incomplete`, `details.missing`). */
export const CHANGE_REQUEST_NEEDS = ['askedBy', 'why', 'what', 'places', 'effort', 'date'] as const
export type ChangeRequestNeed = (typeof CHANGE_REQUEST_NEEDS)[number]

export const CHANGE_REQUEST_LIMITS = {
  titleChars: 200,
  queryChars: 200,
  askedByChars: 200,
  whyChars: 4000,
  whatChars: 8000,
  riskChars: 4000,
  reasonChars: 2000,
  /** The words of one place: what is added, or how it changes. */
  wordsChars: 500,
  places: 100,
  suggestions: 200,
  effortDaysMax: 100_000,
  costMax: 999_999_999_999,
  /** Requests of one project, whatever their state (422 `limit_reached`, `change_requests`). */
  perProject: 2000,
  /** Requests of one page of the list. */
  page: 50,
  /** Entries of each kind an effect names; `totals` counts them all. */
  effectEntries: 300,
  /** The words of one criterion in an effect, and of all of them together: the effect is kept with the request. */
  criterionChars: 500,
  criteriaChars: 60_000,
  /** Documents, and requirements, one search of places answers. */
  foundPlaces: 50,
  /** Urgent fixes listed beside the requests, the newest first. */
  urgentFixes: 50,
  /** Quarters the sums go back. */
  quarters: 40,
  /** Rows of one export: all requests of a project, and the newest urgent fixes; how many older ones there are is said in it. */
  exportRows: 10_000,
} as const

const L = CHANGE_REQUEST_LIMITS

/** A request's name in a project, `CR-12`: in its address, in a reopened phase's reason and for people. */
export const changeRequestKey = (number: number): string => `CR-${number}`
export const CHANGE_REQUEST_KEY_PATTERN = /^CR-[1-9][0-9]{0,8}$/

const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u
const Line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' })
/** An empty text is no text. */
const textOrNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })
    .nullable()
    .transform((s) => (s ? s : null))
const lineOrNull = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' }).nullable().transform((s) => (s ? s : null))
const cents = (max: number) => z.number().min(0).max(max).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-4, { message: 'has at most two decimals' })
const Day = z.iso.date()
const PersonName = z.string().max(200).nullable()

/** A place of a document that the request changes. Without an anchor: something new in it, or the document as a whole. */
export const ChangePlace = z
  .strictObject({
    documentId: Id,
    /** `1.2`, `REQ-CHK-003`, `#refunds`, as TRC-1 writes it. */
    anchor: z.string().trim().min(1).max(200).nullable(),
    change: z.enum(CHANGE_KINDS),
    words: lineOrNull(L.wordsChars).default(null),
  })
  .refine((p) => p.change !== 'added' || (p.anchor === null && p.words !== null), { message: 'what is added has words and no place yet', path: ['words'] })
export type ChangePlace = z.infer<typeof ChangePlace>

export const ChangeCost = z.strictObject({ amount: cents(L.costMax), currency: z.string().regex(/^[A-Z]{3}$/) })
export type ChangeCost = z.infer<typeof ChangeCost>

const Fields = {
  title: Line(L.titleChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  /** Who asks for it: a name, a role, a customer's department. */
  askedBy: lineOrNull(L.askedByChars),
  why: textOrNull(L.whyChars),
  /** What should change, in words. Suggestions already made can say it too. */
  what: textOrNull(L.whatChars),
  places: z.array(ChangePlace).max(L.places),
  /** Pending suggestions the request would accept. */
  suggestionIds: z.array(Id).max(L.suggestions).refine((a) => new Set(a).size === a.length, { message: 'must not repeat a suggestion' }),
  /** The frozen version it is measured against; null: the newest one when it is sent. */
  releaseId: Id.nullable(),
  effortDays: cents(L.effortDaysMax).nullable(),
  cost: ChangeCost.nullable(),
  /** The new date; `dateStays` says that nothing moves. */
  newDate: Day.nullable(),
  dateStays: z.boolean(),
  risk: textOrNull(L.riskChars),
}
const oneDate = (b: { newDate?: string | null | undefined; dateStays?: boolean | undefined }) => !(b.newDate && b.dateStays)
const ONE_DATE = { message: 'either the date stays or there is a new one', path: ['newDate'] }

export const CreateChangeRequestBody = z.strictObject({ ...Fields }).partial().extend({ title: Fields.title }).refine(oneDate, ONE_DATE)
export type CreateChangeRequestBody = z.input<typeof CreateChangeRequestBody>

/** The version the writer saw: another one answers 409 `version_conflict`. */
const seen = { version: z.number().int().min(1) } as const

export const UpdateChangeRequestBody = z.strictObject({ ...Fields }).partial().extend(seen).refine(oneDate, ONE_DATE).refine((b) => Object.keys(b).length > 1, { message: 'must change something' })
export type UpdateChangeRequestBody = z.input<typeof UpdateChangeRequestBody>

/** `outsideUserId`: one person from outside who decides instead of the project's rule: a guest who approves in the project. */
export const SendChangeRequestBody = z.strictObject({ ...seen, outsideUserId: Id.nullable().default(null) })
export const TakeBackChangeRequestBody = z.strictObject({ ...seen })
const Reason = z.string().trim().min(1).max(L.reasonChars).regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })
export const DecideChangeRequestBody = z.strictObject({ decision: z.enum(CHANGE_REQUEST_DECISIONS), reason: Reason, ...seen })
export type DecideChangeRequestBody = z.infer<typeof DecideChangeRequestBody>

// ---- the effect ----

export const ChangeEffectRequirement = z.strictObject({
  change: z.enum(CHANGE_KINDS),
  /** Its ID or heading in the text as it is; null for what is new and has none yet. */
  anchor: z.string().max(200).nullable(),
  title: z.string().max(1000),
  /**
   * Its criteria that change; empty when the whole requirement does. `text`: the words as they are (of a new one, its
   * own), so that nobody has to open the document to decide; absent past the first `criteriaChars` of them, and in an
   * effect that was kept before they were.
   */
  criteria: z.array(z.strictObject({ id: z.string().max(200), change: z.enum(CHANGE_KINDS), text: z.string().max(L.criterionChars).optional() })).max(200),
  /** Against the frozen version: as it was frozen, changed since, or not in it. Null without a version, and for what is new. */
  baseline: z.enum(['same', 'changed', 'absent']).nullable(),
  /** SCP-11: what was decided about it; absent while nobody said anything. */
  decision: RequirementDecision.optional(),
})
export type ChangeEffectRequirement = z.infer<typeof ChangeEffectRequirement>

export const ChangeEffect = z.strictObject({
  at: Timestamp,
  baseline: z.strictObject({ name: z.string().max(100), frozenAt: Timestamp }).nullable(),
  /** `whole`: the document as a whole is named, not one of its requirements. */
  documents: z.array(z.strictObject({ document: OpenPointDocument, specId: Id.nullable(), whole: z.boolean(), requirements: z.array(ChangeEffectRequirement).max(L.effectEntries) })).max(L.effectEntries),
  /** `phases`: those that are approved and must be reopened. `feature`: named only because the spec changes a feature that the request touches. */
  specs: z.array(z.strictObject({ id: Id, slug: z.string().max(200), title: z.string().max(4000), phases: z.array(SpecPhaseSchema).max(4), because: z.enum(['document', 'feature']) })).max(L.effectEntries),
  workItems: z.array(z.strictObject({ id: Id, specId: Id.nullable(), number: z.number().int().min(1), title: z.string().max(2000), status: z.enum(WORK_ITEM_STATUSES) })).max(L.effectEntries),
  tests: z.array(z.strictObject({ id: Id, specId: Id.nullable(), number: z.number().int().min(1), title: z.string().max(2000) })).max(L.effectEntries),
  /** Demands of a tender and clauses of a contract that a touched requirement answers. */
  demands: z
    .array(z.strictObject({ id: Id, documentId: Id, listId: Id, listName: z.string().max(400), kind: z.enum(DEMAND_LIST_KINDS), number: z.string().max(400).nullable(), text: z.string().max(1000) }))
    .max(L.effectEntries),
  /** All of them, also those past what is listed. */
  totals: z.strictObject({
    changed: z.number().int().min(0),
    added: z.number().int().min(0),
    removed: z.number().int().min(0),
    specs: z.number().int().min(0),
    reopened: z.number().int().min(0),
    workItems: z.number().int().min(0),
    tests: z.number().int().min(0),
    demands: z.number().int().min(0),
    clauses: z.number().int().min(0),
  }),
})
export type ChangeEffect = z.infer<typeof ChangeEffect>

/** The effect as it is now. `differs`: a sent request's kept effect says something else. */
export const ChangeEffectNow = z.strictObject({ effect: ChangeEffect, differs: z.boolean() })
export type ChangeEffectNow = z.infer<typeof ChangeEffectNow>

// ---- the request ----

const Person = z.strictObject({ id: Id.nullable(), name: PersonName })

export const ChangeRequestSummary = z.strictObject({
  id: Id,
  number: z.number().int().min(1),
  key: z.string().max(20),
  state: z.enum(CHANGE_REQUEST_STATES),
  decision: z.enum(CHANGE_REQUEST_DECISIONS).nullable(),
  title: z.string().max(L.titleChars * 4),
  askedBy: z.string().max(L.askedByChars * 4).nullable(),
  effortDays: z.number().min(0).nullable(),
  cost: ChangeCost.nullable(),
  newDate: Day.nullable(),
  dateStays: z.boolean(),
  createdBy: Person,
  createdAt: Timestamp,
  sentAt: Timestamp.nullable(),
  decidedAt: Timestamp.nullable(),
  doneAt: Timestamp.nullable(),
  /** The reader is one of those it waits for. */
  myTurn: z.boolean(),
})
export type ChangeRequestSummary = z.infer<typeof ChangeRequestSummary>

export const ChangeRequestVerdict = z.strictObject({
  id: Id,
  decision: z.enum(CHANGE_REQUEST_DECISIONS),
  reason: z.string().max(L.reasonChars * 4),
  /** The step it was given in; null for a rule without steps. */
  stepName: z.string().max(400).nullable(),
  by: Person,
  /** An outside person's mail domain. */
  guestDomain: z.string().max(255).nullable(),
  /** SGN-8: a deputy gave it for this person. */
  standingInFor: StandingInFor.optional(),
  at: Timestamp,
})
export type ChangeRequestVerdict = z.infer<typeof ChangeRequestVerdict>

/** What the reader may do with a request now. */
export const CHANGE_REQUEST_ACTIONS = ['edit', 'delete', 'send', 'take_back', 'decide', 'finish', 'copy'] as const
export type ChangeRequestAction = (typeof CHANGE_REQUEST_ACTIONS)[number]

export const ChangeRequestSuggestion = z.strictObject({
  id: Id,
  documentId: Id,
  state: z.enum(['pending', 'accepted', 'rejected', 'withdrawn', 'gone']),
  /** The words it takes away and puts in, cut short. */
  before: z.string().max(400),
  after: z.string().max(400),
})
export type ChangeRequestSuggestion = z.infer<typeof ChangeRequestSuggestion>

export const ChangeRequest = ChangeRequestSummary.extend({
  projectId: Id,
  version: z.number().int().min(1),
  why: z.string().max(L.whyChars * 4).nullable(),
  what: z.string().max(L.whatChars * 4).nullable(),
  risk: z.string().max(L.riskChars * 4).nullable(),
  places: z.array(z.strictObject({ documentId: Id, anchor: z.string().max(200).nullable(), change: z.enum(CHANGE_KINDS), words: z.string().max(L.wordsChars * 4).nullable() })).max(L.places),
  suggestions: z.array(ChangeRequestSuggestion).max(L.suggestions),
  /** The documents that `places` and `suggestions` name and that are still there. */
  documents: z.array(OpenPointDocument).max(L.places + L.suggestions),
  /** The frozen version it is measured against; `id` is null once it is deleted. */
  release: z.strictObject({ id: Id.nullable(), name: z.string().max(400) }).nullable(),
  source: z.enum(SUGGESTION_SOURCES),
  sentBy: Person.nullable(),
  /** The outside person who decides, when there is one. */
  outside: z.strictObject({ id: Id.nullable(), name: PersonName, domain: z.string().max(255) }).nullable(),
  /** The effect kept when it was sent; null for a draft (`specs.changeRequests.effect` works it out). */
  effect: ChangeEffect.nullable(),
  /** The steps of the rule it is decided by, with the approvals each has; empty for a draft. */
  steps: z.array(z.strictObject({ id: z.string().max(64), name: z.string().max(400).nullable(), state: z.enum(['done', 'open', 'waiting']), count: z.number().int().min(0), required: z.number().int().min(1) })).max(20),
  verdicts: z.array(ChangeRequestVerdict).max(100),
  /** Phases reopened for it, the oldest first. */
  reopens: z.array(z.strictObject({ specId: Id, slug: z.string().max(200), title: z.string().max(4000), phase: SpecPhaseSchema, by: Person, at: Timestamp, approvedAgain: z.boolean() })).max(200),
  doneBy: Person.nullable(),
  copiedFrom: z.strictObject({ number: z.number().int().min(1), key: z.string().max(20) }).nullable(),
})
export type ChangeRequest = z.infer<typeof ChangeRequest>

export const ChangeRequestDetail = z.strictObject({
  request: ChangeRequest,
  allowed: z.array(z.enum(CHANGE_REQUEST_ACTIONS)),
  /** SGN-8: whom the reader would decide it for now, when it is not their own turn. */
  standsInFor: UntilPerson.optional(),
  /** Of a sent request: the steps that cannot get their approvals from the people who are left. Somebody has to pass it on or take it back. */
  stuck: z.array(z.strictObject({ name: z.string().max(400).nullable(), people: z.number().int().min(0), required: z.number().int().min(1) })).min(1).max(20).optional(),
  /** What is missing before it can be sent; empty when nothing is. */
  missing: z.array(z.enum(CHANGE_REQUEST_NEEDS)),
  /** For someone who may send it: who would decide by the project's rule, and the outside people who could instead. */
  deciders: z
    .strictObject({
      steps: z.array(z.strictObject({ name: z.string().max(400).nullable(), required: z.number().int().min(1), people: z.array(PersonName).max(50), more: z.number().int().min(0) })).max(20),
      outside: z.array(z.strictObject({ id: Id, name: PersonName, domain: z.string().max(255) })).max(100),
    })
    .nullable(),
})
export type ChangeRequestDetail = z.infer<typeof ChangeRequestDetail>

export const ChangeRequestSettings = z.strictObject({
  /** After a frozen version, reopening an approved phase needs an accepted change request. */
  required: z.boolean(),
  /** The organisation's approval template whose rule decides; null: Standard, one Owner or Admin of the project. */
  templateId: Id.nullable(),
})
export type ChangeRequestSettings = z.infer<typeof ChangeRequestSettings>
/** `expected`: what the change was made from. When somebody changed it since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
export const SetChangeRequestSettingsBody = ChangeRequestSettings.extend({ expected: ChangeRequestSettings.optional() })
export type SetChangeRequestSettingsBody = z.infer<typeof SetChangeRequestSettingsBody>
export const DEFAULT_CHANGE_REQUEST_SETTINGS: ChangeRequestSettings = { required: false, templateId: null }

export const ChangeRequestQuarter = z.strictObject({
  /** `2027-Q1`: the quarter (UTC) the requests were sent in. */
  quarter: z.string().max(7),
  requests: z.number().int().min(0),
  effortDays: z.number().min(0),
  accepted: z.number().int().min(0),
  acceptedEffortDays: z.number().min(0),
  refused: z.number().int().min(0),
  postponed: z.number().int().min(0),
  /** What the accepted ones cost, by currency. */
  acceptedCost: z.array(ChangeCost).max(20),
  /** Urgent fixes recorded in the quarter, which needed no request. */
  urgentFixes: z.number().int().min(0),
})
export type ChangeRequestQuarter = z.infer<typeof ChangeRequestQuarter>

export const ChangeRequestUrgentFix = z.strictObject({ id: Id, text: z.string().max(1200), state: z.enum(['open', 'done', 'withdrawn']), recordedAt: Timestamp, dueOn: Day })
export type ChangeRequestUrgentFix = z.infer<typeof ChangeRequestUrgentFix>

export const ListChangeRequestsQuery = z.strictObject({
  state: z.enum([...CHANGE_REQUEST_STATES, 'all']).default('all'),
  /** Requests with all of these words in their title, who asked, why or what, in any order; or the request with this key or number (`CR-12`, `12`). `counts` are of these then. */
  q: z.string().trim().max(L.queryChars).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(L.page),
  cursor: z.string().min(1).max(200).optional(),
})
export type ListChangeRequestsQuery = z.input<typeof ListChangeRequestsQuery>

export const ChangeRequestList = z.strictObject({
  /** The newest first. */
  items: z.array(ChangeRequestSummary).max(L.page),
  nextCursor: z.string().min(1).max(200).nullable(),
  counts: z.strictObject({ draft: z.number().int().min(0), in_review: z.number().int().min(0), decided: z.number().int().min(0), done: z.number().int().min(0) }),
  /** The newest first; quarters without a request or an urgent fix are left out. */
  quarters: z.array(ChangeRequestQuarter).max(L.quarters),
  urgentFixes: z.array(ChangeRequestUrgentFix).max(L.urgentFixes),
  settings: ChangeRequestSettings.extend({ templateName: z.string().max(400).nullable() }),
  /** Whether the project has a frozen version: before one, the setting stops nothing. */
  hasFrozen: z.boolean(),
  mayCreate: z.boolean(),
  mayChangeSettings: z.boolean(),
})
export type ChangeRequestList = z.infer<typeof ChangeRequestList>

export const ChangePlacesQuery = z.strictObject({
  q: z.string().trim().max(200).optional(),
  /** This document alone, without its requirements. */
  documentId: Id.optional(),
})
export const ChangePlaceList = z.strictObject({
  requirements: z.array(FoundRequirement).max(L.foundPlaces),
  /** Documents whose title has the words, each with its pending suggestions counted. */
  documents: z.array(z.strictObject({ document: OpenPointDocument, suggestions: z.number().int().min(0) })).max(L.foundPlaces),
  isMore: z.boolean(),
})
export type ChangePlaceList = z.infer<typeof ChangePlaceList>

const PhaseChangeRequest = z.strictObject({ number: z.number().int().min(1), key: z.string().max(20), title: z.string().max(L.titleChars * 4) })

/** What reopening a phase of a spec rests on. */
export const PhaseChangeRequests = z.strictObject({
  /** A reopen needs one of these (the setting is on, and the spec is in a frozen version). */
  required: z.boolean(),
  /** The newest frozen version that holds the spec. */
  release: z.string().max(400).nullable(),
  requests: z.array(PhaseChangeRequest).max(100),
  /** Requests that name the phase and are not decided yet, so that nobody writes a second one for it. The newest first. */
  waiting: z.array(PhaseChangeRequest).max(10),
  urgentFixes: z.array(z.strictObject({ id: Id, text: z.string().max(1200) })).max(100),
  /** Whether the reader may write a request here. */
  mayCreate: z.boolean(),
})
export type PhaseChangeRequests = z.infer<typeof PhaseChangeRequests>

// ---- for an outside person ----

/**
 * What the outside person who decides sees: the request's words, its cost and its effect. Titles, and what changes in a
 * document, only of those they were given; the rest is numbers (`hiddenChanges`, `hiddenDocuments`, `effect.totals`).
 */
export const GuestChangeRequest = z.strictObject({
  id: Id,
  key: z.string().max(20),
  projectName: z.string().max(400),
  title: z.string().max(L.titleChars * 4),
  state: z.enum(['in_review', 'decided', 'done']),
  decision: z.enum(CHANGE_REQUEST_DECISIONS).nullable(),
  sentAt: Timestamp,
  askedBy: z.string().max(L.askedByChars * 4).nullable(),
  why: z.string().max(L.whyChars * 4).nullable(),
  what: z.string().max(L.whatChars * 4).nullable(),
  effortDays: z.number().min(0).nullable(),
  cost: ChangeCost.nullable(),
  newDate: Day.nullable(),
  dateStays: z.boolean(),
  risk: z.string().max(L.riskChars * 4).nullable(),
  releaseName: z.string().max(400).nullable(),
  /** What changes in the documents they may see: the places with a word on how, and the suggestions the request takes over. */
  places: ChangeRequest.shape.places,
  suggestions: ChangeRequest.shape.suggestions,
  /** Such places and suggestions in documents they were not given. */
  hiddenChanges: z.number().int().min(0),
  /** The touched documents they may see, with the requirements that change. */
  documents: ChangeEffect.shape.documents,
  /** Touched documents they were not given. */
  hiddenDocuments: z.number().int().min(0),
  totals: ChangeEffect.shape.totals,
  version: z.number().int().min(1),
  verdict: z.strictObject({ decision: z.enum(CHANGE_REQUEST_DECISIONS), reason: z.string().max(L.reasonChars * 4), at: Timestamp }).nullable(),
  /** RPL-9: the system of its project was switched off, so nobody decides it; it is read as before. */
  readOnly: z.literal(true).optional(),
})
export type GuestChangeRequest = z.infer<typeof GuestChangeRequest>
export const GuestChangeRequestList = z.strictObject({
  items: z.array(GuestChangeRequest.pick({ id: true, key: true, projectName: true, title: true, state: true, decision: true, sentAt: true, readOnly: true })).max(200),
})
export type GuestChangeRequestList = z.infer<typeof GuestChangeRequestList>

// ---- routes ----

const session = { auth: 'session', scope: 'org' } as const
const PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId' as const
const ONE = `${PROJECT}/change-requests/:number` as const
const GUEST = '/api/v1/orgs/:orgId/guest/change-requests' as const
const OrgParams = z.strictObject({ orgId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const RequestParams = z.strictObject({ orgId: Id, projectId: Id, number: z.coerce.number().int().min(1).max(999_999_999) })
const GuestParams = z.strictObject({ orgId: Id, requestId: Id })
const PhaseParams = z.strictObject({ orgId: Id, specId: Id, phase: SpecPhaseSchema })
const one = { params: RequestParams, response: ChangeRequestDetail, ...session } as const

export const SPECS_CHANGE_REQUEST_ROUTES = {
  'specs.changeRequests.list': defineRoute({ id: 'specs.changeRequests.list', method: 'GET', path: `${PROJECT}/change-requests`, params: ProjectParams, query: ListChangeRequestsQuery, response: ChangeRequestList, ...session }),
  'specs.changeRequests.create': defineRoute({ id: 'specs.changeRequests.create', method: 'POST', path: `${PROJECT}/change-requests`, params: ProjectParams, body: CreateChangeRequestBody, response: ChangeRequestDetail, status: 201, idempotency: 'supported', ...session }),
  'specs.changeRequests.get': defineRoute({ id: 'specs.changeRequests.get', method: 'GET', path: ONE, ...one }),
  'specs.changeRequests.update': defineRoute({ id: 'specs.changeRequests.update', method: 'PATCH', path: ONE, body: UpdateChangeRequestBody, ...one }),
  'specs.changeRequests.delete': defineRoute({ id: 'specs.changeRequests.delete', method: 'DELETE', path: ONE, params: RequestParams, response: z.undefined(), status: 204, ...session }),
  'specs.changeRequests.effect': defineRoute({ id: 'specs.changeRequests.effect', method: 'GET', path: `${ONE}/effect`, params: RequestParams, response: ChangeEffectNow, ...session }),
  'specs.changeRequests.send': defineRoute({ id: 'specs.changeRequests.send', method: 'POST', path: `${ONE}/send`, body: SendChangeRequestBody, ...one }),
  'specs.changeRequests.takeBack': defineRoute({ id: 'specs.changeRequests.takeBack', method: 'POST', path: `${ONE}/take-back`, body: TakeBackChangeRequestBody, ...one }),
  'specs.changeRequests.decide': defineRoute({ id: 'specs.changeRequests.decide', method: 'POST', path: `${ONE}/decisions`, body: DecideChangeRequestBody, ...one }),
  'specs.changeRequests.finish': defineRoute({ id: 'specs.changeRequests.finish', method: 'POST', path: `${ONE}/done`, ...one }),
  'specs.changeRequests.copy': defineRoute({ id: 'specs.changeRequests.copy', method: 'POST', path: `${ONE}/copies`, ...one, status: 201, idempotency: 'supported' }),
  'specs.changeRequests.export': defineRoute({ id: 'specs.changeRequests.export', method: 'GET', path: `${PROJECT}/change-requests.csv`, params: ProjectParams, query: SpreadsheetQuery, response: { kind: 'stream', contentTypes: ['text/csv'] }, ...session }),
  'specs.changeRequests.places': defineRoute({ id: 'specs.changeRequests.places', method: 'GET', path: `${PROJECT}/change-request-places`, params: ProjectParams, query: ChangePlacesQuery, response: ChangePlaceList, ...session }),
  'specs.changeRequests.settings': defineRoute({ id: 'specs.changeRequests.settings', method: 'PUT', path: `${PROJECT}/change-request-settings`, params: ProjectParams, body: SetChangeRequestSettingsBody, response: ChangeRequestSettings, ...session }),
  'specs.changeRequests.ofPhase': defineRoute({ id: 'specs.changeRequests.ofPhase', method: 'GET', path: '/api/v1/orgs/:orgId/specs/:specId/phases/:phase/change-requests', params: PhaseParams, response: PhaseChangeRequests, ...session }),
  'guest.changeRequests.list': defineRoute({ id: 'guest.changeRequests.list', method: 'GET', path: GUEST, params: OrgParams, response: GuestChangeRequestList, ...session }),
  'guest.changeRequests.get': defineRoute({ id: 'guest.changeRequests.get', method: 'GET', path: `${GUEST}/:requestId`, params: GuestParams, response: GuestChangeRequest, ...session }),
  'guest.changeRequests.decide': defineRoute({ id: 'guest.changeRequests.decide', method: 'POST', path: `${GUEST}/:requestId/decisions`, params: GuestParams, body: DecideChangeRequestBody, response: GuestChangeRequest, ...session, idempotency: 'supported' }),
} as const
