/**
 * Export of specs to a connected repository, and downloads in the repository layout (SPC-13).
 *
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/exports        specs.exports.create    specs.repo.export (202; Idempotency-Key)
 * GET   /api/v1/orgs/:orgId/spec-exports/:exportId                   specs.exports.get       specs.project.view of its project
 * GET   /api/v1/orgs/:orgId/specs/:specId/archive.zip                specs.archives.spec     specs.document.read on the spec
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/archive.zip     specs.archives.project  specs.document.read on the project
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/imports        specs.imports.create    specs.repo.import (201: the plan)
 * GET   /api/v1/orgs/:orgId/spec-imports/:importId                   specs.imports.get       specs.document.read on its project
 * POST  /api/v1/orgs/:orgId/spec-imports/:importId/apply             specs.imports.apply     specs.repo.import on its project
 * DELETE /api/v1/orgs/:orgId/spec-imports/:importId                  specs.imports.discard   specs.repo.import on its project
 * GET   /api/v1/orgs/:orgId/specs/:specId/repo-status                specs.repoStatus.get    specs.document.read on the spec
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/download/combined?module=…
 *                                                                    specs.downloads.combined specs.document.read on the project
 *                                                                    (EDT-6: one Markdown file with a table of contents)
 *
 * One document's Markdown as a file is SPC-01's `GET …/documents/:documentId/markdown?download=1`. An export is read at
 * `/spec-exports/:exportId`, not `/exports/:exportId`, which is the organisation's privacy export (`orgs.exports.get`), and
 * an import at `/spec-imports/:importId` for the same reason.
 *
 * The repository layout (`.nexgile/specs/<slug>/{requirements,bugfix,design,tasks}.md`, its API contracts in `api/`
 * (DSI-1) and `workflow.json`, product
 * and steering documents under `.nexgile/steering/`) is the exchange format of the desktop app and the agents; the
 * roots are the connected repository's `specsRoot` and `steeringRoot` (SPC-01). docs/specs/repository.md has the rules.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { isGitBranchName } from '../git-branch.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { GIT_PROVIDERS } from './git.ts'
import { SPEC_PHASES } from './specs-approvals.ts'
import { SpecVariantParam } from './specs-variant-codes.ts'
import { SPEC_DOCUMENT_MAX_BYTES, SPEC_MARKDOWN_MEDIA_TYPE, SpecDocumentKindSchema } from './specs.ts'
import { AcceptRestricted, AcceptRestrictedQuery } from './specs-restricted.ts'

/** Limits of exports, imports and archives. */
export const REPO_SYNC_LIMITS = {
  /** Exports started per project in one hour. */
  exportsPerHour: 10,
  /** Import previews per project in one hour. */
  importsPerHour: 10,
  /** Specs in one export or import. */
  specsPerTransfer: 200,
  /** Files in one export, import or archive. */
  filesPerTransfer: 5_000,
  /** Bytes of one archive (zip). */
  archiveBytes: 50 * 1024 * 1024,
  /** Bytes of file text one import reads. */
  importTextBytes: 50 * 1024 * 1024,
  /** DSI-1: bytes of the API contracts (each at most 2 MB) of one export or archive. */
  contractBytes: 50 * 1024 * 1024,
  /** Characters of a repository path. */
  pathChars: 400,
  /** An export or import still `running` after this many minutes is `failed` (`abandoned`). */
  abandonedAfterMinutes: 15,
} as const

export const SPEC_ZIP_MEDIA_TYPE = 'application/zip'

/**
 * What a one-file download holds (EDT-6), as the page that offers it shows it: `requirements` each spec's
 * requirements (or bugfix) document, `specs` each spec's documents (the Specs page), `product` the product and
 * steering documents (the Product page), `design` the system design documents (the Design page). DOC-7: `complete` the
 * complete specification, all of these together. In a project with folders, `requirements`, `specs` and `complete` are in the
 * order of the folders, each a chapter with its number.
 */
export const COMBINED_DOWNLOAD_MODULES = ['requirements', 'specs', 'product', 'design', 'complete'] as const
export type CombinedDownloadModule = (typeof COMBINED_DOWNLOAD_MODULES)[number]

/** `module`, and for the spec modules the specs the page's filter shows (`specIds=a,b` or repeated; all when left out). */
export const CombinedDownloadQuery = z.strictObject({
  /** TRC-9: the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
  acceptRestricted: AcceptRestricted,
  module: z.enum(COMBINED_DOWNLOAD_MODULES),
  specIds: z
    .union([z.string(), z.array(z.string()).max(REPO_SYNC_LIMITS.specsPerTransfer)])
    .transform((v) => (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(',')).filter((s) => s !== ''))
    .pipe(z.array(Id).min(1).max(REPO_SYNC_LIMITS.specsPerTransfer, { message: `must list at most ${REPO_SYNC_LIMITS.specsPerTransfer} specs` }))
    .optional(),
  /** DOC-7: one folder of the specification, with the folders in it (`requirements`, `specs`, `complete`); 404 when the project does not have it. */
  folderId: Id.optional(),
  /** SCP-10: the text of one variant (`DE`, or `DE,PRO`) in place of the common one with its marks. */
  variant: SpecVariantParam.optional(),
})
export type CombinedDownloadQuery = z.input<typeof CombinedDownloadQuery>

export const SPEC_EXPORT_STATUSES = ['running', 'opened', 'updated', 'merged', 'closed', 'failed'] as const
export type SpecExportStatus = (typeof SPEC_EXPORT_STATUSES)[number]

/** The steps of an export, in order; `step` is the last one finished (`queued` before the first). */
export const SPEC_EXPORT_STEPS = ['queued', 'versions', 'checked', 'committed', 'branch', 'pull_request'] as const
export type SpecExportStep = (typeof SPEC_EXPORT_STEPS)[number]

/** A branch name GitHub accepts and Git does too (`git check-ref-format --branch`), at most 255 characters. */
export const BranchName = z
  .string()
  .min(1)
  .max(255)
  .refine(isGitBranchName, 'is not a branch name Git accepts')

export const CreateSpecExportBody = z.strictObject({
  /** TRC-9: the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
  acceptRestricted: AcceptRestricted,
  /** A repository connected to the project (`specs.repositories.list`'s `id`). */
  repositoryId: Id,
  /** The specs to export; every spec of the project when left out. */
  specIds: z.array(Id).min(1).max(REPO_SYNC_LIMITS.specsPerTransfer).optional(),
  /** Also the project's product, steering and system design documents and its skills (SSK-1: `.nexgile/skills/<name>/SKILL.md`). */
  includeProjectDocuments: z.boolean().optional(),
  /**
   * KNW-2: also the pages of Knowledge that everybody of the project may open, as folders with an `index.md` under `.nexgile/knowledge/`.
   * Uploaded files stay in Knowledge.
   */
  includeKnowledge: z.boolean().optional(),
  /** The branch the pull request is opened against; the repository's default branch when left out. */
  baseBranch: BranchName.optional(),
  /** The pull request's title; `Specs: <names>` when left out. */
  title: z.string().trim().min(1).max(200).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
  /** Write over files someone changed in the repository since the last sync (otherwise 409 `repository_changed`). */
  overwriteRepositoryChanges: z.boolean().optional(),
})
export type CreateSpecExportBody = z.input<typeof CreateSpecExportBody>

export const SpecExportStarted = z.strictObject({ exportId: Id })
export type SpecExportStarted = z.infer<typeof SpecExportStarted>

/** A file an export committed. */
export const SpecExportFile = z.strictObject({
  path: z.string().min(1).max(REPO_SYNC_LIMITS.pathChars),
  blobSha: z.string().regex(/^[0-9a-f]{40,64}$/),
  /** The document it came from; null for a spec's `workflow.json`. */
  documentId: Id.nullable(),
  /** The spec it belongs to; null for a product or steering document. */
  specId: Id.nullable(),
  /** The document's revision it holds; null for `workflow.json`. */
  revision: z.number().int().min(0).nullable(),
})
export type SpecExportFile = z.infer<typeof SpecExportFile>

/** A grammar finding of an exported file (listed in the pull request; they do not stop the export). */
export const SpecExportFinding = z.strictObject({
  path: z.string().min(1).max(REPO_SYNC_LIMITS.pathChars),
  line: z.number().int().min(1).nullable(),
  code: z.string().min(1).max(100),
  message: z.string().min(1).max(500),
  severity: z.enum(['error', 'warning', 'info']),
})
export type SpecExportFinding = z.infer<typeof SpecExportFinding>

export const SpecExport = z.strictObject({
  id: Id,
  projectId: Id,
  repositoryId: Id,
  /** `owner/name`. */
  repository: z.string().min(1).max(300),
  specIds: z.array(Id),
  includeProjectDocuments: z.boolean(),
  includeKnowledge: z.boolean(),
  baseBranch: z.string().min(1).max(255),
  branch: z.string().min(1).max(255).nullable(),
  pullRequest: z.strictObject({ number: z.number().int().min(1), url: z.string().min(1).max(500) }).nullable(),
  commitSha: z.string().nullable(),
  status: z.enum(SPEC_EXPORT_STATUSES),
  step: z.enum(SPEC_EXPORT_STEPS),
  files: z.array(SpecExportFile),
  findings: z.array(SpecExportFinding),
  /** The error code of a failed export (`repository_changed`, `secret_in_export`, `path_not_allowed`, `abandoned`, …). */
  error: z.string().nullable(),
  /** What the error names: paths, a file and line, a GitHub status (never file text). */
  errorDetails: z.record(z.string(), z.unknown()).nullable(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  finishedAt: Timestamp.nullable(),
})
export type SpecExport = z.infer<typeof SpecExport>

// ── import ──────────────────────────────────────────────────────────────────

const RepoPath = z.string().min(1).max(REPO_SYNC_LIMITS.pathChars)
const BlobSha = z.string().regex(/^[0-9a-f]{40,64}$/)

export const CreateSpecImportBody = z.strictObject({
  /** A repository connected to the project (`specs.repositories.list`'s `id`). */
  repositoryId: Id,
  /** A branch or a full commit sha; the repository's default branch when left out. */
  ref: z.union([BranchName, BlobSha]).optional(),
  /** Only these files, or the files under these folders; every spec and steering file when left out. */
  paths: z.array(RepoPath).min(1).max(REPO_SYNC_LIMITS.filesPerTransfer).optional(),
})
export type CreateSpecImportBody = z.input<typeof CreateSpecImportBody>

/**
 * What an import does with a file: `new` (a spec or project document the project does not have), `unchanged`,
 * `fast_forward` (only the repository changed it since the last sync), `tasks_status_only` (the repository changed
 * only task check marks: they are applied task by task over the text here), `merged` (both changed different parts),
 * `conflict` (both changed the same part differently, or no sync yet and both differ: it needs a resolution) or
 * `refused` (with the reason; it is not imported).
 */
export const SPEC_IMPORT_FILE_STATUSES = ['new', 'unchanged', 'fast_forward', 'tasks_status_only', 'merged', 'conflict', 'refused'] as const
export type SpecImportFileStatus = (typeof SPEC_IMPORT_FILE_STATUSES)[number]

/**
 * Why a file is not imported: over 512 KB (`too_large`, never read), a folder or file name the layout does not allow
 * (`invalid_name`), a symlink or submodule (`not_a_file`), a file the layout does not know (`unknown_file`), text that
 * is not UTF-8 (`invalid_text`), a `workflow.json` that does not parse (`invalid_workflow`), a `sources.json` that is
 * not one (`invalid_sources`, TRC-1; read up to 8 MB), a spec whose type in the
 * repository is not its type here (`type_changed`), or an approved document here that the repository changed
 * (`document_locked`: reopen the phase, then import again). SSK-1: a new skill whose name a skill deleted here in the
 * last 30 days still holds (`name_reserved`: the name is free once the deleted skill is purged). The same for a feature, a
 * product or steering document, and a system design document whose path a deleted one holds.
 *
 * SPC-17: an image of a spec folder's `assets/` that a document links to and that is not imported: over 10 MB
 * (`asset_too_large`), not a PNG, JPEG, GIF or WebP by its name and bytes (`asset_type_not_allowed`), more than 20,000
 * pixels a side or 100 million pixels (`image_too_large`), past 200 images on its document or past what one import
 * brings (`asset_limit_reached`), or past the organisation's storage quota when it was applied (`quota_exceeded`).
 *
 * DSI-1: an API contract (`api/<file name>`, over 2 MB `too_large`) beyond the ten a spec holds (`contract_limit_reached`),
 * whose name another contract of the spec has but for the case of its letters (`name_taken`), or that is new or changed
 * while API contracts are switched off (`feature_off`).
 */
export const SPEC_IMPORT_NOTES = ['kind_from_export'] as const

export const SPEC_IMPORT_REFUSALS = [
  'too_large',
  'invalid_name',
  'not_a_file',
  'unknown_file',
  'invalid_text',
  'invalid_workflow',
  'invalid_sources',
  'invalid_contents',
  'type_changed',
  'document_locked',
  'name_reserved',
  'asset_too_large',
  'asset_type_not_allowed',
  'image_too_large',
  'asset_limit_reached',
  'quota_exceeded',
  'contract_limit_reached',
  'name_taken',
  'feature_off',
] as const
export type SpecImportRefusal = (typeof SPEC_IMPORT_REFUSALS)[number]

/** A part of a `conflict` file: text both sides agree on after the merge, or a region both changed differently. */
export const SpecImportChunk = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('merged'), text: z.string() }),
  z.strictObject({
    kind: z.literal('conflict'),
    /** The text here (Nexgile Specs). */
    mine: z.string(),
    /** The repository's text. */
    theirs: z.string(),
    /** What both started from at the last sync; null when the file was never synced (the whole file is one region). */
    base: z.string().nullable(),
  }),
])
export type SpecImportChunk = z.infer<typeof SpecImportChunk>

export const SpecImportFile = z.strictObject({
  path: RepoPath,
  status: z.enum(SPEC_IMPORT_FILE_STATUSES),
  reason: z.enum(SPEC_IMPORT_REFUSALS).nullable(),
  /** The spec folder (its slug) of a spec's file; null for a steering file. */
  spec: z.string().max(64).nullable(),
  /**
   * The document kind it holds, `workflow` for a spec's `workflow.json`, `sources` for its `sources.json` (TRC-1), `contents` for the folders of the specification (`contents.json`, DOC-7), `asset` for an image of the spec's `assets/`
   * that a document links to (SPC-17); null for a refused file of no kind.
   */
  kind: z.union([SpecDocumentKindSchema, z.literal('workflow'), z.literal('sources'), z.literal('contents'), z.literal('asset')]).nullable(),
  /** The document it is imported into (for an `asset`, the first document that links to it); null for a new document, for `workflow.json` and for `sources.json`. */
  documentId: Id.nullable(),
  /** The document's revision the plan was made against. */
  revision: z.number().int().min(0).nullable(),
  /** The repository's blob. */
  blobSha: BlobSha.nullable(),
  /** For a `conflict`: the merge as chunks, in order (joining the texts with one side per region gives a resolution). */
  chunks: z.array(SpecImportChunk),
  /** For `workflow.json`: the phases the repository approved that are not approved here (recorded as imported approvals). */
  approvals: z.array(z.enum(SPEC_PHASES)),
  /** For `workflow.json`: the phases it approved that stay open here, as their approval settings ask for more than the importing person's approval. */
  approvalsHeld: z.array(z.enum(SPEC_PHASES)).min(1).optional(),
  /** For `sources.json` (TRC-1): how many of its sources are not here yet. */
  sources: z.number().int().min(0).optional(),
  /** For `contents.json` (DOC-7): how many folders it adds, and specs and documents that get their place in one. */
  places: z.number().int().min(0).optional(),
  /** For the features' `sources.json` (RUL-2): how many rules it says a person confirmed, that are not confirmed here. */
  confirmations: z.number().int().min(1).optional(),
  /**
   * `kind_from_export`: the file's front matter no longer says `kind: system-design` (the desktop's steering editor
   * rewrites it with its own keys), and it stays the system design document it was exported from (SPC-09).
   */
  note: z.enum(SPEC_IMPORT_NOTES).optional(),
})
export type SpecImportFile = z.infer<typeof SpecImportFile>

export const SPEC_IMPORT_STATUSES = ['previewed', 'applied', 'discarded', 'failed'] as const
export type SpecImportStatus = (typeof SPEC_IMPORT_STATUSES)[number]

export const SpecImport = z.strictObject({
  id: Id,
  projectId: Id,
  repositoryId: Id,
  /** `owner/name`. */
  repository: z.string().min(1).max(300),
  /** The branch or commit asked for. */
  ref: z.string().min(1).max(255),
  /** The commit the plan was read at. */
  commitSha: z.string().nullable(),
  status: z.enum(SPEC_IMPORT_STATUSES),
  /** The plan, by path. Conflict text is kept only while the import is `previewed` or `failed`. */
  files: z.array(SpecImportFile),
  /** The paths applied so far (a failed apply continues from the next one). */
  applied: z.array(RepoPath),
  /** The error code of a failed apply (`stale_revision`, `document_locked`, a GitHub refusal, …). */
  error: z.string().nullable(),
  errorDetails: z.record(z.string(), z.unknown()).nullable(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type SpecImport = z.infer<typeof SpecImport>

/** How one `conflict` file is resolved: one side for every region, a side per region in order, or the whole text. */
export const SpecImportResolution = z.union([
  z.strictObject({ take: z.enum(['mine', 'theirs']) }),
  z.strictObject({ regions: z.array(z.enum(['mine', 'theirs'])).min(1).max(10_000) }),
  z.strictObject({ text: z.string().max(SPEC_DOCUMENT_MAX_BYTES) }),
])
export type SpecImportResolution = z.infer<typeof SpecImportResolution>

export const ApplySpecImportBody = z.strictObject({
  /** A resolution for every `conflict` file, by path (422 `unresolved_conflicts` otherwise). */
  resolutions: z.record(RepoPath, SpecImportResolution).optional(),
})
export type ApplySpecImportBody = z.input<typeof ApplySpecImportBody>

// ── a spec's sync status ────────────────────────────────────────────────────

/**
 * Where one spec stands with one repository connected to its project (the spec page's status line). It is read from
 * the database only, never from GitHub: what the repository changed since the last sync is what the newest import
 * preview found, or what the newest export refused with `repository_changed`.
 */
export const SpecRepoStatus = z.strictObject({
  repositoryId: Id,
  /** `owner/name` (a GitLab project's `group/sub/project`). */
  repository: z.string().min(1).max(300),
  /** RUN-19: the Git host's kind (exports open merge requests on GitLab; imports read both). */
  provider: z.enum(GIT_PROVIDERS),
  defaultBranch: z.string().max(255).nullable(),
  /** The repository left its GitHub installation (or its GitLab connection). */
  removed: z.boolean(),
  /** Archived at its Git host: imports read it, and nothing can be exported to it. Only when it is. */
  archived: z.literal(true).optional(),
  /** The connection's specs folder (`.nexgile/specs` unless changed): the spec's files are in `<specsRoot>/<slug>/`. */
  specsRoot: z.string().max(200),
  /** The newest commit both sides agreed on for the spec's files, with the branch when known (an export's base or an import's ref). */
  sync: z.strictObject({ ref: z.string().max(255).nullable(), commitSha: BlobSha, at: Timestamp }).nullable(),
  /** The spec's documents. */
  documents: z.number().int().min(0),
  /** Of them, the documents with a last sync. */
  synced: z.number().int().min(0),
  /** Of them, the documents whose text here is not the last sync's (never synced included). */
  changedHere: z.number().int().min(0),
  /** The newest export of the spec to the repository. */
  lastExport: z
    .strictObject({
      id: Id,
      status: z.enum(SPEC_EXPORT_STATUSES),
      baseBranch: z.string().min(1).max(255),
      pullRequest: z.strictObject({ number: z.number().int().min(1), url: z.string().min(1).max(500) }).nullable(),
      error: z.string().nullable(),
      /** What `error` was about, as `specs.exports.get` says it: the reason, the branch, … (without the paths, which are in `changedThere`). */
      errorDetails: z.record(z.string(), z.unknown()).nullable(),
      at: Timestamp,
    })
    .nullable(),
  /** The spec's paths the repository changed since the last sync, as the newest import preview or refused export named them. */
  changedThere: z.array(RepoPath).max(REPO_SYNC_LIMITS.filesPerTransfer),
  /** The newest import preview of the spec's files that is still waiting to be applied. */
  pendingImport: z.strictObject({ id: Id, ref: z.string().min(1).max(255) }).nullable(),
})
export type SpecRepoStatus = z.infer<typeof SpecRepoStatus>

export const SpecRepoStatusList = z.strictObject({ repositories: z.array(SpecRepoStatus) })
export type SpecRepoStatusList = z.infer<typeof SpecRepoStatusList>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
/** KNW-2: with `knowledge=true` the zip has the pages of Knowledge that everybody in the project may open, below `.nexgile/knowledge/`. */
const ProjectArchiveQuery = AcceptRestrictedQuery.extend({ knowledge: z.enum(['true', 'false']).optional() })
const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const ExportParams = z.strictObject({ orgId: Id, exportId: Id })
const ImportParams = z.strictObject({ orgId: Id, importId: Id })

export const SPECS_REPO_ROUTES = {
  /** Start an export (202): a job writes `export` versions, checks the files, commits them and opens or updates a pull request. */
  'specs.exports.create': defineRoute({
    id: 'specs.exports.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/exports',
    params: ProjectParams,
    body: CreateSpecExportBody,
    response: SpecExportStarted,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.exports.get': defineRoute({
    id: 'specs.exports.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-exports/:exportId',
    params: ExportParams,
    response: SpecExport,
    auth: 'session',
    scope: 'org',
  }),
  /** The spec's files at their repository paths, as a zip (`<slug>.zip`). */
  'specs.archives.spec': defineRoute({
    id: 'specs.archives.spec',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/archive.zip',
    params: SpecParams,
    query: AcceptRestrictedQuery,
    response: { kind: 'stream', contentTypes: [SPEC_ZIP_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  /** Every spec of the project and its product and steering documents, and with `knowledge` the pages of Knowledge (KNW-2, as in an export), as a zip (`<project key>.zip`). */
  'specs.archives.project': defineRoute({
    id: 'specs.archives.project',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/archive.zip',
    params: ProjectParams,
    query: ProjectArchiveQuery,
    response: { kind: 'stream', contentTypes: [SPEC_ZIP_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  /**
   * EDT-6: the documents of a page as one Markdown file (`<project key>-<module>.md`) with a title, the date, a table
   * of contents linking each document's heading and each document's accepted text, its headings one level down
   * (`text/markdown`, attachment).
   */
  'specs.downloads.combined': defineRoute({
    id: 'specs.downloads.combined',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/download/combined',
    params: ProjectParams,
    query: CombinedDownloadQuery,
    response: { kind: 'stream', contentTypes: [SPEC_MARKDOWN_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  /** Read the repository at a branch or commit and plan the import (201); nothing is changed yet. */
  'specs.imports.create': defineRoute({
    id: 'specs.imports.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/imports',
    params: ProjectParams,
    body: CreateSpecImportBody,
    response: SpecImport,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.imports.get': defineRoute({
    id: 'specs.imports.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-imports/:importId',
    params: ImportParams,
    response: SpecImport,
    auth: 'session',
    scope: 'org',
  }),
  /** Apply the plan, file by file; a stopped apply continues from the next file when called again. */
  'specs.imports.apply': defineRoute({
    id: 'specs.imports.apply',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-imports/:importId/apply',
    params: ImportParams,
    body: ApplySpecImportBody,
    response: SpecImport,
    auth: 'session',
    scope: 'org',
  }),
  /** Drop a preview (its conflict text goes); an applied import stays as it is. */
  'specs.imports.discard': defineRoute({
    id: 'specs.imports.discard',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-imports/:importId',
    params: ImportParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  /** The spec and each repository connected to its project: last sync, the export's pull request, changes on either side. */
  'specs.repoStatus.get': defineRoute({
    id: 'specs.repoStatus.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/repo-status',
    params: SpecParams,
    response: SpecRepoStatusList,
    auth: 'session',
    scope: 'org',
  }),
} as const
