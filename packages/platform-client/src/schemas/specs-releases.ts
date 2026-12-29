/**
 * Releases: a whole project frozen as one version (SCP-4, docs/specs/releases.md).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/releases           specs.releases.list       releases.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/releases           specs.releases.create     releases.write (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/releases/check     specs.releases.check      releases.write
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/release-policy     specs.releases.setPolicy  releases.write
 * GET    /api/v1/orgs/:orgId/spec-releases/:releaseId                    specs.releases.get        releases.read
 * PATCH  /api/v1/orgs/:orgId/spec-releases/:releaseId                    specs.releases.update     releases.write
 * POST   /api/v1/orgs/:orgId/spec-releases/:releaseId/freeze             specs.releases.freeze     releases.write
 * DELETE /api/v1/orgs/:orgId/spec-releases/:releaseId                    specs.releases.delete     releases.delete
 *
 * What a frozen release holds (all `releases.read`; 409 `release_not_frozen` for a planned one):
 *
 * GET    /api/v1/orgs/:orgId/spec-releases/:releaseId/contents               specs.releases.contents
 * GET    /api/v1/orgs/:orgId/spec-releases/:releaseId/documents/:documentId  specs.releases.document
 * GET    /api/v1/orgs/:orgId/spec-releases/:releaseId/states                 specs.releases.states
 * GET    /api/v1/orgs/:orgId/spec-releases/:releaseId/compare                specs.releases.compare
 * GET    /api/v1/orgs/:orgId/spec-releases/:releaseId/compare/:documentId    specs.releases.compareDocument
 * GET    /api/v1/orgs/:orgId/spec-releases/:releaseId/export.zip             specs.releases.export (a signed-in person's)
 *
 * Every role of the project reads (`releases.read`); Owners and Admins plan, freeze and set what stops a freeze
 * (`releases.write`); only an Owner deletes (`releases.delete`). API tokens and OAuth clients with `specs:read` read;
 * changing is a signed-in person's.
 *
 * A release is `planned` (its name, date, note, scope and code can change) or `frozen` (nothing of it changes, 409
 * `release_frozen`). Freezing names, for every document in its scope, the version it held in one moment, and keeps the
 * states beside the text as a compact record (`ReleaseCounts` says how much). A held version is never removed by any
 * cleaning, and a deleted document stays readable in the release for as long as the release is there.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, SpreadsheetQuery, Timestamp } from './common.ts'
import { DOCX_CONTENT_TYPE } from './specs-document-files.ts'
import { ControlCounts } from './specs-controls.ts'
import { DEMAND_LIMITS } from './specs-demands.ts'
import { SPEC_ZIP_MEDIA_TYPE } from './specs-repo.ts'
import { StandingInFor } from './specs-approvals.ts'
import { RequirementDecision, SCOPE_LIMITS } from './specs-scope.ts'
import { ApprovalSignature } from './specs-signature-parts.ts'
import { VersionCompare } from './specs-versions.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SPECS_ROLES, SpecDocumentKindSchema } from './specs.ts'
import { AcceptRestrictedQuery } from './specs-restricted.ts'

export const RELEASE_LIMITS = {
  nameChars: 100,
  noteChars: 2000,
  reasonChars: 1000,
  /** Frozen releases a project keeps (a deleted one does not count). */
  frozenPerProject: 200,
  /** Planned ones beside them. */
  plannedPerProject: 200,
  /** Specs or features a scope names. */
  scopeIds: 500,
  repositories: 20,
  refChars: 255,
  /** Releases one person makes, and planned ones they freeze, in a minute. */
  freezesPerMinute: 10,
  /** Comparisons one person asks for, and exports they download, in a minute. */
  comparesPerMinute: 30,
  exportsPerMinute: 10,
  /** Entries of one answer of `specs.releases.states`. */
  statesPage: 1000,
  /** Documents and requirements a comparison lists (its counts are always the whole numbers). */
  comparedDocuments: 2000,
  comparedRequirements: 2000,
  /** Characters of a criterion a comparison shows. */
  comparedChars: 1000,
  pageMax: 100,
  /** The newest deleted ones that the list of releases names. */
  deletedListed: 50,
} as const

/** A baseline (a state everybody agreed on) or a release (what ships). Both are the same thing; the word is the team's. */
export const RELEASE_KINDS = ['baseline', 'release'] as const
export type ReleaseKind = (typeof RELEASE_KINDS)[number]
export const RELEASE_STATES = ['planned', 'frozen'] as const
export type ReleaseState = (typeof RELEASE_STATES)[number]

/** What a person may do with a project's releases (`allowed` in the answers). */
export const RELEASES_ACTIONS = ['releases.read', 'releases.write', 'releases.delete'] as const
export type ReleasesAction = (typeof RELEASES_ACTIONS)[number]

const ONE_LINE = /^[^\p{Cc}]*$/u
const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u

/** The release's name, unique among the project's releases whatever its case (409 `release_name_taken`). */
export const ReleaseName = z
  .string()
  .trim()
  .min(1)
  .max(RELEASE_LIMITS.nameChars)
  .regex(ONE_LINE, { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
export const ReleaseNote = z.string().trim().max(RELEASE_LIMITS.noteChars).regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })

/**
 * What a release holds: every document of the project (its specs, product, steering, design and feature documents and
 * its skills; not its knowledge files), the features named with everything under them in the feature tree and the
 * specs that change one of them, or the specs named.
 */
export const ReleaseScope = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('project') }),
  z.strictObject({ type: z.literal('features'), featureIds: z.array(Id).min(1).max(RELEASE_LIMITS.scopeIds) }),
  z.strictObject({ type: z.literal('specs'), specIds: z.array(Id).min(1).max(RELEASE_LIMITS.scopeIds) }),
])
export type ReleaseScope = z.infer<typeof ReleaseScope>

export const RELEASE_REF_TYPES = ['branch', 'tag', 'commit'] as const
/** A branch, tag or commit name: no spaces or control characters (what git allows is wider than what it says here; a server never runs it). */
const RefName = z
  .string()
  .min(1)
  .max(RELEASE_LIMITS.refChars)
  .regex(/^[^\p{Cc}\s~^:?*[\\]+$/u, { message: 'is not the name of a branch, tag or commit' })
  .refine((v) => !v.startsWith('-') && !v.includes('..') && !v.endsWith('/') && !v.endsWith('.lock'), { message: 'is not the name of a branch, tag or commit' })

/** The code a release stands for, in one connected repository of the project. */
export const ReleaseRepositoryInput = z
  .strictObject({ repositoryId: Id, refType: z.enum(RELEASE_REF_TYPES), ref: RefName })
  .refine((v) => v.refType !== 'commit' || /^[0-9a-f]{7,64}$/.test(v.ref), { message: 'a commit is 7 to 64 hexadecimal digits', path: ['ref'] })
export type ReleaseRepositoryInput = z.infer<typeof ReleaseRepositoryInput>

export const ReleaseRepository = z.strictObject({
  /** Null once the repository is no longer connected to the project. */
  repositoryId: Id.nullable(),
  fullName: z.string().max(300),
  refType: z.enum(RELEASE_REF_TYPES),
  ref: z.string().max(RELEASE_LIMITS.refChars),
  /** The commit that a branch had when the release was frozen; null for a tag or a commit, while it is planned, and when the Git host did not say it. */
  commit: z.string().max(64).nullable(),
})
export type ReleaseRepository = z.infer<typeof ReleaseRepository>

const Count = z.number().int().min(0)
const Title = z.string().max(200)

/** What a freeze would warn about, in its scope. */
export const RELEASE_WARNINGS = ['pendingSuggestions', 'openPoints', 'unapprovedPhases'] as const
export type ReleaseWarning = (typeof RELEASE_WARNINGS)[number]

/** For each warning: `warn` (the freeze goes on) or `stop` (409 `release_blocked`). */
export const ReleasePolicy = z.strictObject({
  pendingSuggestions: z.enum(['warn', 'stop']),
  openPoints: z.enum(['warn', 'stop']),
  unapprovedPhases: z.enum(['warn', 'stop']),
})
export type ReleasePolicy = z.infer<typeof ReleasePolicy>
/** `expected`: what the change was made from. When somebody changed it since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
export const SetReleasePolicyBody = ReleasePolicy.extend({ expected: ReleasePolicy.optional() })
export type SetReleasePolicyBody = z.infer<typeof SetReleasePolicyBody>
export const DEFAULT_RELEASE_POLICY: ReleasePolicy = Object.freeze({ pendingSuggestions: 'warn', openPoints: 'warn', unapprovedPhases: 'warn' })

/** What a scope holds now and what a freeze of it would warn about. */
export const ReleaseCheck = z.strictObject({
  documents: Count,
  specs: Count,
  /** Suggestions nobody decided, on documents of the scope. */
  pendingSuggestions: Count,
  /** Comment threads that are open, on documents of the scope. */
  openPoints: Count,
  /** Phases of the scope's specs that need an approval and do not have it. */
  unapprovedPhases: Count,
  /** The warnings that stop the freeze by the project's policy. */
  blockedBy: z.array(z.enum(RELEASE_WARNINGS)).max(RELEASE_WARNINGS.length),
  /** Documents whose text holds what looks like a credential: a release with such a text is never downloaded (`secret_in_export`). */
  secrets: z.strictObject({
    documents: Count,
    /** The first of them by name, with the first place in each; never the text itself. */
    first: z
      .array(
        z.strictObject({
          documentId: Id,
          title: Title,
          spec: z.strictObject({ id: Id, title: Title }).nullable(),
          line: z.number().int().min(1).nullable(),
          /** What it looks like, as the download's refusal says it ("a password or key"). */
          kind: z.string().max(200),
        }),
      )
      .max(5),
  }),
  /**
   * The code that was asked about and that the Git hosts do not have: what a frozen release names cannot be changed. It
   * stops no freeze. A repository whose host did not answer is not in it; absent when no code was asked about.
   */
  codeMissing: z.array(z.strictObject({ repositoryId: Id, fullName: z.string().max(400), refType: z.enum(RELEASE_REF_TYPES), ref: RefName })).max(RELEASE_LIMITS.repositories).optional(),
})
export type ReleaseCheck = z.infer<typeof ReleaseCheck>

/** What a frozen release holds, counted when it was frozen. */
export const ReleaseCounts = z.strictObject({
  documents: Count,
  specs: Count,
  features: Count,
  approvals: Count,
  workItems: Count,
  testCases: Count,
  pendingSuggestions: Count,
  openPoints: Count,
  unapprovedPhases: Count,
})
export type ReleaseCounts = z.infer<typeof ReleaseCounts>

export const Release = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().max(RELEASE_LIMITS.nameChars),
  kind: z.enum(RELEASE_KINDS),
  state: z.enum(RELEASE_STATES),
  /** The day the team means (a planned date, or the day it shipped); not when it was frozen. */
  date: z.iso.date().nullable(),
  note: z.string().max(RELEASE_LIMITS.noteChars),
  scope: ReleaseScope,
  repositories: z.array(ReleaseRepository).max(RELEASE_LIMITS.repositories),
  /** Null while it is planned. */
  counts: ReleaseCounts.nullable(),
  version: z.number().int().min(1),
  createdAt: Timestamp,
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  updatedAt: Timestamp,
  /** The moment every document and state in it is from. */
  frozenAt: Timestamp.nullable(),
  frozenBy: Id.nullable(),
  frozenByName: z.string().max(200).nullable(),
})
export type Release = z.infer<typeof Release>

/** A release an Owner deleted: that it existed, who deleted it, when and why. Nothing of what it held is left. */
export const DeletedRelease = z.strictObject({
  id: Id,
  name: z.string().max(RELEASE_LIMITS.nameChars),
  kind: z.enum(RELEASE_KINDS),
  state: z.enum(RELEASE_STATES),
  frozenAt: Timestamp.nullable(),
  deletedAt: Timestamp,
  deletedByName: z.string().max(200).nullable(),
  reason: z.string().max(RELEASE_LIMITS.reasonChars),
})
export type DeletedRelease = z.infer<typeof DeletedRelease>

const Allowed = z.array(z.enum(RELEASES_ACTIONS)).max(RELEASES_ACTIONS.length)

export const ReleaseAnswer = z.strictObject({ release: Release, allowed: Allowed })
export type ReleaseAnswer = z.infer<typeof ReleaseAnswer>

export const ReleasePage = z.strictObject({
  /** Newest first: by when it was frozen, planned ones before all others. */
  items: z.array(Release).max(RELEASE_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(512).nullable(),
  /** The newest deleted ones; on the first page only (empty on later ones). */
  deleted: z.array(DeletedRelease).max(RELEASE_LIMITS.deletedListed),
  policy: ReleasePolicy,
  allowed: Allowed,
})
export type ReleasePage = z.infer<typeof ReleasePage>

export const ReleaseListQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(RELEASE_LIMITS.pageMax).default(25),
  cursor: z.string().min(1).max(512).optional(),
  state: z.enum(RELEASE_STATES).optional(),
  /** PGE-5: only the releases of this document: the frozen ones that hold it, and the planned ones that would take it as they are now. */
  documentId: Id.optional(),
})
export type ReleaseListQuery = z.input<typeof ReleaseListQuery>

const ReleaseFields = {
  name: ReleaseName,
  kind: z.enum(RELEASE_KINDS),
  date: z.iso.date().nullable().optional(),
  note: ReleaseNote.optional(),
  scope: ReleaseScope.optional(),
  repositories: z.array(ReleaseRepositoryInput).max(RELEASE_LIMITS.repositories).optional(),
}

/** A new release: `freeze: true` freezes it in the same request (it is made frozen or not at all), else it is planned. */
export const CreateReleaseBody = z.strictObject({ ...ReleaseFields, freeze: z.boolean().optional() })
export type CreateReleaseBody = z.input<typeof CreateReleaseBody>

/** Change a planned release; `version` is the one the person saw (409 `version_conflict` otherwise). */
export const UpdateReleaseBody = z.strictObject({
  version: z.number().int().min(1),
  name: ReleaseFields.name.optional(),
  kind: ReleaseFields.kind.optional(),
  date: ReleaseFields.date,
  note: ReleaseFields.note,
  scope: ReleaseFields.scope,
  repositories: ReleaseFields.repositories,
})
export type UpdateReleaseBody = z.input<typeof UpdateReleaseBody>

export const FreezeReleaseBody = z.strictObject({ version: z.number().int().min(1) })
export type FreezeReleaseBody = z.input<typeof FreezeReleaseBody>

export const DeleteReleaseBody = z.strictObject({
  reason: z.string().trim().min(1).max(RELEASE_LIMITS.reasonChars).regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' }),
  /** What the person saw it as. A plan that somebody froze meanwhile is not deleted: 409 `version_conflict`, with the release as it is now. */
  state: z.enum(RELEASE_STATES).optional(),
})
export type DeleteReleaseBody = z.input<typeof DeleteReleaseBody>

export const ReleaseCheckBody = z.strictObject({
  scope: ReleaseScope.optional(),
  /** The code the release would name: whether the Git hosts have it. */
  repositories: z.array(ReleaseRepositoryInput).max(RELEASE_LIMITS.repositories).optional(),
})
export type ReleaseCheckBody = z.input<typeof ReleaseCheckBody>

// ---- what a frozen release holds ----

/** A document in a frozen release, as it was called and where it stood then. */
export const ReleaseDocument = z.strictObject({
  documentId: Id,
  kind: SpecDocumentKindSchema,
  /** A project document's name; null for a spec's document. */
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  title: Title,
  /** The spec it belonged to; null for a document of the project itself. */
  spec: z.strictObject({ id: Id, slug: z.string().max(64), title: Title, type: z.enum(['feature', 'bugfix']) }).nullable(),
  /** Its file in the repository's layout, as links between documents name it and as the export writes it. */
  path: z.string().max(600),
  /** The feature above it in the feature tree. */
  parentId: Id.nullable(),
  /** Its place among the features beside it. */
  position: z.string().max(64).nullable(),
  /** Whether the document was approved (locked) then. */
  approved: z.boolean(),
  revision: z.number().int().min(0),
  versionId: Id,
  sizeBytes: z.number().int().min(0),
})
export type ReleaseDocument = z.infer<typeof ReleaseDocument>

/** A spec's state in that moment. */
export const ReleaseSpec = z.strictObject({
  id: Id,
  slug: z.string().max(64),
  title: Title,
  type: z.enum(['feature', 'bugfix']),
  flow: z.string().max(40).optional(),
  /** The phases that take an approval, each with whether it had it. */
  phases: z.array(z.strictObject({ phase: z.string().max(40), approved: z.boolean() })).max(20),
  finishedAt: Timestamp.optional(),
})
export type ReleaseSpec = z.infer<typeof ReleaseSpec>

/** An approval of a phase that counted then. */
export const ReleaseApproval = z.strictObject({
  specId: Id,
  phase: z.string().max(40),
  /** The step of the approval policy it was given in, as it was called; null for a policy without steps. */
  step: z.string().max(60).nullable(),
  userId: Id.nullable(),
  /** Null once the person's account is gone; a guest's is the name they signed with. */
  name: z.string().max(200).nullable(),
  /** SGN-2: a guest gave it, from this mail domain. */
  guest: z.strictObject({ domain: z.string().max(255) }).optional(),
  /** SGN-8: a deputy gave it, for this person. */
  standingInFor: StandingInFor.optional(),
  approvedAt: Timestamp,
  /** SGN-11: it was signed; the names are those of the signature. */
  signature: ApprovalSignature.optional(),
})
export type ReleaseApproval = z.infer<typeof ReleaseApproval>

/** Word, or a table for a tool. */
export const CONTROL_EXPORT_FORMATS = ['docx', 'csv'] as const
export type ControlExportFormat = (typeof CONTROL_EXPORT_FORMATS)[number]
export const CONTROL_EXPORT_MEDIA_TYPES: Readonly<Record<ControlExportFormat, string>> = {
  docx: DOCX_CONTENT_TYPE,
  csv: 'text/csv',
}
export const ExportControlsQuery = SpreadsheetQuery.extend({ format: z.enum(CONTROL_EXPORT_FORMATS).default('docx') })

/** A list of controls as it was when the release was frozen, with how many controls were in each state. */
export const ReleaseControlList = z.strictObject({ listId: Id, name: z.string().max(DEMAND_LIMITS.nameChars), edition: z.number().int().min(1), isOrganisations: z.boolean(), counts: ControlCounts })
export type ReleaseControlList = z.infer<typeof ReleaseControlList>

/** SCP-11: what was decided about a requirement when the release was frozen, and who said so. */
export const ReleaseRequirementScope = RequirementDecision.extend({
  documentId: Id,
  specId: Id,
  /** Its ID, as the text writes it. */
  anchor: z.string().max(200),
  title: z.string().max(1_000),
  saidBy: z.string().max(SCOPE_LIMITS.saidByChars * 4).optional(),
})
export type ReleaseRequirementScope = z.infer<typeof ReleaseRequirementScope>

export const ReleaseContents = z.strictObject({
  release: Release,
  allowed: Allowed,
  /** By spec and project document; the features in the order of their tree. */
  documents: z.array(ReleaseDocument),
  specs: z.array(ReleaseSpec),
  approvals: z.array(ReleaseApproval),
  /** Which spec changed which feature. */
  featureLinks: z.array(z.strictObject({ specId: Id, documentId: Id })),
  /** SCP-7: the lists of controls of a release of the whole project that the caller may open. */
  controlLists: z.array(ReleaseControlList),
  /** SCP-11: by spec and requirement; absent when nobody had said anything. */
  requirementScope: z.array(ReleaseRequirementScope).optional(),
})
export type ReleaseContents = z.infer<typeof ReleaseContents>

export const ReleaseDocumentText = ReleaseDocument.extend({
  releaseId: Id,
  releaseName: z.string().max(RELEASE_LIMITS.nameChars),
  frozenAt: Timestamp,
  markdown: z.string().max(524_288),
  markdownSha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** When the held version was written; its text is the document's in the moment of the freeze. */
  versionCreatedAt: Timestamp,
})
export type ReleaseDocumentText = z.infer<typeof ReleaseDocumentText>

export const ReleaseWorkItem = z.strictObject({
  id: Id,
  key: z.string().max(20),
  title: z.string().max(1_200),
  type: z.string().max(40),
  status: z.string().max(40),
  /** The project's own name of the status. */
  statusName: z.string().max(200).optional(),
  specId: Id.optional(),
  requirementIds: z.array(z.string().max(100)).optional(),
})
export type ReleaseWorkItem = z.infer<typeof ReleaseWorkItem>

export const ReleaseTestCase = z.strictObject({
  id: Id,
  number: z.number().int().min(1),
  title: z.string().max(1_200),
  status: z.string().max(40),
  version: z.number().int().min(1),
  criteria: z.array(z.strictObject({ specId: Id, criterion: z.string().max(100) })).optional(),
  /** The last result recorded before the freeze; absent when there was none. */
  result: z.string().max(40).optional(),
  resultAt: z.string().max(40).optional(),
  runId: Id.optional(),
})
export type ReleaseTestCase = z.infer<typeof ReleaseTestCase>

/** An open comment thread. What it says is read where it is, and only while it is there. */
export const ReleaseOpenPoint = z.strictObject({ id: Id, kind: z.string().max(40), documentId: Id, specId: Id.optional(), openedAt: z.string().max(40) })
export type ReleaseOpenPoint = z.infer<typeof ReleaseOpenPoint>

export const RELEASE_STATE_SECTIONS = ['workItems', 'testCases', 'openPoints'] as const
export type ReleaseStateSection = (typeof RELEASE_STATE_SECTIONS)[number]

export const ReleaseStatesQuery = z.strictObject({ section: z.enum(RELEASE_STATE_SECTIONS), part: z.coerce.number().int().min(0).max(10_000).default(0) })
export type ReleaseStatesQuery = z.input<typeof ReleaseStatesQuery>

const NextPart = z.number().int().min(1).nullable()
export const ReleaseStates = z.discriminatedUnion('section', [
  z.strictObject({ section: z.literal('workItems'), items: z.array(ReleaseWorkItem).max(RELEASE_LIMITS.statesPage), nextPart: NextPart }),
  z.strictObject({ section: z.literal('testCases'), items: z.array(ReleaseTestCase).max(RELEASE_LIMITS.statesPage), nextPart: NextPart }),
  z.strictObject({ section: z.literal('openPoints'), items: z.array(ReleaseOpenPoint).max(RELEASE_LIMITS.statesPage), nextPart: NextPart }),
])
export type ReleaseStates = z.infer<typeof ReleaseStates>

// ---- comparing ----

/** The other side of a comparison: a frozen release of the same project, or the project now. */
export const ReleaseCompareQuery = z.strictObject({ to: z.union([z.literal('current'), Id]).default('current') })
export type ReleaseCompareQuery = z.input<typeof ReleaseCompareQuery>

/** One side: `releaseId` null is the project now. */
export const ReleaseCompareSide = z.strictObject({ releaseId: Id.nullable(), name: z.string().max(RELEASE_LIMITS.nameChars).nullable(), at: Timestamp })
export type ReleaseCompareSide = z.infer<typeof ReleaseCompareSide>

export const ReleaseDocumentChange = z.strictObject({
  documentId: Id,
  /** `changed`: at least one of `text`, `renamed` and `moved`. */
  change: z.enum(['added', 'removed', 'changed']),
  kind: SpecDocumentKindSchema,
  /** What it is called in `to`, or was called when it was removed. */
  title: Title,
  spec: z.strictObject({ id: Id, title: Title }).nullable(),
  /** Its words are other ones. */
  text: z.boolean(),
  /** Its title or its spec's, or its name, is another one; what it was called before. */
  renamed: z.boolean(),
  fromTitle: Title.nullable(),
  fromSpecTitle: Title.nullable(),
  /** Under another feature in the feature tree. */
  moved: z.boolean(),
})
export type ReleaseDocumentChange = z.infer<typeof ReleaseDocumentChange>

export const REQUIREMENT_CHANGE_KINDS = ['added', 'removed', 'changed', 'renumbered'] as const
const RequirementId = z.string().max(100)
const ComparedText = z.string().max(RELEASE_LIMITS.comparedChars + 1)

export const ReleaseRequirementChange = z.strictObject({
  documentId: Id,
  spec: z.strictObject({ id: Id, title: Title }).nullable(),
  change: z.enum(REQUIREMENT_CHANGE_KINDS),
  id: RequirementId,
  /** Its ID before; null when it was added. */
  fromId: RequirementId.nullable(),
  title: ComparedText,
  fromTitle: ComparedText.nullable(),
  /** Its user story or another text that is not a criterion changed. */
  textChanged: z.boolean(),
  criteria: z.array(z.strictObject({ change: z.enum(REQUIREMENT_CHANGE_KINDS), id: RequirementId, fromId: RequirementId.nullable(), from: ComparedText.nullable(), to: ComparedText.nullable() })).max(500),
})
export type ReleaseRequirementChange = z.infer<typeof ReleaseRequirementChange>

export const ReleaseApprovalChange = z.strictObject({
  change: z.enum(['gained', 'lost']),
  spec: z.strictObject({ id: Id, title: Title }),
  phase: z.string().max(40),
  step: z.string().max(60).nullable(),
  userId: Id.nullable(),
  name: z.string().max(200).nullable(),
  guest: z.strictObject({ domain: z.string().max(255) }).optional(),
  /** SGN-8: a deputy gave it, for this person. */
  standingInFor: StandingInFor.optional(),
  approvedAt: Timestamp,
})
export type ReleaseApprovalChange = z.infer<typeof ReleaseApprovalChange>

/** SCP-11: what was decided about a requirement is another decision; null on a side where nobody said anything. */
export const ReleaseScopeChange = z.strictObject({
  documentId: Id,
  spec: z.strictObject({ id: Id, title: Title }).nullable(),
  /** As `to` has it; as `from` had it where only that has a decision. */
  id: z.string().max(200),
  title: z.string().max(1_000),
  from: RequirementDecision.nullable(),
  to: RequirementDecision.nullable(),
})
export type ReleaseScopeChange = z.infer<typeof ReleaseScopeChange>

export const ReleaseCompare = z.strictObject({
  projectId: Id,
  from: ReleaseCompareSide,
  to: ReleaseCompareSide,
  /** The two releases do not hold the same part of the project: a document outside one of them reads as added or removed. */
  otherScope: z.boolean(),
  counts: z.strictObject({
    documents: z.strictObject({ added: Count, removed: Count, changed: Count, unchanged: Count }),
    requirements: z.strictObject({ added: Count, removed: Count, changed: Count, renumbered: Count }),
    approvals: z.strictObject({ gained: Count, lost: Count }),
    /** Requirements with another decision (SCP-11); absent when there are none. */
    scope: Count.optional(),
  }),
  documents: z.array(ReleaseDocumentChange).max(RELEASE_LIMITS.comparedDocuments),
  requirements: z.array(ReleaseRequirementChange).max(RELEASE_LIMITS.comparedRequirements),
  approvals: z.array(ReleaseApprovalChange).max(RELEASE_LIMITS.comparedDocuments),
  scope: z.array(ReleaseScopeChange).max(RELEASE_LIMITS.comparedRequirements).optional(),
  /** False when a list above is shorter than its counts say. */
  complete: z.boolean(),
})
export type ReleaseCompare = z.infer<typeof ReleaseCompare>

/** The project roles that may freeze and delete, for the pages that say who can (`docs/specs/releases.md`). */
export const RELEASE_ROLES: Readonly<Record<ReleasesAction, readonly (typeof SPECS_ROLES)[number][]>> = {
  'releases.read': SPECS_ROLES,
  'releases.write': ['owner', 'admin'],
  'releases.delete': ['owner'],
}

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ReleaseParams = z.strictObject({ orgId: Id, releaseId: Id })
const ReleaseDocumentParams = z.strictObject({ orgId: Id, releaseId: Id, documentId: Id })

export const SPECS_RELEASES_ROUTES = {
  'specs.releases.list': defineRoute({
    id: 'specs.releases.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/releases',
    params: ProjectParams,
    query: ReleaseListQuery,
    response: ReleasePage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.releases.create': defineRoute({
    id: 'specs.releases.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/releases',
    params: ProjectParams,
    body: CreateReleaseBody,
    response: ReleaseAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.releases.check': defineRoute({
    id: 'specs.releases.check',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/releases/check',
    params: ProjectParams,
    body: ReleaseCheckBody,
    response: ReleaseCheck,
    auth: 'session',
    scope: 'org',
  }),
  'specs.releases.setPolicy': defineRoute({
    id: 'specs.releases.setPolicy',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/release-policy',
    params: ProjectParams,
    body: SetReleasePolicyBody,
    response: ReleasePolicy,
    auth: 'session',
    scope: 'org',
  }),
  'specs.releases.get': defineRoute({
    id: 'specs.releases.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId',
    params: ReleaseParams,
    response: ReleaseAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.releases.update': defineRoute({
    id: 'specs.releases.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId',
    params: ReleaseParams,
    body: UpdateReleaseBody,
    response: ReleaseAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.releases.freeze': defineRoute({
    id: 'specs.releases.freeze',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId/freeze',
    params: ReleaseParams,
    body: FreezeReleaseBody,
    response: ReleaseAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.releases.delete': defineRoute({
    id: 'specs.releases.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId',
    params: ReleaseParams,
    body: DeleteReleaseBody,
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.releases.contents': defineRoute({
    id: 'specs.releases.contents',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId/contents',
    params: ReleaseParams,
    response: ReleaseContents,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  /** One document as it was, also when it was renamed or deleted since. */
  'specs.releases.document': defineRoute({
    id: 'specs.releases.document',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId/documents/:documentId',
    params: ReleaseDocumentParams,
    response: ReleaseDocumentText,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.releases.states': defineRoute({
    id: 'specs.releases.states',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId/states',
    params: ReleaseParams,
    query: ReleaseStatesQuery,
    response: ReleaseStates,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  /** The release (`from`) against another one or the project now (`to`). */
  'specs.releases.compare': defineRoute({
    id: 'specs.releases.compare',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId/compare',
    params: ReleaseParams,
    query: ReleaseCompareQuery,
    response: ReleaseCompare,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  /** One document of both sides, as the compare view of two versions shows it; a side without it is empty. */
  'specs.releases.compareDocument': defineRoute({
    id: 'specs.releases.compareDocument',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId/compare/:documentId',
    params: ReleaseDocumentParams,
    query: ReleaseCompareQuery,
    response: VersionCompare,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  /** Every text as a file, with a list of contents and a SHA-256 sum of each file (`<project key>-<release>.zip`). */
  'specs.releases.export': defineRoute({
    id: 'specs.releases.export',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId/export.zip',
    params: ReleaseParams,
    query: AcceptRestrictedQuery,
    response: { kind: 'stream', contentTypes: [SPEC_ZIP_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  /**
   * SCP-7: a list of controls for an auditor, as the release holds it: states, requirements, tests, proofs, people and
   * dates. Made again, it is the same file.
   */
  'specs.releases.exportControls': defineRoute({
    id: 'specs.releases.exportControls',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-releases/:releaseId/control-lists/:listId/export',
    params: z.strictObject({ ...ReleaseParams.shape, listId: Id }),
    query: ExportControlsQuery,
    response: { kind: 'stream', contentTypes: Object.values(CONTROL_EXPORT_MEDIA_TYPES) },
    auth: 'session',
    scope: 'org',
  }),
} as const
