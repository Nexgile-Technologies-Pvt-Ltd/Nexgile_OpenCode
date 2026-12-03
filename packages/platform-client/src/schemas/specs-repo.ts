/**
 * Export of specs to a connected repository, and downloads in the repository layout (SPC-13).
 *
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/exports        specs.exports.create    specs.repo.export (202; Idempotency-Key)
 * GET   /api/v1/orgs/:orgId/spec-exports/:exportId                   specs.exports.get       specs.project.view of its project
 * GET   /api/v1/orgs/:orgId/specs/:specId/archive.zip                specs.archives.spec     specs.document.read on the spec
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/archive.zip     specs.archives.project  specs.document.read on the project
 *
 * One document's Markdown as a file is SPC-01's `GET …/documents/:documentId/markdown?download=1`. An export is read at
 * `/spec-exports/:exportId`, not `/exports/:exportId`, which is the organisation's privacy export (`orgs.exports.get`).
 *
 * The repository layout (`.nexgile/specs/<slug>/{requirements,bugfix,design,tasks}.md` and `workflow.json`, product
 * and steering documents under `.nexgile/steering/`) is the exchange format of the desktop app and the agents; the
 * roots are the connected repository's `specsRoot` and `steeringRoot` (SPC-01). docs/specs/repository.md has the rules.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** Limits of exports, imports and archives. */
export const REPO_SYNC_LIMITS = {
  /** Exports started per project in one hour. */
  exportsPerHour: 10,
  /** Import previews per project in one hour. */
  importsPerHour: 10,
  /** Specs in one export or import. */
  specsPerTransfer: 200,
  /** Files in one export, import or archive. */
  filesPerTransfer: 2000,
  /** Bytes of one archive (zip). */
  archiveBytes: 50 * 1024 * 1024,
  /** Bytes of file text one import reads. */
  importTextBytes: 50 * 1024 * 1024,
  /** Characters of a repository path. */
  pathChars: 400,
  /** An export or import still `running` after this many minutes is `failed` (`abandoned`). */
  abandonedAfterMinutes: 15,
} as const

export const SPEC_ZIP_MEDIA_TYPE = 'application/zip'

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
  .refine((b) => !/(^[./-]|\/\.|\.\.|@\{|[\s~^:?*[\\\x00-\x1f\x7f]|\/\/|\.lock(\/|$)|[/.]$)/.test(b), 'is not a branch name Git accepts')

export const CreateSpecExportBody = z.strictObject({
  /** A repository connected to the project (`specs.repositories.list`'s `id`). */
  repositoryId: Id,
  /** The specs to export; every spec of the project when left out. */
  specIds: z.array(Id).min(1).max(REPO_SYNC_LIMITS.specsPerTransfer).optional(),
  /** Also the project's product and steering documents. */
  includeProjectDocuments: z.boolean().optional(),
  /** The branch the pull request is opened against; the repository's default branch when left out. */
  baseBranch: BranchName.optional(),
  /** The pull request's title; `Specs: <names>` when left out. */
  title: z.string().trim().min(1).max(200).optional(),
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

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const ExportParams = z.strictObject({ orgId: Id, exportId: Id })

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
    response: { kind: 'stream', contentTypes: [SPEC_ZIP_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  /** Every spec of the project and its product and steering documents, as a zip (`<project key>.zip`). */
  'specs.archives.project': defineRoute({
    id: 'specs.archives.project',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/archive.zip',
    params: ProjectParams,
    response: { kind: 'stream', contentTypes: [SPEC_ZIP_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
} as const
