/**
 * System design documents and the links of every document (SPC-09 step 3). System design documents are made and
 * changed through SPC-08's project document routes (`specs-project-docs.ts`, `kind: 'system_design'`); these routes
 * read them and their links.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/design-documents   specs.designDocs.list       specs.document.read
 * GET  /api/v1/orgs/:orgId/documents/:documentId/links                  specs.designDocs.links      specs.document.read
 * GET  /api/v1/orgs/:orgId/documents/:documentId/backlinks              specs.designDocs.backlinks  specs.document.read
 * POST /api/v1/orgs/:orgId/documents/:documentId/links/check            specs.designDocs.check      specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/paths?q=
 *                                                                        specs.designDocs.paths      specs.project.view
 * PUT  /api/v1/orgs/:orgId/documents/:documentId/release                specs.designDocs.setRelease      specs.document.edit
 * GET  /api/v1/orgs/:orgId/documents/:documentId/mentions               specs.designDocs.mentions        specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/mentions?kind=&ref= specs.designDocs.mentionedIn     specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/mention-targets?q=&kind=
 *                                                                        specs.designDocs.mentionTargets  specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/design-components   specs.designDocs.components      specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/design-components/:name
 *                                                                        specs.designDocs.component       specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/design-categories   specs.designCategories.list      specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/design-categories   specs.designCategories.create    specs.project.manage
 * PATCH  /api/v1/orgs/:orgId/design-categories/:categoryId              specs.designCategories.update    specs.project.manage
 * DELETE /api/v1/orgs/:orgId/design-categories/:categoryId              specs.designCategories.delete    specs.project.manage
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/code-coverage       specs.designDocs.coverage        specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/links/elsewhere     specs.designDocs.elsewhere       specs.document.suggest
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/code-coverage/left-out
 *                                                                        specs.designDocs.coverageLeftOut specs.project.view
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-rules
 *                                                                        specs.codeRules.get          specs.project.view
 * PUT  /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-rules
 *                                                                        specs.codeRules.set          specs.repositories.manage
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-rules/note-seen
 *                                                                        specs.codeRules.noteSeen     specs.repositories.manage
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-areas
 *                                                                        specs.codeAreas.get          specs.project.view
 * PUT  /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-areas
 *                                                                        specs.codeAreas.set          specs.repositories.manage
 * PUT  /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-page
 *                                                                        specs.codePage.set           specs.repositories.manage
 *
 * The check asks for a check of the document's code links against its repository's default branch now (202: a job
 * runs it; the links route then shows the result), and the paths route gives the 50 best matches of `q` (1 to 200
 * characters) among the files and folders of a connected repository's default branch, for the link picker (60 a
 * minute per person). Both read GitHub, so both are off while the `specs.repo_sync` kill switch is (403
 * `feature_disabled`).
 *
 * A link is a plain relative Markdown link, as it works in the repository and on GitHub: relative to the document's
 * own file there (a system design document's export path; `<specs_root>/<slug>/<kind>.md` for a spec's documents;
 * `<steering_root>/<name>.md` for product and steering documents), with an optional line anchor `#L10` or `#L10-L20`.
 * `#[[file:path]]` and `#[[folder:path]]` references are relative to the repository root. A reference can name another
 * connected repository (RPO-1): `#[[file:owner/name//src/orders.ts#L10-L20]]`, two slashes between the repository's full
 * name and the path; every other link points into the document's own repository. A link to another document's
 * file is a `document` link; any other path a `code` link; a link with a scheme (`https:`, `mailto:`, …) is `external`
 * and is never fetched. Its `href` is stored as written: one that `isSafeHref` refuses (`javascript:`, `data:`) is
 * shown as text, never as a link.
 *
 * Mentions (DOC-4) are such links too, as `@` writes them: a document or one of its headings is the relative link to
 * its file (`…/requirements.md#session-timeout`); a work item, knowledge file, feedback item or theme is a link to its
 * address in the web app with its key (or the file's name) as text. `mentions` gives a document's mentions with what
 * they name now (the chips), `mentionedIn` the documents of a project that mention one of its items ("Mentioned in"),
 * and `mentionTargets` what `@` offers for a query.
 *
 * DOC-3: the ```component and ```model blocks of the project's documents (`@nexgile/spec-model/design-blocks`) make
 * its component registry: `components` lists every block that reads (a name defined twice is marked `duplicate`, a
 * warning and never a refusal), `component` one name's definitions. `#` in a document mentions one: a link to its
 * page in the web app (`…/design/components/<name>`) with `#<name>` as text, which "Mentioned in" lists like an item's.
 * A project's design categories (a name and a starting text, on top of the built-in scopes) are managed by its admins.
 *
 * Code coverage (BRN-2) says, for each connected repository, how many of the files the code index takes (text files
 * outside dependency and generated folders, `@nexgile/shared/codebase-index/file-rules`) at its default branch head are
 * linked from at least one live document's code links: the file itself, or a folder above it. The project's own
 * document folders and files are not code and are not counted. Folders are summarised to two levels, and the uncovered
 * ones are named: each top-level folder with no covered file, and each second-level one with none inside a top-level
 * folder that has some. Every other file has one reason why it is not counted (CIX-1, `leftOut`: the code index's
 * reasons, and `project_document`), counted by extension or folder, and `coverageLeftOut` names the files of one row, at
 * most 200. It reads GitHub like the path picker, so while `specs.repo_sync` is off it answers `paused`
 * without counts; the panel of the Design page and the agent's `get_code_coverage` tool give the same answer.
 *
 * Code rules (CIX-5): copied libraries and generated files that someone committed are not the repository's own code
 * (`@nexgile/shared/codebase-index/repository-rules`: folder names with a sign, file names, first lines,
 * `.gitattributes`, `.nexgileignore`). `codeRules.get` lists the folders those rules or the project's choices speak of;
 * `codeRules.set` makes a choice for one folder (`count` or `leave_out`; null goes back to the rules). The coverage,
 * the drift lists and the code index of the project's workspace follow it. Off with the `specs.code_rules` kill switch
 * (the list answers `enabled: false`, a choice 403 `feature_disabled`).
 *
 * Which folders are indexed first (RPO-6): a repository can have more files than the code index of a workspace has room
 * for. `codeAreas.get` answers the folders the project put first, how many of their files are indexed, and which folders
 * it could choose: those its documents link to, then those that changed most. `codeAreas.set` replaces the list
 * (`previous` is the list the person saw: 409 `conflict` when another one was saved meanwhile). Off with the
 * `specs.code_areas` kill switch, as above.
 *
 * Which character set mainframe files are in (CIX-9): `codePage.set` names the EBCDIC code page of a repository, or none.
 * The list of the project's repositories has it (`specs.repositories.list`). Off with the `specs.code_files` kill switch.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CODE_INDEX_AREAS, CodeIndexArea, CodePageSchema, LEFT_OUT_GROUPS, LEFT_OUT_REASONS, leftOutGroup, readAsText, REPOSITORY_SUBMODULES, RepositorySubmodule } from './code-index.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, OpenedAt, Timestamp } from './common.ts'
import { SPECS_REPOSITORY_PROVIDERS } from './git.ts'
import { RELEASE_LIMITS, RELEASE_REF_TYPES } from './limits-and-names.ts'
import { DESIGN_BLOCK_NAME_PATTERN } from './names-in-addresses.ts'
import { PROJECT_REPOSITORIES_MAX, SPEC_DOCUMENT_NAME_CHARS, SpecDocumentKindSchema } from './specs.ts'
import { DESIGN_EXPORT_PATH_CHARS, DesignScopeSchema } from './specs-project-docs.ts'

/** A design category's name (DOC-3): 1 to 60 characters, no control characters. */
export const DESIGN_CATEGORY_NAME_CHARS = 60
/** Characters of a design category's starting text (`@nexgile/spec-model/project-docs` `DESIGN_CATEGORY_TEXT_CHARS`). */
export const DESIGN_CATEGORY_TEXT_CHARS = 20_000

export const DOCUMENT_LINK_KINDS = ['code', 'document', 'external'] as const
export const DocumentLinkKindSchema = z.enum(DOCUMENT_LINK_KINDS)
export type DocumentLinkKind = z.infer<typeof DocumentLinkKindSchema>

/**
 * `ok`: the path is on the default branch (a line anchor within the file); `missing`: it is not (or the anchor is past
 * the last line); `outside_repo`: it leaves the repository root (never sent to GitHub); `unchecked`: not checked yet,
 * not checkable (an outside address, a link past the 500 checked, or into a repository that is not connected to the
 * project) or not visible in a truncated tree.
 */
export const DOCUMENT_LINK_STATUSES = ['ok', 'missing', 'outside_repo', 'unchecked'] as const
export const DocumentLinkStatusSchema = z.enum(DOCUMENT_LINK_STATUSES)
export type DocumentLinkStatus = z.infer<typeof DocumentLinkStatusSchema>

/** Characters of a repository's full name (`owner/name`, a GitLab project's path), as `repositories.full_name` stores it. */
const REPOSITORY_NAME_CHARS = 512

/** Limits of the links (the limits catalogue lists them). */
export const DESIGN_DOC_LIMITS = {
  /** Distinct links stored per document; the rest are not stored. */
  linksStored: 1000,
  /** Links checked against the repository per document; the rest stay `unchecked`. */
  linksChecked: 500,
  /** "Check again" requests a minute per person. */
  checksPerMinute: 6,
  /** Characters of a stored link (`href`); a longer one is not stored. */
  hrefChars: 2048,
  /** Links listed per document in one backlink. */
  backlinkHrefs: 20,
  /** Documents listed by the backlinks route. */
  backlinks: 500,
} as const

/**
 * RPO-1: the repository a link names, as written, and the project's connection to it. `id` is null while the project is
 * not connected to that repository: the link is `unchecked` then, whatever its path.
 */
export const LinkRepository = z.strictObject({ name: z.string().min(3).max(REPOSITORY_NAME_CHARS), id: Id.nullable() })
export type LinkRepository = z.infer<typeof LinkRepository>

export const DocumentLink = z.strictObject({
  id: Id,
  kind: DocumentLinkKindSchema,
  /** The link as written in the document. */
  href: z.string().min(1).max(DESIGN_DOC_LIMITS.hrefChars),
  /** The repository the link names; absent for a link into the document's own repository (`repositoryId` of the list). */
  repository: LinkRepository.optional(),
  /** The repository path it points at; null for an outside address or a path leaving the repository. */
  targetPath: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS).nullable(),
  /** The document whose file that path is (a `document` link). */
  targetDocumentId: Id.nullable(),
  lineFrom: z.number().int().min(1).nullable(),
  lineTo: z.number().int().min(1).nullable(),
  status: DocumentLinkStatusSchema,
  /** The default branch commit the status was read at. */
  checkedCommitSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  checkedAt: Timestamp.nullable(),
  /** SGN-7: it leads to a document outside the part of the project that the caller may open; what it is is not said. */
  closed: z.literal(true).optional(),
  /**
   * Where a code link opens: the file, at the lines it names, on the page of its repository's host (or of the import in the web app). At
   * the commit it was found at; on the default branch until a check looked. Absent when it was not found, and when nobody can say.
   */
  url: z.string().max(4096).regex(/^https?:\/\//).optional(),
  /** The document a `document` link opens: a spec's (`specSlug`), or one of the project's own (`name`). */
  document: z.strictObject({ kind: SpecDocumentKindSchema, name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(), specSlug: z.string().max(64).nullable() }).optional(),
})
export type DocumentLink = z.infer<typeof DocumentLink>

/** RPO-2.1: the host a repository is on, for the words that name it; absent for a GitHub repository. */
const RepositoryHost = z.enum(SPECS_REPOSITORY_PROVIDERS).optional()

/**
 * Why the last check of a document's links failed (its links keep their last status). RPO-2.1, RPO-3.2 and RPO-4: for a
 * repository on GitLab, Azure DevOps or Bitbucket, `host_unavailable` (it did not answer), `access_refused` (it refuses the
 * connection's credential), `missing_scope` (GitLab's token lacks `read_api`, Bitbucket's `repository`, or the application may
 * not read in Azure DevOps) and `reading_files` (its list of files is being read; the links are checked after that);
 * `not_supported` for a repository whose host is not read. RPO-10: for a document that describes a release,
 * `release_not_found` (its branch, tag or commit is not in the repository any more, or the release was deleted) and
 * `release_without_code` (the release names none in this repository).
 */
export const LINK_CHECK_ERRORS = [
  'github_unavailable',
  'host_unavailable',
  'rate_limited',
  'installation_suspended',
  'installation_removed',
  'repository_removed',
  'access_refused',
  'missing_scope',
  'reading_files',
  'not_supported',
  'no_repository',
  'release_not_found',
  'release_without_code',
] as const
export const LinkCheckErrorSchema = z.enum(LINK_CHECK_ERRORS)
export type LinkCheckError = z.infer<typeof LinkCheckErrorSchema>

/** RPO-1: the last check of a document's links into one repository they name. */
export const RepositoryLinkCheck = z.strictObject({
  /** The project's connection, and the repository's full name on its host now. */
  repositoryId: Id,
  fullName: z.string().min(1).max(REPOSITORY_NAME_CHARS),
  provider: RepositoryHost,
  checkedAt: Timestamp.nullable(),
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  attemptedAt: Timestamp.nullable(),
  error: LinkCheckErrorSchema.nullable(),
})
export type RepositoryLinkCheck = z.infer<typeof RepositoryLinkCheck>

/** The last check of a document's links against its repository's default branch, or the code of the release it describes. */
export const LinkCheckState = z.strictObject({
  repositoryId: Id.nullable(),
  provider: RepositoryHost,
  /** When the last check succeeded, and the commit it read (null when no link points into the document's own repository). */
  checkedAt: Timestamp.nullable(),
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  /** RPO-1: the checks against the other repositories the document's links name; absent when they name none. */
  others: z.array(RepositoryLinkCheck).max(DESIGN_DOC_LIMITS.linksStored).optional(),
  /** When a check was last tried. */
  attemptedAt: Timestamp.nullable(),
  /** When the next check runs: one queued after a change (the end of its minute), by "Check again", or a retry. */
  nextCheckAt: Timestamp.nullable(),
  error: LinkCheckErrorSchema.nullable(),
  /**
   * True while checks are switched off (`specs.repo_sync`; for a document that describes a release `specs.code_releases`
   * too): "Link checks are paused".
   */
  paused: z.boolean(),
})
export type LinkCheckState = z.infer<typeof LinkCheckState>

/** RPO-10: the release a document describes. A deleted one stays until a person chooses another, or none. */
export const DocumentRelease = z.strictObject({ id: Id, name: z.string().max(RELEASE_LIMITS.nameChars), deleted: z.boolean() })
export type DocumentRelease = z.infer<typeof DocumentRelease>

export const SetDocumentReleaseBody = z.strictObject({ releaseId: Id.nullable() })
export type SetDocumentReleaseBody = z.infer<typeof SetDocumentReleaseBody>

export const DocumentReleaseAnswer = z.strictObject({ release: DocumentRelease.nullable() })
export type DocumentReleaseAnswer = z.infer<typeof DocumentReleaseAnswer>

export const DocumentLinkList = z.strictObject({
  items: z.array(DocumentLink).max(DESIGN_DOC_LIMITS.linksStored),
  check: LinkCheckState,
  /** RPO-10: the release whose code the links are checked at; null for a document of the project as it is today. Absent for a document that can have none, and while `specs.code_releases` is off for one without. */
  release: DocumentRelease.nullable().optional(),
  /** The document's own file in its repository, which its relative links start from (the link picker); null without one. */
  filePath: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS).nullable(),
  /** The connected repository its code links point into (a system design document's own, else the project's first); the path picker searches it. */
  repositoryId: Id.nullable(),
})
export type DocumentLinkList = z.infer<typeof DocumentLinkList>

/** Counts of a document's links: by kind, and the code and document links by status. */
export const DocumentLinkCounts = z.strictObject({
  code: z.number().int().min(0),
  document: z.number().int().min(0),
  external: z.number().int().min(0),
  ok: z.number().int().min(0),
  missing: z.number().int().min(0),
  outsideRepo: z.number().int().min(0),
  unchecked: z.number().int().min(0),
})
export type DocumentLinkCounts = z.infer<typeof DocumentLinkCounts>

export const DesignDocumentSummary = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  scope: DesignScopeSchema,
  exportPath: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS),
  repositoryId: Id.nullable(),
  revision: z.number().int().min(1),
  links: DocumentLinkCounts,
  /** When its links were last checked (null before the first check). */
  checkedAt: Timestamp.nullable(),
  /** RPO-10: the release it describes; absent for a document of the project as it is today. */
  release: DocumentRelease.optional(),
  /** A `category` document's category and its name now (DOC-3); null for the other scopes and once it was deleted. */
  categoryId: Id.nullable(),
  categoryName: z.string().max(DESIGN_CATEGORY_NAME_CHARS).nullable(),
  /** MAP-4: the feature that a `feature` document is the design of, and its title now; absent for the other scopes and once it is gone. */
  featureId: Id.optional(),
  featureTitle: z.string().max(200).optional(),
  /** A decision's status and date as its text says them (DOC-3's decision log); null for the other scopes. */
  decision: z.strictObject({ status: z.string().max(40).nullable(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }).nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type DesignDocumentSummary = z.infer<typeof DesignDocumentSummary>

/**
 * RPO-1: the links of the project's documents that are missing in the document's own repository, while the project has
 * another one connected that may hold them (`specs.designDocs.elsewhere` looks).
 */
export const MissingHere = z.strictObject({ links: z.number().int().min(1), documents: z.number().int().min(1) })
export type MissingHere = z.infer<typeof MissingHere>

export const DesignDocumentList = z.strictObject({
  items: z.array(DesignDocumentSummary).max(1000),
  /** Absent when there is nothing to look up in another repository. */
  missingHere: MissingHere.optional(),
})
export type DesignDocumentList = z.infer<typeof DesignDocumentList>

export const ListDesignDocsQuery = z.strictObject({
  scope: DesignScopeSchema.optional(),
})

/** A document whose links point at this one ("Linked from"). */
export const Backlink = z.strictObject({
  documentId: Id,
  kind: SpecDocumentKindSchema,
  title: z.string().max(200),
  /** A project document's name; null for a spec's document. */
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  specId: Id.nullable(),
  specSlug: z.string().max(64).nullable(),
  specTitle: z.string().max(200).nullable(),
  /** Its links to this document, as written (at most 20). */
  links: z
    .array(z.strictObject({ href: z.string().min(1).max(DESIGN_DOC_LIMITS.hrefChars), lineFrom: z.number().int().min(1).nullable(), lineTo: z.number().int().min(1).nullable() }))
    .max(DESIGN_DOC_LIMITS.backlinkHrefs),
})
export type Backlink = z.infer<typeof Backlink>

export const BacklinkList = z.strictObject({
  items: z.array(Backlink).max(DESIGN_DOC_LIMITS.backlinks),
})
export type BacklinkList = z.infer<typeof BacklinkList>

/** The answer to "check again now": the check as it stands; the job's result shows in the links route. */
export const LinkCheckStarted = z.strictObject({
  check: LinkCheckState,
})
export type LinkCheckStarted = z.infer<typeof LinkCheckStarted>

/** Limits of the path picker (the limits catalogue lists them). */
export const REPOSITORY_PATH_LIMITS = {
  /** Characters of a query. */
  queryChars: 200,
  /** Paths in one answer. */
  results: 50,
  /** Searches a minute per person. */
  searchesPerMinute: 60,
} as const

export const RepositoryPathsQuery = z.strictObject({
  q: z.string().min(1).max(REPOSITORY_PATH_LIMITS.queryChars),
})

export const REPOSITORY_PATH_TYPES = ['file', 'folder'] as const

export const RepositoryPath = z.strictObject({
  path: z.string().min(1).max(4096),
  type: z.enum(REPOSITORY_PATH_TYPES),
})
export type RepositoryPath = z.infer<typeof RepositoryPath>

export const RepositoryPathList = z.strictObject({
  /** The best matches first. */
  items: z.array(RepositoryPath).max(REPOSITORY_PATH_LIMITS.results),
  /** The default branch commit searched. */
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/),
  /** GitHub listed only part of the repository's files (over 100,000): some paths cannot be found. */
  truncated: z.boolean(),
})
export type RepositoryPathList = z.infer<typeof RepositoryPathList>

// ---- code coverage (BRN-2) ----

/** Limits of code coverage (the limits catalogue lists them). */
export const CODE_COVERAGE_LIMITS = {
  /** Connected repositories counted in one answer, the first connected ones; `notCounted` says how many there are beside them. */
  repositories: 50,
  /** Folder rows (two levels) per repository. */
  folders: 500,
  /** Uncovered folders named per repository. */
  uncovered: 200,
  /** Files named for one row of what was left out. */
  leftOutFiles: 200,
  /** RPO-10: calls that read a release's list of files, of a host that gives it in pages (GitLab: 100 files each); past them it is `truncated`. */
  releasePages: 100,
  /** Requests a minute per person (each may ask GitHub for each repository's default branch head). */
  requestsPerMinute: 30,
} as const

/** Why a file is not counted: why the code index does not take it, it is one of the project's own documents, or it is a test (DBR-7). */
export const COVERAGE_LEFT_OUT_REASONS = [...LEFT_OUT_REASONS, 'project_document', 'tests'] as const
export const CoverageLeftOutReasonSchema = z.enum(COVERAGE_LEFT_OUT_REASONS)
export type CoverageLeftOutReason = z.infer<typeof CoverageLeftOutReasonSchema>

/**
 * Why a repository has no counts: `paused` (`specs.repo_sync`, or `specs.gitlab_code` for a GitLab repository, is off),
 * `not_supported` (neither a GitHub nor a GitLab repository), or why its host could not be read, as for a link check.
 */
export const CODE_COVERAGE_ERRORS = [
  'paused',
  'not_supported',
  'github_unavailable',
  'host_unavailable',
  'rate_limited',
  'installation_suspended',
  'installation_removed',
  'repository_removed',
  'access_refused',
  'missing_scope',
  'reading_files',
] as const
export const CodeCoverageErrorSchema = z.enum(CODE_COVERAGE_ERRORS)
export type CodeCoverageError = z.infer<typeof CodeCoverageErrorSchema>

/** RPO-10: why a repository has no counts of a release: as above, or as for a link check of a document about it. */
export const RELEASE_COVERAGE_ERRORS = [...CODE_COVERAGE_ERRORS, 'release_not_found', 'release_without_code'] as const
export const ReleaseCoverageErrorSchema = z.enum(RELEASE_COVERAGE_ERRORS)
export type ReleaseCoverageError = z.infer<typeof ReleaseCoverageErrorSchema>

const FileCount = z.number().int().min(0)

/** The files that are not counted, by reason and by extension or folder, the most first. */
export const CoverageLeftOut = z.strictObject({
  files: FileCount,
  groups: z.array(leftOutGroup(COVERAGE_LEFT_OUT_REASONS)).max(LEFT_OUT_GROUPS),
  asText: readAsText,
  /** More than 5 % of the repository's files are of a type nothing here reads: its figure says less than it seems. */
  manyUnknown: z.boolean(),
})
export type CoverageLeftOut = z.infer<typeof CoverageLeftOut>

/** Code files and how many of them the documents' code links cover. */
export const CoverageCounts = z.strictObject({ files: FileCount, covered: FileCount })
export type CoverageCounts = z.infer<typeof CoverageCounts>

export const CoverageFolder = z.strictObject({
  path: z.string().min(1).max(4096),
  /** 1: a folder at the repository's root; 2: a folder inside one. */
  depth: z.union([z.literal(1), z.literal(2)]),
  files: FileCount,
  covered: FileCount,
})
export type CoverageFolder = z.infer<typeof CoverageFolder>

export const RepositoryCoverage = z.strictObject({
  /** The project's connection (`spec_project_repositories`), as in the links route. */
  repositoryId: Id,
  fullName: z.string().min(1).max(REPOSITORY_NAME_CHARS),
  provider: RepositoryHost,
  defaultBranch: z.string().max(255).nullable(),
  /** RPO-10: what the release asked for names in this repository; absent for the default branch. */
  release: z.strictObject({ type: z.enum(RELEASE_REF_TYPES), name: z.string().max(RELEASE_LIMITS.refChars) }).optional(),
  /** The commit counted: the default branch's, or the release's (for GitLab the last one whose files were read); null with an error. */
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  /** The repository's code files without its tests, and how many are covered; null with an error. */
  files: FileCount.nullable(),
  covered: FileCount.nullable(),
  /** The code files at the repository's root, in no folder; null with an error. */
  rootFiles: CoverageCounts.nullable(),
  /** Its other files, each with one reason (submodules and symbolic links are no files); null with an error. */
  leftOut: CoverageLeftOut.nullable(),
  /**
   * How much of it was counted before copied libraries and generated files were left out: whole folders, and all files.
   * Null when nothing was, or the note about it was put away (`specs.codeRules.noteSeen`).
   */
  newlyLeftOut: z.strictObject({ folders: FileCount, files: FileCount }).nullable(),
  /** The live documents whose code links cover at least one of its files; null with an error. */
  documents: FileCount.nullable(),
  /** The code links of the project's live documents into this repository (whatever they point at). */
  links: FileCount,
  /** Two levels of folders with code files, each top-level folder followed by its folders, by name. */
  folders: z.array(CoverageFolder).max(CODE_COVERAGE_LIMITS.folders),
  /** There were more folders than listed: the top-level ones are listed first. */
  foldersTruncated: z.boolean(),
  /** The uncovered folders by name (see the file comment). */
  uncovered: z.array(z.string().min(1).max(4096)).max(CODE_COVERAGE_LIMITS.uncovered),
  uncoveredTruncated: z.boolean(),
  /** Only part of the repository's files was listed: the counts are of those. */
  truncated: z.boolean(),
  /**
   * RPO-6: how much of it the code search holds, when there is not room for all files: so many of `total` (null when
   * nobody said), and the folders that come first with their files. Null when it holds all, or nothing is known of it.
   */
  partlyIndexed: z.strictObject({ files: FileCount, total: FileCount.nullable(), areas: z.array(CodeIndexArea).max(CODE_INDEX_AREAS) }).nullable(),
  /**
   * RPO-11: the repository's submodules, by folder. The files of one that is `read` count in its own repository, which is
   * connected too; of the others only this is known. Absent when there are none, and while they are switched off.
   */
  submodules: z.array(RepositorySubmodule).max(REPOSITORY_SUBMODULES).optional(),
  error: ReleaseCoverageErrorSchema.nullable(),
})
export type RepositoryCoverage = z.infer<typeof RepositoryCoverage>

export const CodeCoverage = z.strictObject({
  /** The project's connected repositories, in the order they were connected. */
  repositories: z.array(RepositoryCoverage).max(CODE_COVERAGE_LIMITS.repositories),
  /** Connected repositories past the limit: they are in no figure of this answer. Absent when there are none. */
  notCounted: z.number().int().min(1).max(PROJECT_REPOSITORIES_MAX).optional(),
  /** Over the repositories that were counted; `documents` counts each document once. */
  totals: z.strictObject({ files: FileCount, covered: FileCount, documents: FileCount }),
  /** RPO-10: the release asked for: its own documents against the code it names. Absent for the project as it is today. */
  release: DocumentRelease.optional(),
  /** True while `specs.repo_sync` is off for the organisation: nothing is counted. */
  paused: z.boolean(),
})
export type CodeCoverage = z.infer<typeof CodeCoverage>

/** RPO-10: a release (`specs.releases`) whose documents are counted against the code it names. */
export const CodeCoverageQuery = z.strictObject({ release: Id.optional() })

/**
 * One row of `leftOut.groups`: without `label`, the reason's files that no other row of it names. `as_text` with a label
 * is a row of `leftOut.asText`.
 */
export const CoverageLeftOutQuery = z.strictObject({
  repositoryId: Id,
  reason: z.enum([...COVERAGE_LEFT_OUT_REASONS, 'as_text']),
  label: z.string().max(100).optional(),
  release: Id.optional(),
})
export type CoverageLeftOutRow = Omit<z.infer<typeof CoverageLeftOutQuery>, 'repositoryId' | 'release'>

export const CoverageLeftOutFiles = z.strictObject({
  /** The first files by path. */
  items: z.array(z.strictObject({ path: z.string().min(1).max(4096), size: FileCount.nullable() })).max(CODE_COVERAGE_LIMITS.leftOutFiles),
  /** All files of the row. */
  files: FileCount,
  /** The commit they were read at: the default branch's, or the release's. */
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/),
})
export type CoverageLeftOutFiles = z.infer<typeof CoverageLeftOutFiles>

/** Limits of `specs.designDocs.elsewhere`. */
export const ELSEWHERE_LIMITS = {
  /** Documents that get suggestions in one request; `more` says that there are others. */
  documents: 25,
  /** Requests a minute per person. */
  requestsPerMinute: 6,
  /** Characters of a suggestion's note. */
  noteChars: 1000,
} as const

const LinkCount = z.number().int().min(0)

/** RPO-1: what the project's missing links came to in its other repositories: the ones found in one are suggestions now. */
export const LinksElsewhere = z.strictObject({
  suggestions: LinkCount,
  /** Documents that got a suggestion. */
  documents: LinkCount,
  /** Paths (counted for each document) found in one other repository, in several (nothing is suggested), and in none. */
  found: LinkCount,
  several: LinkCount,
  nowhere: LinkCount,
  /** Documents left alone, since their suggestions of an earlier request wait for a review. */
  waiting: LinkCount,
  /** Links were found for more documents than one request writes to: ask again. */
  more: z.boolean(),
  /** The connected repositories that could not be read. */
  notRead: z.array(z.strictObject({ fullName: z.string().min(1).max(REPOSITORY_NAME_CHARS), provider: RepositoryHost, error: CodeCoverageErrorSchema })).max(PROJECT_REPOSITORIES_MAX),
})
export type LinksElsewhere = z.infer<typeof LinksElsewhere>

/**
 * The whole percentage of `covered` in `files`, rounded down, so 100 only when every file is covered; 0 without files.
 * The panel, the agent's tool and its report show this one.
 */
export const coveredPercent = (covered: number, files: number): number => (files <= 0 ? 0 : Math.floor((covered * 100) / files))

// ---- which folders are the repository's own code (CIX-5) ----

export const CODE_RULE_LIMITS = {
  /** Folder choices of one connected repository. */
  choices: 100,
  /** Characters of a folder's path. */
  folderChars: 1000,
  /** Folders in one answer: the ones with a choice first, then the ones with the most files. */
  folders: 200,
  requestsPerMinute: 30,
} as const

/** What decided about a folder's files (`repository-rules.ts`' `RULE_CAUSES`, without `type`; a test compares both). */
export const CODE_RULE_CAUSES = ['always', 'ignore_file', 'setting', 'attributes', 'folder', 'file_name', 'header'] as const
export type CodeRuleCause = (typeof CODE_RULE_CAUSES)[number]
/** What shows that a folder is copied or generated (`FOLDER_SIGNS`; a test compares both). */
export const CODE_RULE_SIGNS = ['name', 'library_list', 'libraries', 'minified', 'built'] as const
export const CODE_RULE_CHOICES = ['count', 'leave_out'] as const
export type CodeRuleChoice = (typeof CODE_RULE_CHOICES)[number]

export const CodeRuleFolder = z.strictObject({
  /** From the repository's root; '' for the files at the root itself. */
  path: z.string().max(4096),
  /** Why its files are left out; null when a choice counts them. */
  reason: z.enum(LEFT_OUT_REASONS).nullable(),
  cause: z.enum(CODE_RULE_CAUSES),
  /** For `folder`: what shows it. */
  sign: z.enum(CODE_RULE_SIGNS).nullable(),
  /** The files left out here for this cause; for a counted folder, all its files. */
  files: FileCount,
  /** Those of them that are text files the code index would take. */
  code: FileCount,
  /** Only some of the folder's files, not all of them. */
  partial: z.boolean(),
  /** The project's choice for this very folder. */
  choice: z.enum(CODE_RULE_CHOICES).nullable(),
})
export type CodeRuleFolder = z.infer<typeof CodeRuleFolder>

export const CodeRules = z.strictObject({
  repositoryId: Id,
  provider: RepositoryHost,
  /** False while `specs.code_rules` is off for the organisation: nothing here holds. */
  enabled: z.boolean(),
  /** The default branch commit the folders were read at; null with an error. */
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  folders: z.array(CodeRuleFolder).max(CODE_RULE_LIMITS.folders),
  foldersTruncated: z.boolean(),
  /** Only part of the repository's files was listed. */
  truncated: z.boolean(),
  /** Why the folders could not be read; the ones with a choice are listed all the same, without counts. */
  error: CodeCoverageErrorSchema.nullable(),
})
export type CodeRules = z.infer<typeof CodeRules>

export const SetCodeRuleBody = z.strictObject({
  /** The folder from the repository's root, with `/`. */
  folder: z.string().min(1).max(CODE_RULE_LIMITS.folderChars),
  /** Null: no choice, so the rules decide. */
  choice: z.enum(CODE_RULE_CHOICES).nullable(),
})
export type SetCodeRuleBody = z.infer<typeof SetCodeRuleBody>

// ---- which folders are indexed first (RPO-6) ----

export const CODE_AREA_LIMITS = {
  /** Folders one connected repository can put first. */
  areas: 50,
  /** Folders proposed at once. */
  proposed: 20,
  /** So many files of a repository are indexed on every workspace, so a smaller one needs no list. */
  alwaysIndexed: 20_000,
  requestsPerMinute: 30,
} as const

/** Why a folder is proposed: documents of the project link to files in it, or its files changed most in the last year. */
export const CODE_AREA_REASONS = ['documents', 'changes'] as const
export type CodeAreaReason = (typeof CODE_AREA_REASONS)[number]

const AreaFolder = z.string().min(1).max(CODE_RULE_LIMITS.folderChars)

export const CodeArea = z.strictObject({
  path: AreaFolder,
  /** Its files that the code index would take, without those of the folders before it; null while they are not known. */
  files: FileCount.nullable(),
  /** Those of them that are indexed; null while no workspace said so with this very list. */
  indexed: FileCount.nullable(),
})
export type CodeArea = z.infer<typeof CodeArea>

export const ProposedCodeArea = z.strictObject({
  path: AreaFolder,
  files: FileCount,
  reason: z.enum(CODE_AREA_REASONS),
  /** Files in it that the project's documents link to. */
  linked: FileCount,
  /** How often files in it changed in the last year; null while no workspace counted that. */
  changes: FileCount.nullable(),
})
export type ProposedCodeArea = z.infer<typeof ProposedCodeArea>

export const CodeAreas = z.strictObject({
  repositoryId: Id,
  provider: RepositoryHost,
  /** False while `specs.code_areas` is off for the organisation: nothing here holds. */
  enabled: z.boolean(),
  /** The default branch commit the files were counted at; null with an error. */
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  /** The repository's files that the code index would take. */
  files: FileCount.nullable(),
  /** The folders the project put first, in their order. */
  areas: z.array(CodeArea).max(CODE_AREA_LIMITS.areas),
  /** What it could put first: nothing while all files have room, or are not known. */
  proposed: z.array(ProposedCodeArea).max(CODE_AREA_LIMITS.proposed),
  /** What the project's agent workspace holds, else the workspace that was heard last; null before any indexed it. */
  index: z.strictObject({ files: FileCount, truncated: z.boolean() }).nullable(),
  /** Only part of the repository's files was listed. */
  truncated: z.boolean(),
  /** Why the files could not be counted; the folders are listed all the same. */
  error: CodeCoverageErrorSchema.nullable(),
})
export type CodeAreas = z.infer<typeof CodeAreas>

export const SetCodeAreasBody = z.strictObject({
  /** The folders from the repository's root, with `/`, the one to index first at the top. Empty: none comes first. */
  folders: z.array(AreaFolder).max(CODE_AREA_LIMITS.areas),
  /** The list as it was read. */
  previous: z.array(AreaFolder).max(CODE_AREA_LIMITS.areas),
})
export type SetCodeAreasBody = z.infer<typeof SetCodeAreasBody>

// ---- the character set of mainframe files (CIX-9) ----

export const RepositoryCodePage = z.strictObject({
  repositoryId: Id,
  /** The EBCDIC code page; null for none: such files are then left out as no text. */
  codePage: CodePageSchema.nullable(),
})
export type RepositoryCodePage = z.infer<typeof RepositoryCodePage>

export const SetCodePageBody = z.strictObject({ codePage: CodePageSchema.nullable() })
export type SetCodePageBody = z.infer<typeof SetCodePageBody>

// ---- mentions (DOC-4) ----

/** Limits of mentions (the limits catalogue lists them). */
export const MENTION_LIMITS = {
  /** Item mentions stored per document (one per item). */
  stored: 1000,
  /** Links to other documents a document's chips resolve. */
  documentChips: 1000,
  /** Documents listed under "Mentioned in". */
  mentionedIn: 500,
  /** Matches of each kind the picker offers. */
  targetsPerKind: 8,
  /** Characters of the picker's query. */
  queryChars: 200,
} as const

/** What `@` can name: a document (or one of its headings), or an item of the project; `#` a component or model (DOC-3). */
export const MENTION_TARGET_KINDS = ['document', 'work_item', 'knowledge', 'feedback', 'theme', 'component'] as const
export const MentionTargetKindSchema = z.enum(MENTION_TARGET_KINDS)
export type MentionTargetKind = z.infer<typeof MentionTargetKindSchema>

/** The items a mention can name (not a document). */
export const MENTION_ITEM_KINDS = ['work_item', 'knowledge', 'feedback', 'theme', 'component'] as const
export const MentionItemKindSchema = z.enum(MENTION_ITEM_KINDS)

/** An item's key (`NEX-41`, `FB-7`, `THM-2`), a knowledge file's id or a component's name (its key in lower case, in a chip). */
const MentionRef = z.string().min(1).max(256)

/** A mention in a document, with what it names now (its chip). */
export const DocumentMention = z.strictObject({
  /** The link as written. */
  href: z.string().min(1).max(DESIGN_DOC_LIMITS.hrefChars),
  target: MentionTargetKindSchema,
  /** The item's key, or the knowledge file's id; null for a document. */
  ref: MentionRef.nullable(),
  /** A document mention: the document, and where the web app shows it. */
  documentId: Id.nullable(),
  documentKind: SpecDocumentKindSchema.nullable(),
  documentName: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  specSlug: z.string().max(64).nullable(),
  /** A heading link: the heading's slug. */
  heading: z.string().max(1000).nullable(),
  /** The item's title (a knowledge file's name) or the document's title now; null when the item is gone. */
  title: z.string().max(1000).nullable(),
  /** A document of a spec: the spec's title now. The document's own ("Requirements") says nothing of which spec it is. */
  specTitle: z.string().max(1000).optional(),
  /**
   * The item's status now (a work item's, feedback item's, theme's or knowledge file's; a component's kind, `component`
   * or `model`); null for a document.
   */
  status: z.string().max(32).nullable(),
  /** False: the item or the document is gone, or the heading is no longer in the document (a broken link). */
  found: z.boolean(),
  /** SGN-7: what it names is not in the reader's part of the project, or is gone: they cannot open it, and are told nothing of it. */
  closed: z.literal(true).optional(),
  /** SRC-8: a knowledge file of a source that is not shared with this project any more. */
  notShared: z.literal(true).optional(),
})
export type DocumentMention = z.infer<typeof DocumentMention>

export const DocumentMentionList = z.strictObject({
  items: z.array(DocumentMention).max(MENTION_LIMITS.stored + MENTION_LIMITS.documentChips),
})
export type DocumentMentionList = z.infer<typeof DocumentMentionList>

export const MentionedInQuery = z.strictObject({
  kind: MentionItemKindSchema,
  ref: MentionRef,
})

export const MentionTargetsQuery = z.strictObject({
  q: z.string().trim().min(1).max(MENTION_LIMITS.queryChars),
  kind: MentionTargetKindSchema.optional(),
})

/** Something `@` (or `#`: a component) offers. */
export const MentionTarget = z.strictObject({
  kind: MentionTargetKindSchema,
  /** The item's key, the knowledge file's id or the component's name; null for a document. */
  ref: MentionRef.nullable(),
  documentId: Id.nullable(),
  documentKind: SpecDocumentKindSchema.nullable(),
  documentName: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  specSlug: z.string().max(64).nullable(),
  /** The spec's title; for a component, the title of the document that defines it. */
  specTitle: z.string().max(200).nullable(),
  /** The document's or item's title, the knowledge file's name, or the component's name. */
  title: z.string().max(1000),
  status: z.string().max(32).nullable(),
  /** A document's file in the repository, which a relative link points at; null for an item. */
  path: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS).nullable(),
  /**
   * AGT-4.3: a work item's, feedback item's, theme's or knowledge file's id, which Ask the agent's references name;
   * null (or absent) for a document (its `documentId`) and a component.
   */
  itemId: Id.nullable().optional(),
  /** A knowledge file of the whole organisation, not of this project; absent for every other. */
  ofOrganisation: z.literal(true).optional(),
})
export type MentionTarget = z.infer<typeof MentionTarget>

export const MentionTargetList = z.strictObject({
  items: z.array(MentionTarget).max(MENTION_LIMITS.targetsPerKind * MENTION_TARGET_KINDS.length),
  /** The kinds of which more match than are given: more of the name finds the others. */
  more: z.array(MentionTargetKindSchema).optional(),
})
export type MentionTargetList = z.infer<typeof MentionTargetList>

// ---- the component registry and design categories (DOC-3) ----

/** Limits of the registry and the categories (the limits catalogue lists them). */
export const DESIGN_REGISTRY_LIMITS = {
  /** Blocks the registry lists for a project. */
  entries: 5000,
  /** Definitions of one name listed. */
  definitions: 50,
  /** Design categories of a project. */
  categoriesPerProject: 50,
  /** Components named under "Used by" of one block. */
  usedBy: 20,
} as const

export const DESIGN_BLOCK_KINDS = ['component', 'model', 'integration'] as const
export const DesignBlockKindSchema = z.enum(DESIGN_BLOCK_KINDS)
export type DesignBlockKindName = z.infer<typeof DesignBlockKindSchema>

export const DesignBlockName = z.string().regex(DESIGN_BLOCK_NAME_PATTERN)

/**
 * DSI-3: what the sheet of an outside system should answer, by its keys (`@nexgile/spec-model/design-blocks`
 * `INTEGRATION_QUESTIONS`; a test keeps them equal).
 */
export const INTEGRATION_QUESTIONS = [
  'purpose',
  'owner',
  'contact',
  'contract',
  'sign_in',
  'test_system',
  'test_data',
  'limits',
  'personal_data',
  'when_slow',
  'when_wrong',
  'when_down',
  'costs',
  'contract_end',
] as const
export type IntegrationQuestion = (typeof INTEGRATION_QUESTIONS)[number]

/** A block of the registry: its name and kind, and the document and place that define it. */
export const DesignComponentEntry = z.strictObject({
  name: DesignBlockName,
  kind: DesignBlockKindSchema,
  documentId: Id,
  documentKind: SpecDocumentKindSchema,
  documentName: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  documentTitle: z.string().max(200),
  specSlug: z.string().max(64).nullable(),
  specTitle: z.string().max(200).nullable(),
  /** Its place among the document's design blocks, from 0. */
  position: z.number().int().min(0),
  /** The line of its opening fence in the document, from 1. */
  line: z.number().int().min(1),
  /** Another block of the project has the same name (in any case): a warning on both. */
  duplicate: z.boolean(),
  /** DSI-3: the components whose `depends_on` names it, by name (the first {@link DESIGN_REGISTRY_LIMITS}.usedBy). */
  usedBy: z.array(DesignBlockName).max(DESIGN_REGISTRY_LIMITS.usedBy),
  /** DSI-3: what an integration's sheet does not answer yet; empty for the other kinds. */
  missing: z.array(z.enum(INTEGRATION_QUESTIONS)).max(INTEGRATION_QUESTIONS.length),
})
export type DesignComponentEntry = z.infer<typeof DesignComponentEntry>

export const DesignComponentList = z.strictObject({
  items: z.array(DesignComponentEntry).max(DESIGN_REGISTRY_LIMITS.entries),
  /** DSI-3: whether the sheets of outside systems are listed (`specs.integration_sheets`; off: none is in `items`). */
  integrations: z.boolean(),
})
export type DesignComponentList = z.infer<typeof DesignComponentList>

const BlockText = z.string().max(2000)

/** MAP-1: what a component is as a part of the system (`PART_KINDS` of `@nexgile/spec-model/design-blocks`; a test compares both). */
export const COMPONENT_PART_KINDS = ['person', 'application', 'service', 'job', 'store', 'outside', 'piece'] as const
export type ComponentPartKind = (typeof COMPONENT_PART_KINDS)[number]

/** What a block says (`@nexgile/spec-model/design-blocks` `DesignBlock` without its name). */
export const DesignBlockDetails = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('component'),
    responsibility: BlockText.nullable(),
    interfaces: z.array(BlockText).max(100),
    dependsOn: z.array(BlockText).max(100),
    owner: BlockText.nullable(),
    // MAP-1: only there when the block says them
    title: BlockText.optional(),
    part: z.enum(COMPONENT_PART_KINDS).optional(),
    partOf: BlockText.optional(),
    code: z.array(BlockText).max(100).optional(),
    dependsFor: z.array(z.strictObject({ on: BlockText, word: BlockText })).max(100).optional(),
    // DGN-1: the places that an agent concluded the part from, until somebody confirms it
    concludedFrom: z.array(BlockText).max(100).optional(),
  }),
  z.strictObject({ kind: z.literal('model'), fields: z.array(z.strictObject({ name: BlockText, type: BlockText, note: BlockText.nullable() })).max(200) }),
  // DSI-3
  z.strictObject({
    kind: z.literal('integration'),
    purpose: BlockText.nullable(),
    owner: BlockText.nullable(),
    contact: BlockText.nullable(),
    contract: BlockText.nullable(),
    signIn: BlockText.nullable(),
    testSystem: BlockText.nullable(),
    testData: BlockText.nullable(),
    limits: z.array(BlockText).max(100),
    personalData: z.array(BlockText).max(100),
    whenSlow: BlockText.nullable(),
    whenWrong: BlockText.nullable(),
    whenDown: BlockText.nullable(),
    costs: BlockText.nullable(),
    contractEnd: BlockText.nullable(),
    found: z.array(z.strictObject({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: BlockText })).max(100),
  }),
])
export type DesignBlockDetails = z.infer<typeof DesignBlockDetails>

export const DesignComponentDefinition = DesignComponentEntry.extend({ details: DesignBlockDetails })
export type DesignComponentDefinition = z.infer<typeof DesignComponentDefinition>

/** One name of the registry: the blocks that define it (none when no live document does). */
export const DesignComponentDetail = z.strictObject({
  name: DesignBlockName,
  definitions: z.array(DesignComponentDefinition).max(DESIGN_REGISTRY_LIMITS.definitions),
})
export type DesignComponentDetail = z.infer<typeof DesignComponentDetail>

/** A design category's name: trimmed, 1 to 60 characters, no control characters. */
const CategoryName = z
  .string()
  .trim()
  .min(1)
  .max(DESIGN_CATEGORY_NAME_CHARS)
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { message: 'no control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const DesignCategory = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().min(1).max(DESIGN_CATEGORY_NAME_CHARS),
  /** The Markdown a new document of the category starts with, after its title. */
  startingText: z.string().max(DESIGN_CATEGORY_TEXT_CHARS),
  /** Live documents of the category. */
  documents: z.number().int().min(0),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type DesignCategory = z.infer<typeof DesignCategory>

export const DesignCategoryList = z.strictObject({
  items: z.array(DesignCategory).max(DESIGN_REGISTRY_LIMITS.categoriesPerProject),
})
export type DesignCategoryList = z.infer<typeof DesignCategoryList>

export const CreateDesignCategoryBody = z.strictObject({
  name: CategoryName,
  startingText: z.string().max(DESIGN_CATEGORY_TEXT_CHARS).default(''),
})
export type CreateDesignCategoryBody = z.input<typeof CreateDesignCategoryBody>

export const UpdateDesignCategoryBody = z
  .strictObject({
    name: CategoryName.optional(),
    startingText: z.string().max(DESIGN_CATEGORY_TEXT_CHARS).optional(),
    /** The `updatedAt` of the category as the form was opened with it. */
    expectedUpdatedAt: OpenedAt,
  })
  .refine((body) => body.name !== undefined || body.startingText !== undefined, { message: 'name or startingText is required' })
export type UpdateDesignCategoryBody = z.infer<typeof UpdateDesignCategoryBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const ComponentParams = z.strictObject({ orgId: Id, projectId: Id, name: DesignBlockName })
const CategoryParams = z.strictObject({ orgId: Id, categoryId: Id })
const RepositoryParams = z.strictObject({ orgId: Id, projectId: Id, repositoryId: Id })

export const SPECS_DESIGN_DOCS_ROUTES = {
  'specs.designDocs.list': defineRoute({
    id: 'specs.designDocs.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-documents',
    params: ProjectParams,
    query: ListDesignDocsQuery,
    response: DesignDocumentList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.links': defineRoute({
    id: 'specs.designDocs.links',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/links',
    params: DocumentParams,
    response: DocumentLinkList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.backlinks': defineRoute({
    id: 'specs.designDocs.backlinks',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/backlinks',
    params: DocumentParams,
    response: BacklinkList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.check': defineRoute({
    id: 'specs.designDocs.check',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/links/check',
    params: DocumentParams,
    response: LinkCheckStarted,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.designDocs.setRelease': defineRoute({
    id: 'specs.designDocs.setRelease',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/documents/:documentId/release',
    params: DocumentParams,
    body: SetDocumentReleaseBody,
    response: DocumentReleaseAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.paths': defineRoute({
    id: 'specs.designDocs.paths',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/paths',
    params: RepositoryParams,
    query: RepositoryPathsQuery,
    response: RepositoryPathList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.mentions': defineRoute({
    id: 'specs.designDocs.mentions',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/mentions',
    params: DocumentParams,
    response: DocumentMentionList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.mentionedIn': defineRoute({
    id: 'specs.designDocs.mentionedIn',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/mentions',
    params: ProjectParams,
    query: MentionedInQuery,
    response: BacklinkList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.mentionTargets': defineRoute({
    id: 'specs.designDocs.mentionTargets',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/mention-targets',
    params: ProjectParams,
    query: MentionTargetsQuery,
    response: MentionTargetList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.components': defineRoute({
    id: 'specs.designDocs.components',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-components',
    params: ProjectParams,
    response: DesignComponentList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.component': defineRoute({
    id: 'specs.designDocs.component',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-components/:name',
    params: ComponentParams,
    response: DesignComponentDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designCategories.list': defineRoute({
    id: 'specs.designCategories.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-categories',
    params: ProjectParams,
    response: DesignCategoryList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designCategories.create': defineRoute({
    id: 'specs.designCategories.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-categories',
    params: ProjectParams,
    body: CreateDesignCategoryBody,
    response: DesignCategory,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.designCategories.update': defineRoute({
    id: 'specs.designCategories.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/design-categories/:categoryId',
    params: CategoryParams,
    body: UpdateDesignCategoryBody,
    response: DesignCategory,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designCategories.delete': defineRoute({
    id: 'specs.designCategories.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/design-categories/:categoryId',
    params: CategoryParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.coverage': defineRoute({
    id: 'specs.designDocs.coverage',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-coverage',
    params: ProjectParams,
    query: CodeCoverageQuery,
    response: CodeCoverage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.coverageLeftOut': defineRoute({
    id: 'specs.designDocs.coverageLeftOut',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-coverage/left-out',
    params: ProjectParams,
    query: CoverageLeftOutQuery,
    response: CoverageLeftOutFiles,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.elsewhere': defineRoute({
    id: 'specs.designDocs.elsewhere',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/links/elsewhere',
    params: ProjectParams,
    response: LinksElsewhere,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.codeRules.get': defineRoute({
    id: 'specs.codeRules.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-rules',
    params: RepositoryParams,
    response: CodeRules,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeRules.set': defineRoute({
    id: 'specs.codeRules.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-rules',
    params: RepositoryParams,
    body: SetCodeRuleBody,
    response: CodeRules,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeAreas.get': defineRoute({
    id: 'specs.codeAreas.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-areas',
    params: RepositoryParams,
    response: CodeAreas,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeAreas.set': defineRoute({
    id: 'specs.codeAreas.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-areas',
    params: RepositoryParams,
    body: SetCodeAreasBody,
    response: CodeAreas,
    auth: 'session',
    scope: 'org',
    // both lists at their longest are some 100 KB of ASCII; folder names of other scripts take up to three times as much
    maxBodyBytes: 512 * 1024,
  }),
  'specs.codePage.set': defineRoute({
    id: 'specs.codePage.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-page',
    params: RepositoryParams,
    body: SetCodePageBody,
    response: RepositoryCodePage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeRules.noteSeen': defineRoute({
    id: 'specs.codeRules.noteSeen',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/code-rules/note-seen',
    params: RepositoryParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
