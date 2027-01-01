/**
 * SOU-3: a value, a name or a rule that changed, and every other place of the project that still has the old one
 * (docs/specs/value-changes.md; service: `apps/platform-api/src/specs/value-changes`). Below
 * `/orgs/:orgId/spec-projects/:projectId/value-changes`:
 *
 * GET    /                      specs.valueChanges.list    specs.document.read: what changed, the newest first; with `documentId` on that page
 * GET    /:changeId             specs.valueChanges.get     specs.document.read: one with its places
 * POST   /:changeId/change      specs.valueChanges.change  specs.document.suggest: writes the new one into the places that are named
 * POST   /:changeId/flag        specs.valueChanges.flag    specs.document.comment: leaves them, each with a comment that says what it contradicts
 * POST   /:changeId/other       specs.valueChanges.other   specs.document.suggest: they mean something else
 * POST   /:changeId/back        specs.valueChanges.back    specs.document.suggest: everything that was written goes back
 * POST   /:changeId/item        specs.valueChanges.item    specs.workItem.write: makes the work item for the code (201)
 *
 * 409 `conflict` has `details.reason`: `change_state` (a job writes, or it is over), `nothing_to_change`, `item_exists`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const VALUE_CHANGE_LIMITS = {
  /** Places of one change that are kept; the others are counted. */
  places: 500,
  /** Changes that a list has. */
  listed: 20,
  /** Days that one that is over stays in the list of its page. */
  days: 7,
  /** Lines of code that a work item names. */
  codeLines: 20,
} as const
const L = VALUE_CHANGE_LIMITS

export const VALUE_CHANGE_KINDS = ['value', 'name', 'rule'] as const
export type ValueChangeKind = (typeof VALUE_CHANGE_KINDS)[number]
export const VALUE_CHANGE_HOWS = ['typed', 'suggestion', 'meeting', 'flag'] as const
export type ValueChangeHow = (typeof VALUE_CHANGE_HOWS)[number]
export const VALUE_CHANGE_STATES = ['open', 'changing', 'going_back', 'changed', 'back', 'flagged', 'over'] as const
export type ValueChangeState = (typeof VALUE_CHANGE_STATES)[number]
/** `waiting`, `asked`: an agent says which places mean the same. `silent`: none did. */
export const VALUE_CHANGE_MEANINGS = ['waiting', 'asked', 'said', 'silent'] as const
export type ValueChangeMeaning = (typeof VALUE_CHANGE_MEANINGS)[number]
export const VALUE_PLACES_FOUND_ON = ['page', 'title', 'test', 'data', 'item', 'term', 'comment', 'drawing', 'code', 'release', 'file'] as const
export type ValuePlaceFoundOn = (typeof VALUE_PLACES_FOUND_ON)[number]
/** Where the program writes the new value. In the others a person does: the data of a test and a drawing are made again, and code is changed by whoever builds. */
export const VALUE_PLACES_WRITTEN_ON = ['page', 'title', 'test', 'item', 'term', 'comment'] as const satisfies readonly ValuePlaceFoundOn[]
export const VALUE_PLACE_MEANS = ['waiting', 'same', 'other', 'unsure'] as const
export type ValuePlaceMeans = (typeof VALUE_PLACE_MEANS)[number]
/** Why a place is never changed. `file`: a file of Knowledge says what somebody wrote then. */
export const VALUE_PLACE_STAYS = ['finished', 'approved', 'signed', 'released', 'file'] as const
export type ValuePlaceStays = (typeof VALUE_PLACE_STAYS)[number]
export const VALUE_PLACE_STATES = [
  'open',
  'changed',
  /** The new value waits there as a suggestion. */
  'suggested',
  /** A comment there says that it contradicts what was decided. */
  'flagged',
  'left',
  /** Somebody wrote something else since: going back left it as it is. */
  'kept',
] as const
export type ValuePlaceState = (typeof VALUE_PLACE_STATES)[number]
/** Why a place is as it was. `in_the_way`: a suggestion waits on its words. `declined`: somebody rejected the suggestion, or resolved the comment without the new words. */
export const VALUE_PLACE_REASONS = ['changed_meanwhile', 'gone', 'in_the_way', 'approved', 'finished', 'no_right', 'refused', 'declined'] as const
export type ValuePlaceReason = (typeof VALUE_PLACE_REASONS)[number]
export const VALUE_CHANGE_ACTIONS = ['change', 'flag', 'other', 'back', 'item'] as const
export type ValueChangeAction = (typeof VALUE_CHANGE_ACTIONS)[number]

const Count = z.int().min(0)
const Person = z.object({ id: Id, name: z.string() }).nullable()

export const ValueChangePlace = z.object({
  id: Id,
  foundOn: z.enum(VALUE_PLACES_FOUND_ON),
  /** Of a page: `feature`, `requirements`, `design`, `product` and so on. */
  pageKind: z.string().nullable(),
  /** The page or the change that it belongs to, the test case, the work item, the term; of the code its repository. */
  name: z.string(),
  /** The number of the criterion or requirement, and the heading above it. */
  ref: z.string().nullable(),
  heading: z.string().nullable(),
  documentId: Id.nullable(),
  /** What the address of its page is made of. */
  page: z.object({ kind: z.string(), name: z.string().nullable(), specSlug: z.string().nullable() }).nullable(),
  /** The test case, the set of test data, the work item, the term, the comment, the drawing, the release or the file of Knowledge. */
  objectId: Id.nullable(),
  /** `TC-12`, `INV-31`. */
  objectKey: z.string().nullable(),
  /** Which text of a test case or a work item: `title`, `steps.2.expected`, `acceptance.0`. Of a page `code` for a line in a block of code. Of a file the passage, by which its page opens there. */
  field: z.string().nullable(),
  path: z.string().nullable(),
  line: z.int().min(1).nullable(),
  sentence: z.string(),
  /** Where the old value stands in the sentence, in UTF-16 code units. */
  at: Count,
  written: z.string(),
  /** What stands there with the new one; null when only a person can say it. */
  nowText: z.string().nullable(),
  /** A value just beside the old one, such as the 4,999.99 of a test: what stands there then is another value than the new one, too. */
  isNear: z.boolean(),
  /** It does not have the old value, but one between it and the new one: an example that was chosen beside the limit and no longer fits. */
  isExample: z.boolean(),
  means: z.enum(VALUE_PLACE_MEANS),
  why: z.string().nullable(),
  judgedBy: z.enum(['agent', 'person']).nullable(),
  stays: z.enum(VALUE_PLACE_STAYS).nullable(),
  /** The program can write the new value there. */
  isWritable: z.boolean(),
  /** What pressing "Change" does for this person: writes, suggests, or leaves a flag for somebody who may. Null: nothing. */
  way: z.enum(['change', 'suggest', 'flag']).nullable(),
  state: z.enum(VALUE_PLACE_STATES),
  reason: z.enum(VALUE_PLACE_REASONS).nullable(),
  suggestionId: Id.nullable(),
  flagId: Id.nullable(),
})
export type ValueChangePlace = z.output<typeof ValueChangePlace>

const Counts = z.object({
  /** Every place that was found, but the ones this person may not open. */
  places: Count,
  /** Those that wait for a person: they mean the same, or nobody knows yet. On an approved page a flag can be left. */
  open: Count,
  /** Of the open ones those that mean the same. */
  same: Count,
  changed: Count,
  suggested: Count,
  flagged: Count,
  /** Lines of code that still have it and are nobody's work yet, for who may make the work item. */
  code: Count,
})
export const ValueChangeSummary = z.object({
  id: Id,
  kind: z.enum(VALUE_CHANGE_KINDS),
  was: z.string(),
  /** Null: the rule is gone. Of a rule that says something else since it was decided, its new words; the same as `was`: it is new, and other places say something else. */
  now: z.string().nullable(),
  state: z.enum(VALUE_CHANGE_STATES),
  documentId: Id,
  documentTitle: z.string(),
  /** The sentences in which it changed. */
  origins: z.array(z.object({ documentId: Id, ref: z.string().nullable(), was: z.string(), now: z.string().nullable() })),
  how: z.enum(VALUE_CHANGE_HOWS),
  decidedBy: Person,
  decidedAt: Timestamp,
  /** The meeting that decided it, for who may read it. */
  meeting: z.object({ fileId: Id, name: z.string(), day: z.string().nullable(), second: Count.nullable() }).nullable(),
  createdAt: Timestamp,
  counts: Counts,
})
export type ValueChangeSummary = z.output<typeof ValueChangeSummary>

export const ValueChange = ValueChangeSummary.extend({
  meaning: z.enum(VALUE_CHANGE_MEANINGS),
  /** Why no agent said it, a code: `agent_not_ready`, `cost_limit`, `no_verdict`. */
  meaningError: z.string().nullable(),
  /** The code was looked through, too. */
  isWhole: z.boolean(),
  places: z.array(ValueChangePlace),
  /** Places on pages that this person may not open, and those beyond the most that are kept. */
  hidden: Count,
  more: Count,
  /** The work item for the code: what it would say, or the one that was made. Null: the code does not have the old value. */
  item: z.object({ title: z.string(), lines: z.array(z.object({ repository: z.string(), path: z.string(), line: z.int().min(1), text: z.string() })), itemId: Id.nullable(), itemKey: z.string().nullable() }).nullable(),
  error: z.string().nullable(),
  putAt: Timestamp.nullable(),
  putBy: Person,
  backAt: Timestamp.nullable(),
  backBy: Person,
  /** Null for who may not start agents. */
  costUsd: z.number().min(0).nullable(),
  allowed: z.array(z.enum(VALUE_CHANGE_ACTIONS)),
})
export type ValueChange = z.output<typeof ValueChange>
export const ValueChanges = z.object({
  changes: z.array(ValueChangeSummary),
  /** So many more wait for a decision: they come when those before them are decided. */
  more: z.number().int().min(1).optional(),
})
export type ValueChanges = z.output<typeof ValueChanges>

export const ListValueChangesQuery = z.strictObject({ documentId: Id.optional() })
export type ListValueChangesQuery = z.input<typeof ListValueChangesQuery>
export const ValueChangePlacesBody = z.strictObject({ placeIds: z.array(Id).min(1).max(L.places) })
export type ValueChangePlacesBody = z.input<typeof ValueChangePlacesBody>

export const VALUE_CHANGE_REFUSALS = ['change_state', 'nothing_to_change', 'item_exists'] as const
export type ValueChangeRefusal = (typeof VALUE_CHANGE_REFUSALS)[number]
/** What `specs.value_change.changed` says happened. */
export const VALUE_CHANGE_EVENTS = ['found', 'judged', 'changing', 'changed', 'flagged', 'decided', 'going_back', 'back', 'over', 'item_made'] as const
export type ValueChangeEvent = (typeof VALUE_CHANGE_EVENTS)[number]

const CHANGES = '/api/v1/orgs/:orgId/spec-projects/:projectId/value-changes'
const CHANGE = `${CHANGES}/:changeId`
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ChangeParams = z.strictObject({ orgId: Id, projectId: Id, changeId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_VALUE_CHANGE_ROUTES = {
  'specs.valueChanges.list': defineRoute({ id: 'specs.valueChanges.list', method: 'GET', path: CHANGES, params: ProjectParams, query: ListValueChangesQuery, response: ValueChanges, ...session }),
  'specs.valueChanges.get': defineRoute({ id: 'specs.valueChanges.get', method: 'GET', path: CHANGE, params: ChangeParams, response: ValueChange, ...session }),
  'specs.valueChanges.change': defineRoute({ id: 'specs.valueChanges.change', method: 'POST', path: `${CHANGE}/change`, params: ChangeParams, body: ValueChangePlacesBody, response: ValueChange, ...session }),
  'specs.valueChanges.flag': defineRoute({ id: 'specs.valueChanges.flag', method: 'POST', path: `${CHANGE}/flag`, params: ChangeParams, body: ValueChangePlacesBody, response: ValueChange, ...session }),
  'specs.valueChanges.other': defineRoute({ id: 'specs.valueChanges.other', method: 'POST', path: `${CHANGE}/other`, params: ChangeParams, body: ValueChangePlacesBody, response: ValueChange, ...session }),
  'specs.valueChanges.back': defineRoute({ id: 'specs.valueChanges.back', method: 'POST', path: `${CHANGE}/back`, params: ChangeParams, response: ValueChange, ...session }),
  'specs.valueChanges.item': defineRoute({ id: 'specs.valueChanges.item', method: 'POST', path: `${CHANGE}/item`, params: ChangeParams, response: ValueChange, status: 201, idempotency: 'supported', ...session }),
} as const
