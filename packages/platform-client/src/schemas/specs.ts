/**
 * Spec projects, their members and connected repositories, specs, documents and activity (SPC-01 step 4).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects                                  specs.projects.list         org.read (projects the caller can view)
 * POST   /api/v1/orgs/:orgId/spec-projects                                  specs.projects.create       specs.project.create
 * GET    /api/v1/orgs/:orgId/spec-projects/by-key/:key                      specs.projects.getByKey     specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId                       specs.projects.get          specs.project.view
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId                       specs.projects.update       specs.project.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId                       specs.projects.delete       specs.project.delete (202, archived)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/restore               specs.projects.restore      specs.project.delete (an archived project, until purgeAfter; 409 not_archived)
 * GET    /api/v1/orgs/:orgId/archived-spec-projects                         specs.projects.listArchived org.read (the archived projects the caller may restore)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/members               specs.members.list          specs.project.view
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/members/:userId       specs.members.put           specs.members.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/members/:userId       specs.members.remove        specs.members.manage
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/repositories          specs.repositories.list     specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/repositories          specs.repositories.connect  specs.repositories.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId  specs.repositories.disconnect
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/specs                 specs.specs.list            specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/specs                 specs.specs.create          specs.spec.create
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/specs/by-slug/:slug   specs.specs.getBySlug       specs.document.read
 * GET    /api/v1/orgs/:orgId/specs/:specId                                  specs.specs.get             specs.document.read
 * PATCH  /api/v1/orgs/:orgId/specs/:specId                                  specs.specs.update          specs.document.edit
 * DELETE /api/v1/orgs/:orgId/specs/:specId                                  specs.specs.delete          specs.spec.delete (restorable 30 days)
 * POST   /api/v1/orgs/:orgId/specs/:specId/restore                          specs.specs.restore         specs.spec.delete
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/deleted-specs         specs.specs.listDeleted     specs.spec.delete (the deleted specs that can still be restored)
 * GET    /api/v1/orgs/:orgId/documents/:documentId                          specs.document.get          specs.document.read
 * GET    /api/v1/orgs/:orgId/documents/:documentId/markdown                 specs.document.markdown     specs.document.read (text/markdown, ETag; ?download=1 as a file)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/activity              specs.activity.list         specs.project.view
 *
 * A project the caller cannot see, or one of another organisation, answers 404 like one that does not exist. Names,
 * titles and descriptions are plain text (trimmed, no control characters; descriptions may hold line breaks and
 * tabs). Later SPC issues add their routes in their own `schemas/specs-<area>.ts` file.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CodePageSchema } from './code-index.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { RepositoryUnread, SPECS_REPOSITORY_PROVIDERS } from './git.ts'
import { AcceptRestricted } from './specs-restricted.ts'
import { SpecVariantParam } from './specs-variant-codes.ts'

/** Project roles, highest first (the permission matrix is in apps/platform-api/src/specs/authz.ts and docs/specs/roles.md). */
export const SPECS_ROLES = ['owner', 'admin', 'editor', 'commenter', 'viewer'] as const
export type SpecsRole = (typeof SPECS_ROLES)[number]
export const SpecsRoleSchema = z.enum(SPECS_ROLES)

/** What a project role may do (`allowed` in a project's answer). */
export const SPECS_ACTIONS = [
  'project.view',
  'project.manage',
  'project.delete',
  'members.manage',
  'repositories.manage',
  'spec.create',
  'spec.delete',
  'document.read',
  'document.edit',
  'document.suggest',
  'document.comment',
  'suggestion.decide',
  'comment.moderate',
  'phase.approve',
  'phase.reopen',
  'version.name',
  'version.restore',
  'workItem.write',
  'workItem.delete',
  'repo.export',
  'repo.import',
] as const
export type SpecsAction = (typeof SPECS_ACTIONS)[number]
export const SpecsActionSchema = z.enum(SPECS_ACTIONS)

export const SPEC_PROJECT_VISIBILITIES = ['private', 'organisation'] as const
export const SpecProjectVisibilitySchema = z.enum(SPEC_PROJECT_VISIBILITIES)

/** A project key as the server stores it; a request may send any text, which the server refuses with 422 `invalid_key`. */
export const SPEC_PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,5}$/

/** Kept in step with `@nexgile/spec-model` (this package imports only zod). */
export const SpecTypeSchema = z.enum(['feature', 'bugfix'])
export const SpecFlowSchema = z.enum(['requirements-first', 'design-first', 'bugfix', 'quick'])
export const SpecDesignLevelSchema = z.enum(['high-level', 'low-level'])
/** The documents of a spec, and the project-level documents of later issues (project skills: SSK-1; a knowledge note's text: KB-3; features: DOC-1). `contract`: an API contract of a spec (DSI-1). */
export const SpecDocumentKindSchema = z.enum(['requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design', 'skill', 'knowledge', 'feature', 'contract'])
export const SpecDocumentLockSchema = z.enum(['none', 'approved'])
export const SPEC_ACTIVITY_SOURCES = ['person', 'agent', 'automation', 'mcp', 'api', 'github', 'gitlab', 'azure_devops', 'bitbucket', 'system'] as const
export const SpecActivitySourceSchema = z.enum(SPEC_ACTIVITY_SOURCES)

/** Largest Markdown of one document, in UTF-8 bytes (SPECS_MAX_DOCUMENT_BYTES may lower it). */
export const SPEC_DOCUMENT_MAX_BYTES = 524_288

/** Largest text of an API contract (`contract`, DSI-1), in UTF-8 bytes. */
export const SPEC_CONTRACT_MAX_BYTES = 2_097_152

/** The most characters of a document's own name: a project document's has 64, an API contract's file name (DSI-1) 100. */
export const SPEC_DOCUMENT_NAME_CHARS = 100

/** Text on one line: no control characters (names, titles; and no bidirectional ones, `nameText`). */
const ONE_LINE = /^[^\p{Cc}]*$/u
/** Text that may hold line breaks and tabs, but no other control characters (descriptions). */
const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u

const nameText = (max: number) =>
  z.string().trim().min(1).max(max).regex(ONE_LINE, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const descriptionText = (max: number) => z.string().max(max).regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })

/**
 * A folder of a connected repository: a relative POSIX path of at most 200 characters, with no leading `/`, no
 * backslash, no empty segment and no `.`, `..` or `.git` segment. Its names are of letters and digits of every script
 * (`规格/老系统`), `.`, `_` and `-`. Not `.github` or `.gitlab` or a folder in them: an export writes nothing there
 * (platform-api's `repo-sync/paths.ts`), so a project with its specs there could never export.
 */
export const SpecRepositoryRoot = z
  .string()
  .min(1)
  .max(200)
  .regex(/^(?!\.git(?:hub|lab)(?:\/|$))(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*(?:^|\/)\.git(?:\/|$))[\p{L}\p{M}\p{N}._-]+(?:\/[\p{L}\p{M}\p{N}._-]+)*$/iu, {
    message: 'must be a relative path of letters, digits, ".", "_" and "-", without "..", "." or ".git" segments, and not in ".github" or ".gitlab"',
  })

/** The two folders of a connection that names none. */
export const DEFAULT_SPECS_ROOT = '.nexgile/specs'
export const DEFAULT_STEERING_ROOT = '.nexgile/steering'

/** Whether the steering folder is the specs folder or lies in it. Its files would then be read as those of a spec, and an export could not write them. */
export const steeringInSpecs = (specsRoot: string, steeringRoot: string): boolean => `${steeringRoot}/`.startsWith(`${specsRoot}/`)

/** For the bodies that connect a repository: the two folders, each the default when left out, are apart. */
export function rootsApart(body: { specsRoot?: string | undefined; steeringRoot?: string | undefined }, ctx: { addIssue(issue: { code: 'custom'; path: string[]; message: string }): void }): void {
  if (steeringInSpecs(body.specsRoot ?? DEFAULT_SPECS_ROOT, body.steeringRoot ?? DEFAULT_STEERING_ROOT)) ctx.addIssue({ code: 'custom', path: ['steeringRoot'], message: 'must not be the specs folder or lie in it' })
}

// ---- projects ----

export const SpecProject = z.strictObject({
  id: Id,
  key: z.string().max(6),
  name: z.string().max(120),
  description: z.string().max(2000).nullable(),
  visibility: SpecProjectVisibilitySchema,
  /** SGN-4: it is a programme (schemas/specs-programmes.ts). Absent for every other project. */
  kind: z.literal('programme').optional(),
  /**
   * RPL-9: the system it describes was switched off on this day, so the project can only be read. `replacedBy`: the
   * project of the system that took its place, null when the caller may not see it. Absent for every other project.
   */
  switchedOff: z.strictObject({ on: z.string(), replacedBy: z.strictObject({ key: z.string(), name: z.string(), planId: Id }).nullable() }).optional(),
  /** KNW-4: nobody is named with what was said in a meeting. Absent where names are kept. */
  speakerNames: z.literal(false).optional(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

/**
 * A project in the list, with the caller's effective role on it, how many live specs and features it has, and when its newest
 * activity was (its `updatedAt` when it has none), which the web app's Specs home sorts by (SPC-16).
 */
export const SpecProjectListItem = SpecProject.extend({
  myRole: SpecsRoleSchema,
  specsCount: z.number().int().min(0),
  featuresCount: z.number().int().min(0),
  lastActivityAt: Timestamp,
})

/** A project with the caller's effective role and what it allows. */
export const SpecProjectDetail = SpecProject.extend({
  myRole: SpecsRoleSchema,
  allowed: z.array(SpecsActionSchema).max(SPECS_ACTIONS.length),
  /**
   * IMP-10: the caller is one of the project's security contacts, or is on the list of one of its security findings, so
   * the app shows them the page. Absent for anyone else, whether the project has findings or not.
   */
  securityFindings: z.literal(true).optional(),
  /**
   * SGN-7: the caller has a role on these parts of the project only: features, with everything under them and what belongs to
   * those. Absent for everybody with a role on all of it. Empty when the features are gone.
   */
  areas: z.array(z.strictObject({ documentId: Id, title: z.string().max(200) })).max(20).optional(),
  /**
   * SGN-7: somebody else has a role on a part of this project only, so moving a feature can change who sees it. For people
   * who may move one; absent when nobody has.
   */
  hasParts: z.literal(true).optional(),
  /** SGN-11: something was signed in it, so it is not deleted for good 30 days after it was archived. For people who may archive it. */
  staysStored: z.literal(true).optional(),
  /** SGN-10: the caller is a guest of the organisation, with this role on the project: its members, settings and other projects are not theirs. */
  guest: z.literal(true).optional(),
})

export const SpecProjectsPage = Page(SpecProjectListItem)

export const CreateSpecProjectBody = z.strictObject({
  name: nameText(120),
  /** 2 to 6 capital letters and digits, starting with a letter (`NEX`); anything else answers 422 `invalid_key`. */
  key: z.string().max(32),
  description: descriptionText(2000).nullable().optional(),
  visibility: SpecProjectVisibilitySchema,
})

/**
 * SPJ-1: the parts **Copy project** can copy, in the order it copies them: the product, steering and design documents
 * (the design categories with them), the folders of the specification (DOC-7) with those documents in them, the feature documents (DOC-1; the specs that change them stay behind), the skills, the project's templates and terms (DSI-4), the work item labels, the phases (their
 * dates moved to start today), the settings (pull request and drift check settings, the work item statuses), and
 * the automations (turned off, run as the person copying). Specs, work items, feedback, members, repositories,
 * comments and versions are never copied.
 */
export const PROJECT_COPY_PARTS = ['product', 'steering', 'design', 'folders', 'features', 'skills', 'templates', 'terms', 'labels', 'phases', 'settings', 'automations'] as const
export const ProjectCopyPartSchema = z.enum(PROJECT_COPY_PARTS)
export type ProjectCopyPart = z.infer<typeof ProjectCopyPartSchema>

/** SPJ-1: a new project made from this one, with the parts to copy (each at most once). */
export const CopySpecProjectBody = z.strictObject({
  name: nameText(120),
  /** As for a new project: 422 `invalid_key`, 409 `key_taken`. */
  key: z.string().max(32),
  description: descriptionText(2000).nullable().optional(),
  visibility: SpecProjectVisibilitySchema,
  parts: z
    .array(ProjectCopyPartSchema)
    .min(1)
    .max(PROJECT_COPY_PARTS.length)
    .refine((parts) => new Set(parts).size === parts.length, { message: 'names each part once' }),
  /**
   * BIG-1: of the features only these, each with everything below it, and of the designs of features only theirs; so a project
   * that is full is divided. Without it all of them. Asks for the part `features`.
   */
  features: z.array(Id).min(1).max(1_000).optional(),
})
  .refine((body) => body.features === undefined || body.parts.includes('features'), { message: 'needs the part features', path: ['features'] })
export type CopySpecProjectRequest = z.input<typeof CopySpecProjectBody>

/** What a part copied, and what it left out (an automation whose trigger or action names something of the old project). */
export const ProjectCopyCount = z.strictObject({ part: ProjectCopyPartSchema, copied: z.number().int().min(0), skipped: z.number().int().min(0) })

/** SPJ-1: the record of a copy, written as it goes (`done` grows part by part; a failed part stops it). */
export const ProjectCopy = z.strictObject({
  id: Id,
  sourceProjectId: Id,
  projectId: Id,
  parts: z.array(ProjectCopyPartSchema),
  done: z.array(ProjectCopyPartSchema),
  status: z.enum(['running', 'done', 'failed']),
  failedPart: ProjectCopyPartSchema.nullable(),
  /** The error code that stopped the copy, when it failed. */
  error: z.string().max(64).nullable(),
  counts: z.array(ProjectCopyCount),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type ProjectCopy = z.infer<typeof ProjectCopy>

export const UpdateSpecProjectBody = z.strictObject({
  name: nameText(120).optional(),
  /** null clears it. */
  description: descriptionText(2000).nullable().optional(),
  visibility: SpecProjectVisibilitySchema.optional(),
  /** Refused with 409 `key_locked` once a work item of the project exists. */
  key: z.string().max(32).optional(),
  /** KNW-4: whether cards and sources name who said something in a meeting. */
  speakerNames: z.boolean().optional(),
})

export const SpecProjectArchived = z.strictObject({
  id: Id,
  archivedAt: Timestamp,
  /** When the project and everything in it is deleted for good. */
  purgeAfter: Timestamp,
})

/**
 * SPJ-2: an archived project the caller may restore (a project owner, or an organisation owner or admin), with when it
 * was archived, when it is deleted for good, and how many live specs and features it had.
 */
export const SpecArchivedProjectItem = SpecProject.extend({
  archivedAt: Timestamp,
  purgeAfter: Timestamp,
  /** SGN-11: something was signed in it: after `purgeAfter` nobody can bring it back, and it stays stored. */
  staysStored: z.literal(true).optional(),
  specsCount: z.number().int().min(0),
  featuresCount: z.number().int().min(0),
})

export const SpecArchivedProjectsPage = Page(SpecArchivedProjectItem)

// ---- members ----

export const SpecProjectMember = z.strictObject({
  userId: Id,
  displayName: z.string().max(200).nullable(),
  role: SpecsRoleSchema,
  /**
   * What the role counts for, when that is less than `role`: an organisation viewer is at most a Viewer on a project
   * (`docs/specs/roles.md`). Who can be asked for work is chosen by this one; absent when the role counts as it is.
   */
  countsAs: SpecsRoleSchema.optional(),
  /** As in `MemberItem`: they deleted their account, so nothing can be given to them; their role counts as a Viewer's. */
  accountDeleted: z.literal(true).optional(),
  addedBy: Id.nullable(),
  addedAt: Timestamp,
  updatedAt: Timestamp,
})

/** SGN-7: somebody with a role on a part of the project only, whom a comment there can mention and an item there be given to. */
export const SpecProjectPartPerson = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable(), role: SpecsRoleSchema, accountDeleted: z.literal(true).optional() })
export type SpecProjectPartPerson = z.infer<typeof SpecProjectPartPerson>
/** `domain`: of the mail address they accepted with, beside their name wherever they are one of several people. */
export const SpecProjectGuestPerson = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable(), role: SpecsRoleSchema, domain: z.string().max(253) })
export type SpecProjectGuestPerson = z.infer<typeof SpecProjectGuestPerson>
/** SGN-2: a guest who was given single documents, as the project's members see them in the comments of one. */
export const SpecDocumentGuestPerson = SpecProjectGuestPerson.omit({ role: true })
export type SpecDocumentGuestPerson = z.infer<typeof SpecDocumentGuestPerson>

export const SpecProjectMembersPage = Page(SpecProjectMember).extend({
  /** With the first page, when there are any: they are no members of the project. */
  parts: z.array(SpecProjectPartPerson).max(500).optional(),
  /** SGN-10: guests of the organisation with a role on the project. On the first page; absent when there are none. */
  guests: z.array(SpecProjectGuestPerson).max(500).optional(),
  /** SGN-2: with `documentId`, the guests who may open that document now. On the first page; absent when there are none. */
  documentGuests: z.array(SpecDocumentGuestPerson).max(500).optional(),
  /**
   * With `documentId`: a guest may open that document now, by whatever they were given, or somebody was invited to it and has
   * not come yet. On the first page; absent when there is nobody, and for a guest.
   */
  guestsReadDocument: z.literal(true).optional(),
})

export const SpecProjectMembersQuery = PageQuery.extend({
  /** Also who from outside may open this document of the project (`documentGuests`): a comment on it can mention them. */
  documentId: Id.optional(),
})

export const PutSpecProjectMemberBody = z.strictObject({
  role: SpecsRoleSchema,
  /**
   * The role that the person has as far as the sender knows, null for none. When it is another one by now, nothing changes (409
   * `version_conflict`, `details.role`): nobody is let in again, or loses a role, by a choice made on an old page.
   */
  was: SpecsRoleSchema.nullable().optional(),
})

// ---- connected repositories ----

/** The most repositories connected to one project. The agent checks five of them out; it opens the others on demand (RPO-5.1). */
export const PROJECT_REPOSITORIES_MAX = 200

export const AGENT_READS = ['kept_open', 'when_needed'] as const
export const AgentReads = z.enum(AGENT_READS)
export type AgentReads = z.infer<typeof AgentReads>

/** Repositories a project's agent keeps checked out: what its workspace holds (`WORKSPACE_REPOSITORIES_MAX`). */
export const AGENT_WORKSPACE_REPOSITORIES = 5

export const SpecProjectRepository = z.strictObject({
  /** The connection's id (what a spec's `repositoryId` names). */
  id: Id,
  /** The organisation's repository (`repositories.list`, PLT-05). */
  gitRepositoryId: Id,
  fullName: z.string().max(512),
  /** RPO-2.2: the Git host's kind; absent from an older server. `import`: an imported database export (DBR-1.2); specs are never exported to it. */
  provider: z.enum(SPECS_REPOSITORY_PROVIDERS).optional(),
  defaultBranch: z.string().max(255).nullable(),
  /** True once the repository left its GitHub installation or its connection (it stays connected here until someone disconnects it). */
  removed: z.boolean(),
  /** Why Nexgile cannot read it now, and since when; null while it can. Absent from an older server. */
  unread: RepositoryUnread.nullable().optional(),
  /** Archived at its Git host: it can be read, and nobody can write to it, so no work and no export goes there. Only when it is. */
  archived: z.literal(true).optional(),
  specsRoot: z.string().max(200),
  steeringRoot: z.string().max(200),
  /**
   * RPO-5.1: how the project's agent reads it: `kept_open`, always checked out in the agent's workspace, for five of the
   * project's repositories, or `when_needed`, opened when a question needs it. The first five connected are kept open
   * unless a project admin chose (`agentReadsChosen`): a repository chosen to be kept open comes before the others.
   */
  agentReads: AgentReads,
  agentReadsChosen: z.boolean(),
  workspaceId: Id.nullable(),
  connectedBy: Id.nullable(),
  connectedAt: Timestamp,
  /** CIX-9: the EBCDIC code page of its mainframe files, where the project named one; absent from an older server. */
  codePage: CodePageSchema.nullable().optional(),
})

export const SpecProjectRepositoriesPage = Page(SpecProjectRepository)

export const ConnectSpecRepositoryBody = z
  .strictObject({
    gitRepositoryId: Id,
    /** `.nexgile/specs` when left out. */
    specsRoot: SpecRepositoryRoot.optional(),
    /** `.nexgile/steering` when left out. */
    steeringRoot: SpecRepositoryRoot.optional(),
  })
  .superRefine(rootsApart)

/** RPO-5.1: what a project admin may change of a connected repository. */
export const UpdateSpecRepositoryBody = z.strictObject({ agentReads: AgentReads })

// ---- specs ----

const PhaseApproval = z.strictObject({ approvedAt: Timestamp })

/** A spec's workflow (the desktop app's `workflow.json` without its chat session). */
export const SpecWorkflow = z.strictObject({
  version: z.literal(1),
  flow: SpecFlowSchema,
  designLevel: SpecDesignLevelSchema.optional(),
  approvals: z.strictObject({
    requirements: PhaseApproval.optional(),
    bugfix: PhaseApproval.optional(),
    design: PhaseApproval.optional(),
    tasks: PhaseApproval.optional(),
  }),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const SpecDocumentSummary = z.strictObject({
  id: Id,
  kind: SpecDocumentKindSchema,
  title: z.string().max(200),
  revision: z.number().int().min(1),
  sizeBytes: z.number().int().min(0),
  updatedAt: Timestamp,
})

/** A spec with its documents (without their text: `specs.document.get` and `specs.document.markdown` read it). */
export const Spec = z.strictObject({
  id: Id,
  projectId: Id,
  /** The folder name in a repository; it never changes. */
  slug: z.string().max(64),
  title: z.string().max(200),
  type: SpecTypeSchema,
  workflow: SpecWorkflow,
  /** The connected repository (`SpecProjectRepository.id`) the spec belongs to, if any. */
  repositoryId: Id.nullable(),
  documents: z.array(SpecDocumentSummary).max(10),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const SpecsPage = Page(Spec)

/** A deleted spec that can be restored until `purgeAfter`; its documents are read again once it is back. */
export const DeletedSpec = z.strictObject({
  id: Id,
  slug: z.string().max(64),
  title: z.string().max(200),
  type: SpecTypeSchema,
  deletedAt: Timestamp,
  /** It is deleted for good after this moment. */
  purgeAfter: Timestamp,
  /** SGN-11: it was signed: after `purgeAfter` nobody can bring it back, and it stays stored. */
  staysStored: z.literal(true).optional(),
})
export type DeletedSpec = z.infer<typeof DeletedSpec>

export const DeletedSpecsPage = Page(DeletedSpec)

/**
 * RPL-2: a template a feature spec can start from instead of the usual one (`@nexgile/spec-model/starter-documents`
 * `SPEC_STARTERS`; a test keeps them equal). It changes only the starting text of the documents.
 */
export const SPEC_STARTER_TEMPLATES = ['data_migration', 'ai_feature'] as const
export type SpecStarterTemplate = (typeof SPEC_STARTER_TEMPLATES)[number]

export const CreateSpecBody = z.strictObject({
  /** What a person typed; the slug is made from it as the desktop app does, the title is the trimmed name. */
  name: nameText(400),
  type: SpecTypeSchema,
  /** Ignored for a bugfix spec, which always gets `bugfix`. */
  flow: SpecFlowSchema.optional(),
  designLevel: SpecDesignLevelSchema.optional(),
  /** Ignored for a bugfix spec. 403 `feature_disabled` while the template is turned off (`specs.data_migration`, `specs.ai_features`). */
  template: z.enum(SPEC_STARTER_TEMPLATES).optional(),
  /** Written into the starter documents. HLP-2: a text of 5,000 words that somebody pasted fits. */
  description: descriptionText(40_000).optional(),
  repositoryId: Id.nullable().optional(),
  /**
   * DOC-1: the feature documents the spec changes (`specs-features.ts`: live features of the project, else 404; more
   * than 20 different ones is 422 `limit_reached`, `features_per_spec`).
   */
  features: z.array(Id).max(40).optional(),
  /** DOC-7: the folder it goes into, last (`specs-contents.ts`: one of the project, else 404). */
  folderId: Id.optional(),
})

export const UpdateSpecBody = z.strictObject({
  /** Renaming the slug is not possible (it is the repository folder). */
  title: nameText(400).optional(),
})

// ---- documents ----

export const SpecDocument = z.strictObject({
  id: Id,
  projectId: Id,
  /** null for a project-level document (product, steering, system design). */
  specId: Id.nullable(),
  kind: SpecDocumentKindSchema,
  /** The name of a project-level document, the file name of an API contract (DSI-1); null for a spec's other documents. */
  name: z.string().max(100).nullable(),
  title: z.string().max(200),
  /** The text: Markdown, at most 512 KB; an API contract's YAML or JSON, at most 2 MB. */
  markdown: z.string().max(SPEC_CONTRACT_MAX_BYTES),
  markdownSha256: z.string().regex(/^[0-9a-f]{64}$/).max(64),
  sizeBytes: z.number().int().min(0),
  revision: z.number().int().min(1),
  lock: SpecDocumentLockSchema,
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

/** The Markdown route's media type, and the Content-Type it answers with. */
export const SPEC_MARKDOWN_MEDIA_TYPE = 'text/markdown'
export const SPEC_MARKDOWN_CONTENT_TYPE = 'text/markdown; charset=utf-8'

// ---- activity ----

export const SpecActivityEntry = z.strictObject({
  /** Increasing; the event stream of SPC-02 resumes from it. */
  id: z.string().regex(/^[1-9][0-9]{0,18}$/).max(19),
  /** The full event name, such as `specs.spec.created` (docs/cloud/audit-log.md). */
  verb: z.string().max(100),
  objectType: z.string().max(63),
  objectId: z.string().max(200),
  source: SpecActivitySourceSchema,
  sourceRef: z.string().max(200).nullable(),
  chainDepth: z.number().int().min(0).max(100),
  actorUserId: Id.nullable(),
  /** The name the person has now; absent without one, and once their account is gone. */
  actorName: z.string().max(200).optional(),
  /** The person the entry is about (`objectType` `user`), as `actorName`: whom somebody added, removed or gave another role. */
  personName: z.string().max(200).optional(),
  /** SGN-2: they did it as a guest. */
  guest: z.strictObject({ domain: z.string().max(255) }).optional(),
  /** The spec it is about; absent for what is of the project, such as its product documents and skills. */
  specId: Id.optional(),
  /** The document it is about; absent where it is about none. */
  documentId: Id.optional(),
  /**
   * What it is about, by its name now: a release, a file, a test run, an automation. Absent for what the reader may not open, and for what has no
   * name of its own. `isGone`: it was deleted, and this is the name that it had. `number` is how people know it, such as the 3 of `THM-3`.
   */
  about: z.strictObject({ name: z.string().max(400), number: z.string().max(400).optional(), isGone: z.literal(true).optional() }).optional(),
  /** The automation that did it (`source` `automation`), by its name now; absent once it is deleted. */
  automationName: z.string().max(200).optional(),
  /** Ids, codes and counts (the event's details); never names or document text. */
  data: z.record(z.string().max(100), z.unknown()),
  at: Timestamp,
})

export const SpecActivityPage = Page(SpecActivityEntry)

/** Which programs the feed of a project can be narrowed to. */
export const SPEC_ACTIVITY_PROGRAMS = ['agent', 'automation', 'mcp', 'api'] as const satisfies ReadonlyArray<(typeof SPEC_ACTIVITY_SOURCES)[number]>

/** To which place of the project's menu a line of its history belongs (`activity-areas.ts` of platform-api says which verb is where). */
export const SPEC_ACTIVITY_AREAS = ['requirements', 'designs', 'work', 'tests', 'feedback', 'knowledge', 'agents', 'quality', 'planning', 'old_systems', 'settings'] as const
export type SpecActivityArea = (typeof SPEC_ACTIVITY_AREAS)[number]

/** The feed of a project, newest first, narrowed by these filters. */
export const SpecActivityQuery = z.strictObject({
  ...PageQuery.shape,
  /** What this person did, also through a program of theirs (`mcp`, `api`), not what an agent or an automation did for them. */
  userId: Id.optional(),
  /** What an agent, an automation, a coding agent (`mcp`) or a script with an API token (`api`) did. */
  source: z.enum(SPEC_ACTIVITY_PROGRAMS).optional(),
  /** What it is about. */
  area: z.enum(SPEC_ACTIVITY_AREAS).optional(),
  /** From this moment on. */
  since: Timestamp.optional(),
  /** Before this moment. */
  until: Timestamp.optional(),
})

export type SpecProject = z.infer<typeof SpecProject>
export type SpecProjectListItem = z.infer<typeof SpecProjectListItem>
export type SpecProjectDetail = z.infer<typeof SpecProjectDetail>
export type SpecArchivedProjectItem = z.infer<typeof SpecArchivedProjectItem>
export type SpecProjectMember = z.infer<typeof SpecProjectMember>
export type SpecProjectRepository = z.infer<typeof SpecProjectRepository>
export type Spec = z.infer<typeof Spec>
export type SpecDocumentSummary = z.infer<typeof SpecDocumentSummary>
export type SpecDocument = z.infer<typeof SpecDocument>
export type SpecActivityEntry = z.infer<typeof SpecActivityEntry>
export type SpecActivityQuery = z.input<typeof SpecActivityQuery>
export type CreateSpecProjectRequest = z.input<typeof CreateSpecProjectBody>
export type CreateSpecRequest = z.input<typeof CreateSpecBody>

const OrgParams = z.strictObject({ orgId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const DocumentMarkdownQuery = z.strictObject({
  download: z.enum(['0', '1']).optional(),
  /** SCP-10: the text of one variant (`DE`, or `DE,PRO`) in place of the common one with its marks. */
  variant: SpecVariantParam.optional(),
  /** TRC-9: for `download=1`, the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
  acceptRestricted: AcceptRestricted,
})

export const SPECS_ROUTES = {
  'specs.projects.list': defineRoute({
    id: 'specs.projects.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects',
    params: OrgParams,
    query: PageQuery,
    response: SpecProjectsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.create': defineRoute({
    id: 'specs.projects.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects',
    params: OrgParams,
    body: CreateSpecProjectBody,
    response: SpecProjectDetail,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.getByKey': defineRoute({
    id: 'specs.projects.getByKey',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/by-key/:key',
    params: z.strictObject({ orgId: Id, key: z.string().min(1).max(32) }),
    response: SpecProjectDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.get': defineRoute({
    id: 'specs.projects.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId',
    params: ProjectParams,
    response: SpecProjectDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.update': defineRoute({
    id: 'specs.projects.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId',
    params: ProjectParams,
    body: UpdateSpecProjectBody,
    response: SpecProjectDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.delete': defineRoute({
    id: 'specs.projects.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId',
    params: ProjectParams,
    response: SpecProjectArchived,
    status: 202,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.restore': defineRoute({
    id: 'specs.projects.restore',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/restore',
    params: ProjectParams,
    response: SpecProjectDetail,
    auth: 'session',
    scope: 'org',
  }),
  // SPJ-1: copy a project; the new project's copy record
  'specs.projects.copy': defineRoute({
    id: 'specs.projects.copy',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/copy',
    params: ProjectParams,
    body: CopySpecProjectBody,
    response: z.strictObject({ project: SpecProjectDetail, copy: ProjectCopy }),
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.copyRecord': defineRoute({
    id: 'specs.projects.copyRecord',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/copy',
    params: ProjectParams,
    response: ProjectCopy,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.listArchived': defineRoute({
    id: 'specs.projects.listArchived',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/archived-spec-projects',
    params: OrgParams,
    query: PageQuery,
    response: SpecArchivedProjectsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.members.list': defineRoute({
    id: 'specs.members.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/members',
    params: ProjectParams,
    query: SpecProjectMembersQuery,
    response: SpecProjectMembersPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.members.put': defineRoute({
    id: 'specs.members.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/members/:userId',
    params: z.strictObject({ orgId: Id, projectId: Id, userId: Id }),
    body: PutSpecProjectMemberBody,
    response: SpecProjectMember,
    auth: 'session',
    scope: 'org',
  }),
  'specs.members.remove': defineRoute({
    id: 'specs.members.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/members/:userId',
    params: z.strictObject({ orgId: Id, projectId: Id, userId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.repositories.list': defineRoute({
    id: 'specs.repositories.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories',
    params: ProjectParams,
    query: PageQuery,
    response: SpecProjectRepositoriesPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.repositories.connect': defineRoute({
    id: 'specs.repositories.connect',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories',
    params: ProjectParams,
    body: ConnectSpecRepositoryBody,
    response: SpecProjectRepository,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.repositories.update': defineRoute({
    id: 'specs.repositories.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId',
    params: z.strictObject({ orgId: Id, projectId: Id, repositoryId: Id }),
    body: UpdateSpecRepositoryBody,
    response: SpecProjectRepository,
    auth: 'session',
    scope: 'org',
  }),
  'specs.repositories.disconnect': defineRoute({
    id: 'specs.repositories.disconnect',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId',
    params: z.strictObject({ orgId: Id, projectId: Id, repositoryId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.list': defineRoute({
    id: 'specs.specs.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/specs',
    params: ProjectParams,
    query: PageQuery,
    response: SpecsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.create': defineRoute({
    id: 'specs.specs.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/specs',
    params: ProjectParams,
    body: CreateSpecBody,
    response: Spec,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.getBySlug': defineRoute({
    id: 'specs.specs.getBySlug',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/specs/by-slug/:slug',
    params: z.strictObject({ orgId: Id, projectId: Id, slug: z.string().min(1).max(64) }),
    response: Spec,
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.get': defineRoute({
    id: 'specs.specs.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId',
    params: SpecParams,
    response: Spec,
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.update': defineRoute({
    id: 'specs.specs.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/specs/:specId',
    params: SpecParams,
    body: UpdateSpecBody,
    response: Spec,
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.delete': defineRoute({
    id: 'specs.specs.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/specs/:specId',
    params: SpecParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.restore': defineRoute({
    id: 'specs.specs.restore',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/restore',
    params: SpecParams,
    response: Spec,
    auth: 'session',
    scope: 'org',
  }),
  'specs.specs.listDeleted': defineRoute({
    id: 'specs.specs.listDeleted',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/deleted-specs',
    params: ProjectParams,
    query: PageQuery,
    response: DeletedSpecsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.document.get': defineRoute({
    id: 'specs.document.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId',
    params: DocumentParams,
    response: SpecDocument,
    auth: 'session',
    scope: 'org',
  }),
  'specs.document.markdown': defineRoute({
    id: 'specs.document.markdown',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/markdown',
    params: DocumentParams,
    /** `download=1` (SPC-13) answers with `Content-Disposition: attachment` and the file name the document has in a repository. */
    query: DocumentMarkdownQuery,
    response: { kind: 'stream', contentTypes: [SPEC_MARKDOWN_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  'specs.activity.list': defineRoute({
    id: 'specs.activity.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/activity',
    params: ProjectParams,
    query: SpecActivityQuery,
    response: SpecActivityPage,
    auth: 'session',
    scope: 'org',
  }),
} as const
