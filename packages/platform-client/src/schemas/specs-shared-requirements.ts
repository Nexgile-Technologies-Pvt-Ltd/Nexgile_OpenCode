/**
 * SGN-6 (#1080): one requirement that several projects use (docs/specs/shared-requirements.md).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/shared-requirements                      specs.shared.list       specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/shared-requirements/:sharedId            specs.shared.get        the same
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/shared-requirements                      specs.shared.publish    specs.project.manage (201)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/shared-requirements/:sharedId/withdraw   specs.shared.withdraw   the same
 * GET    /api/v1/orgs/:orgId/documents/:documentId/shared-requirements                         specs.shared.available  specs.document.suggest
 * POST   /api/v1/orgs/:orgId/documents/:documentId/shared-requirements                         specs.shared.insert     the same (201)
 * POST   /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/shared-answer             specs.shared.answer     by the answer, see `SHARED_ANSWERS`
 *
 * - **Shared.** A requirement of a project is published for the other projects of the organisation as version 1. What its
 *   document says later stays there until somebody publishes the next version.
 * - **Used.** Whoever may open that project puts it into a requirements document of another one: its text with an ID of
 *   that document, and a source of the kind `shared` that names the project, the requirement and the version. The text is
 *   that document's own from then on: who cannot open the publishing project reads it all the same.
 * - **A newer version** changes no text. Each place of use becomes one of the sources to check, with a prepared
 *   suggestion. It is taken over by accepting that, or by saying that the text says it already (`specs.sources.confirm`).
 * - **Different on purpose**: with a reason, which the publishing project reads. The next version asks again.
 * - **Withdrawn**: each place is asked whether it keeps the requirement (`specs.sources.confirm`) or drops it.
 *
 * Projects that use it and that the reader may not open are counted, never named. While the kill switch
 * `specs.shared_requirements` is off, what is published can be read and nothing changes.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { AcceptRestricted } from './specs-restricted.ts'

export const SHARED_REQUIREMENT_LIMITS = {
  /** The whole text of one, with its heading (`SHARED_REQUIREMENT_MAX_CHARS` of `@nexgile/spec-model`). */
  textChars: 20_000,
  titleChars: 1_000,
  idChars: 200,
  /** What is new in a version, and why it was withdrawn. */
  noteChars: 500,
  /** Why a place is different on purpose. */
  reasonChars: 500,
  /** Of one project (422 `limit_reached`, `shared_requirements`), the withdrawn ones included. */
  perProject: 200,
  /** Of one requirement (422 `limit_reached`, `shared_requirement_versions`), and how many an answer lists, the newest first. */
  versions: 200,
  versionsListed: 50,
  /** Places that use one (422 `limit_reached`, `shared_requirement_places`), and how many an answer lists. */
  places: 500,
  placesListed: 200,
  /** How many can be chosen from in one answer. */
  available: 50,
  queryChars: 200,
  /** Pieces of text that an answer shows of what changed, and the characters of each side of one. */
  changes: 20,
  changeChars: 3_000,
} as const
const L = SHARED_REQUIREMENT_LIMITS

const words = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
const Count = z.number().int().min(0)
const Version = z.number().int().min(1).max(1_000_000)
const Person = z.strictObject({ id: Id, name: z.string().nullable() })
const RequirementId = z.string().min(1).max(L.idChars)

/** A project as others name it. `id` is null for a reader who may not open it, and once it is gone. */
export const SharedProject = z.strictObject({ id: Id.nullable(), key: z.string().max(20), name: z.string().max(200) })
export type SharedProject = z.infer<typeof SharedProject>

/** Lines that changed between two texts of a requirement; `was` or `now` is empty where lines came or went. */
export const SharedTextChange = z.strictObject({ was: z.string().max(L.changeChars), now: z.string().max(L.changeChars) })
export type SharedTextChange = z.infer<typeof SharedTextChange>
const Changes = z.array(SharedTextChange).max(L.changes)

/**
 * A place of use. `same`: it has the newest version. `changed`: a newer one is there and nobody decided. `different`: it
 * stays as it is on purpose, for the version `decidedFor`. `withdrawn`: nobody decided whether it stays. `kept`: it stays.
 */
export const SHARED_USE_STATES = ['same', 'changed', 'different', 'withdrawn', 'kept'] as const
export type SharedUseState = (typeof SHARED_USE_STATES)[number]

/** Why a place is different on purpose. */
export const SharedDifference = z.strictObject({ reason: z.string().max(L.reasonChars), at: Timestamp, by: z.string().max(200).nullable() })
export type SharedDifference = z.infer<typeof SharedDifference>

/** What a source of the kind `shared` says of the requirement it came from, for everyone with a role on the project that uses it. */
export const RequirementSourceShared = z.strictObject({
  /** Null once the project that published it is gone, and of an imported one. */
  sharedId: Id.nullable(),
  project: SharedProject,
  /** What it was called there, in the version that is used. */
  requirementId: RequirementId,
  title: z.string().max(L.titleChars),
  version: Version,
  state: z.enum(SHARED_USE_STATES),
  /** The newer version, while one is there: also of a place that is different on purpose. */
  now: z.strictObject({ version: Version, note: z.string().max(L.noteChars).nullable(), changes: Changes }).nullable(),
  /** Since when it is one to check; also what `specs.sources.confirm` and `specs.shared.answer` are told. */
  changedAt: Timestamp.nullable(),
  /** Of a place that is different on purpose, or was before the newest version. */
  different: SharedDifference.nullable(),
  /** Why it was withdrawn. */
  withdrawnNote: z.string().max(L.noteChars).nullable(),
  /** The suggestion that waits in the document for this place. */
  suggestionId: Id.nullable(),
})
export type RequirementSourceShared = z.infer<typeof RequirementSourceShared>

/** How the places that use a requirement stand. `open` are `changed` and `withdrawn`. The hidden ones are among them. */
export const SharedCounts = z.strictObject({ places: Count, projects: Count, takenOver: Count, open: Count, different: Count, kept: Count })
export type SharedCounts = z.infer<typeof SharedCounts>

/** The requirement in its own document beside the last version. `gone`: the document or the requirement is not there. */
export const SHARED_DRAFT_STATES = ['same', 'changed', 'unfit', 'gone'] as const
/** Why a requirement cannot be published (422 `requirement_not_shareable`, `details.problem`). */
export const SHARING_PROBLEMS = ['not_found', 'repeated', 'too_long', 'not_only_text', 'not_requirements'] as const
export type SharingProblemName = (typeof SHARING_PROBLEMS)[number]

export const SharedDraft = z.strictObject({
  state: z.enum(SHARED_DRAFT_STATES),
  /** Of an `unfit` one. */
  problem: z.enum(SHARING_PROBLEMS).nullable(),
  /** What the next version would change. */
  changes: Changes,
  /** Names the text that `changes` were made of: `specs.shared.publish` publishes that one or none. */
  digest: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
})
export type SharedDraft = z.infer<typeof SharedDraft>

export const SharedRequirement = z.strictObject({
  id: Id,
  projectId: Id,
  /** Where it stands; null once the document is deleted for good. */
  documentId: Id.nullable(),
  specSlug: z.string().max(200).nullable(),
  specTitle: z.string().max(4000).nullable(),
  /** The place in the document now, for a link. */
  anchor: z.string().max(L.idChars),
  /** As of the last version. */
  requirementId: RequirementId,
  title: z.string().max(L.titleChars),
  version: Version,
  publishedAt: Timestamp,
  publishedBy: Person.nullable(),
  withdrawn: z.strictObject({ at: Timestamp, by: Person.nullable(), note: z.string().max(L.noteChars).nullable() }).nullable(),
  draft: SharedDraft,
  counts: SharedCounts,
})
export type SharedRequirement = z.infer<typeof SharedRequirement>

export const SharedRequirements = z.strictObject({
  /** The kill switch `specs.shared_requirements`. */
  enabled: z.boolean(),
  /** Whether the reader may publish and withdraw here. */
  mayPublish: z.boolean(),
  items: z.array(SharedRequirement).max(L.perProject),
})
export type SharedRequirements = z.infer<typeof SharedRequirements>

/** A place that uses the requirement, in a project the reader may open. */
export const SharedUse = z.strictObject({
  project: SharedProject,
  documentId: Id,
  specSlug: z.string().max(200).nullable(),
  specTitle: z.string().max(4000).nullable(),
  anchor: z.string().max(L.idChars),
  title: z.string().max(L.titleChars),
  version: Version,
  state: z.enum(SHARED_USE_STATES),
  changedAt: Timestamp.nullable(),
  different: SharedDifference.nullable(),
  /** A suggestion waits in the document. */
  suggested: z.boolean(),
})
export type SharedUse = z.infer<typeof SharedUse>

export const SharedVersion = z.strictObject({
  version: Version,
  requirementId: RequirementId,
  title: z.string().max(L.titleChars),
  note: z.string().max(L.noteChars).nullable(),
  publishedAt: Timestamp,
  publishedBy: Person.nullable(),
  /** Against the version before; empty for the first. */
  changes: Changes,
})
export type SharedVersion = z.infer<typeof SharedVersion>

export const SharedRequirementDetail = z.strictObject({
  enabled: z.boolean(),
  mayPublish: z.boolean(),
  requirement: SharedRequirement,
  /** The text of the last version. */
  text: z.string().max(L.textChars + 1),
  versions: z.array(SharedVersion).max(L.versionsListed),
  /** Those that wait for a decision first, then by project. */
  uses: z.array(SharedUse).max(L.placesListed),
  /** Of the places in projects the reader may not open, only how many. */
  hidden: z.strictObject({ places: Count, projects: Count }),
})
export type SharedRequirementDetail = z.infer<typeof SharedRequirementDetail>

export const PublishSharedRequirementBody = z.strictObject({
  /** TRC-9: the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
  acceptRestricted: AcceptRestricted,
  documentId: Id,
  /** The requirement as the document writes it: `3`, `REQ-SEC-003`. One that is shared already gets its next version. */
  requirementId: z.string().trim().min(1).max(L.idChars),
  /** What is new, for the projects that use it. */
  note: words(L.noteChars).optional(),
  /** `draft.digest`: refused (409 `conflict`, `reason: "changed_again"`) when the document says something else by now. */
  digest: z.string().regex(/^[0-9a-f]{64}$/).optional(),
})
export type PublishSharedRequirementBody = z.infer<typeof PublishSharedRequirementBody>

export const WithdrawSharedRequirementBody = z.strictObject({ note: words(L.noteChars).optional() })
export type WithdrawSharedRequirementBody = z.infer<typeof WithdrawSharedRequirementBody>

/** A requirement that can be put into a document. */
export const AvailableSharedRequirement = z.strictObject({
  id: Id,
  project: SharedProject,
  requirementId: RequirementId,
  title: z.string().max(L.titleChars),
  version: Version,
  publishedAt: Timestamp,
  text: z.string().max(L.textChars + 1),
  /** Where the document uses it already. */
  usedAt: z.string().max(L.idChars).nullable(),
})
export type AvailableSharedRequirement = z.infer<typeof AvailableSharedRequirement>

export const AvailableSharedRequirements = z.strictObject({
  enabled: z.boolean(),
  items: z.array(AvailableSharedRequirement).max(L.available),
  /** How many there are in all for the words asked for. */
  total: Count,
})
export type AvailableSharedRequirements = z.infer<typeof AvailableSharedRequirements>

export const InsertSharedRequirementBody = z.strictObject({
  sharedId: Id,
  /** The version whose text the person read; refused (409 `conflict`, `reason: "changed_again"`) when there is a newer one. */
  version: Version,
  /** Wait as a suggestion, also for somebody who may edit the document. */
  asSuggestion: z.boolean().optional(),
})
export type InsertSharedRequirementBody = z.infer<typeof InsertSharedRequirementBody>

export const InsertedSharedRequirement = z.strictObject({
  /** The ID it has in the document. */
  requirementId: RequirementId,
  suggestionId: Id,
  /** Whether it is in the text: the person edits the document, and did not ask for a suggestion. Otherwise it waits as one of theirs. */
  accepted: z.boolean(),
})
export type InsertedSharedRequirement = z.infer<typeof InsertedSharedRequirement>

/**
 * What a person says of a place of use. `suggest`: the words of the newest version, as their suggestion; `remove`: that the
 * requirement goes, as their suggestion (both: `specs.document.suggest`). `different`: it stays as it is, with a reason (who
 * may confirm a source: `specs.document.edit`, or who could edit the document were it not approved); refused (409 `conflict`,
 * `reason: "said_already"`) once somebody else gave a reason for this version. Each of the three is refused with
 * `reason: "settled_already"` once somebody said of this change that the text stays as it is.
 */
export const SHARED_ANSWERS = ['suggest', 'remove', 'different'] as const
export type SharedAnswer = (typeof SHARED_ANSWERS)[number]

export const AnswerSharedRequirementBody = z
  .strictObject({
    answer: z.enum(SHARED_ANSWERS),
    /** `shared.changedAt` as the person saw it; refused (409 `conflict`, `reason: "changed_again"`) when it is another by now. */
    changedAt: Timestamp.nullable(),
    reason: words(L.reasonChars).optional(),
  })
  .refine((b) => (b.answer === 'different') === (b.reason !== undefined), { path: ['reason'], message: 'with the answer `different`, and only with it' })
export type AnswerSharedRequirementBody = z.infer<typeof AnswerSharedRequirementBody>

export const AnsweredSharedRequirement = z.strictObject({ sourceId: Id, state: z.enum(SHARED_USE_STATES), suggestionId: Id.nullable() })
export type AnsweredSharedRequirement = z.infer<typeof AnsweredSharedRequirement>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const OF_PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId/shared-requirements'
const OF_DOCUMENT = '/api/v1/orgs/:orgId/documents/:documentId'

export const SPECS_SHARED_REQUIREMENT_ROUTES = {
  'specs.shared.list': defineRoute({ id: 'specs.shared.list', method: 'GET', path: OF_PROJECT, params: ProjectParams, response: SharedRequirements, auth: 'session', scope: 'org' }),
  'specs.shared.get': defineRoute({
    id: 'specs.shared.get',
    method: 'GET',
    path: `${OF_PROJECT}/:sharedId`,
    params: ProjectParams.extend({ sharedId: Id }),
    response: SharedRequirementDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.shared.publish': defineRoute({
    id: 'specs.shared.publish',
    method: 'POST',
    path: OF_PROJECT,
    params: ProjectParams,
    body: PublishSharedRequirementBody,
    response: SharedRequirement,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.shared.withdraw': defineRoute({
    id: 'specs.shared.withdraw',
    method: 'POST',
    path: `${OF_PROJECT}/:sharedId/withdraw`,
    params: ProjectParams.extend({ sharedId: Id }),
    body: WithdrawSharedRequirementBody,
    response: SharedRequirement,
    auth: 'session',
    scope: 'org',
  }),
  'specs.shared.available': defineRoute({
    id: 'specs.shared.available',
    method: 'GET',
    path: `${OF_DOCUMENT}/shared-requirements`,
    params: DocumentParams,
    query: z.strictObject({ query: z.string().trim().max(L.queryChars).optional() }),
    response: AvailableSharedRequirements,
    auth: 'session',
    scope: 'org',
  }),
  'specs.shared.insert': defineRoute({
    id: 'specs.shared.insert',
    method: 'POST',
    path: `${OF_DOCUMENT}/shared-requirements`,
    params: DocumentParams,
    body: InsertSharedRequirementBody,
    response: InsertedSharedRequirement,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.shared.answer': defineRoute({
    id: 'specs.shared.answer',
    method: 'POST',
    path: `${OF_DOCUMENT}/sources/:sourceId/shared-answer`,
    params: DocumentParams.extend({ sourceId: Id }),
    body: AnswerSharedRequirementBody,
    response: AnsweredSharedRequirement,
    auth: 'session',
    scope: 'org',
  }),
} as const
