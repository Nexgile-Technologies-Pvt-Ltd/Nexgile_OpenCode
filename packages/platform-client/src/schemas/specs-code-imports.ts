/**
 * Code that comes as a file instead of from a Git host: the export of a database's definitions that a script of
 * `scripts/db-export` wrote (DBR-1.2), or a folder of code as a zip or tar file (RPO-17). An import is a repository of its
 * project that nobody can push to, with one commit for each upload.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/code-imports     specs.codeImports.list         specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/code-imports     specs.codeImports.create       specs.repositories.manage (201: where to send the file)
 * GET    /api/v1/orgs/:orgId/code-imports/:importId                    specs.codeImports.get          specs.document.read
 * DELETE /api/v1/orgs/:orgId/code-imports/:importId                    specs.codeImports.delete       specs.repositories.manage (204)
 * POST   /api/v1/orgs/:orgId/code-imports/:importId/versions           specs.codeImports.addVersion   specs.repositories.manage (201: where to send the file)
 * GET    /api/v1/orgs/:orgId/code-imports/:importId/versions/:number   specs.codeImports.version      specs.document.read
 * GET    /api/v1/orgs/:orgId/code-imports/:importId/file?path=…        specs.codeImports.file         specs.document.read
 * GET    /api/v1/orgs/:orgId/code-imports/:importId/changes?from=1&to=2  specs.codeImports.changes    specs.document.read
 * GET    /api/v1/orgs/:orgId/code-imports/:importId/comparison         specs.codeImports.comparison   specs.document.read
 * POST   /api/v1/orgs/:orgId/code-imports/:importId/comparison         specs.codeImports.compare      specs.document.read (202)
 *
 * The browser sends an export to the signed URL of the answer and calls `objects.complete`; a job reads it. An archive can
 * be larger than one request to object storage carries from a browser, so it comes through the platform in parts:
 *
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/code-uploads     specs.codeUploads.create       specs.repositories.manage (201)
 * POST   /api/v1/orgs/:orgId/code-imports/:importId/uploads            specs.codeUploads.addVersion   specs.repositories.manage (201)
 * PUT    /api/v1/orgs/:orgId/code-imports/:importId/versions/:number/parts/:part?sha256=…  specs.codeUploads.part  specs.repositories.manage
 * POST   /api/v1/orgs/:orgId/code-imports/:importId/versions/:number/complete  specs.codeUploads.complete  specs.repositories.manage
 *
 * A runner clones an import from here (git-upload-pack over HTTPS, with the token it gets with its other Git credentials);
 * `:folder` is `database` or `upload`:
 *
 * GET    /api/v1/git/:folder/:repository/info/refs?service=…           specs.codeImports.git.refs     a runner's Git token
 * POST   /api/v1/git/:folder/:repository/git-upload-pack               specs.codeImports.git.fetch    a runner's Git token
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { PROJECT_REPOSITORIES_MAX } from './specs.ts'

const MiB = 1024 * 1024
const GiB = 1024 * MiB

/** A database's export, or a folder of code. */
export const CODE_IMPORT_KINDS = ['database', 'archive'] as const
export type CodeImportKind = (typeof CODE_IMPORT_KINDS)[number]

/** What comes before the name of an import's repository: `database/shop`, `upload/shop`. */
export const CODE_IMPORT_FOLDERS = { database: 'database', archive: 'upload' } as const satisfies Record<CodeImportKind, string>

export const CODE_IMPORT_LIMITS = {
  /** Bytes of the file a person uploads. */
  fileBytes: 128 * MiB,
  /** Bytes of the export's text, unpacked. */
  textBytes: 128 * MiB,
  /** Imports of one project, of each kind. */
  perProject: 10,
  /** Versions of one import. */
  versions: 200,
  /** Entries of each list of an answer; the totals count all of them. */
  listed: 1_000,
  /** Bytes of a file that are shown. */
  shownBytes: 4 * MiB,
  /** Files of another repository that a comparison reads. */
  comparedFiles: 2_000,
  /** Uploads one person starts in an hour. */
  uploadsPerHour: 30,
} as const

/** RPO-17: an uploaded folder of code. */
export const CODE_UPLOAD_LIMITS = {
  /** Bytes of the archive. */
  fileBytes: 2 * GiB,
  /** Bytes of each part of it, except the last one. */
  partBytes: 8 * MiB,
  /** Files and links in it. */
  files: 200_000,
  /** Bytes of all its files, unpacked. */
  unpackedBytes: 8 * GiB,
  /** Bytes of one file; a larger one is left out. */
  oneFileBytes: 50 * MiB,
  /** Times that a file larger than 1 MB may be larger than it is packed. */
  growth: 500,
  /** Letters of a name: of the code, and of a version. */
  nameChars: 200,
} as const

export const CODE_UPLOAD_FILE_ENDINGS = ['.zip', '.tar', '.tar.gz', '.tgz'] as const
export const CODE_UPLOAD_PART_TYPE = 'application/octet-stream'

/** How many parts a file of this size is sent in. */
export const codeUploadParts = (sizeBytes: number): number => Math.max(1, Math.ceil(sizeBytes / CODE_UPLOAD_LIMITS.partBytes))

/** The tag that a version's commit has in the repository: what a release names to mean it (RPO-10). */
export const codeVersionTag = (number: number): string => `upload-${number}`

/** The endings a browser offers, and the types it gives them. */
export const CODE_IMPORT_FILE_ENDINGS = ['.txt', '.zip', '.gz'] as const
export const CODE_IMPORT_CONTENT_TYPES = ['text/plain', 'application/zip', 'application/x-zip-compressed', 'application/gzip', 'application/x-gzip', 'application/octet-stream'] as const

export const CODE_IMPORT_VERSION_STATES = ['uploading', 'processing', 'ready', 'failed'] as const
export type CodeImportVersionState = (typeof CODE_IMPORT_VERSION_STATES)[number]

/**
 * Why a file did not become a version: it is no export (`not_an_export`), a newer script wrote it (`newer_version`), its
 * end is missing (`cut_off`), a line of it is damaged (`damaged`), it has too many objects (`too_many_objects`) or bytes
 * (`too_large`), the archive holds no file or several (`archive_files`) or cannot be unpacked (`archive_damaged`), it is
 * of another kind of database than the versions before (`other_database`), reading it took too long (`too_slow`), the
 * upload did not arrive as announced (`upload_rejected`) or at all (`upload_stopped`), or it failed otherwise (`failed`).
 *
 * For an archive also: it is neither zip nor tar nor tar.gz (`not_an_archive`), a file in it has a password (`encrypted`)
 * or is packed in a way that is not read (`archive_method`), would be written outside of the folder (`path_outside`) or is
 * a link that leads out of it (`link_outside`), a file grows beyond measure (`too_compressed`), there are too many files
 * (`too_many_files`) or none that could be kept (`no_files`), or the organization's storage is full (`no_space`).
 */
export const CODE_IMPORT_FAILURES = [
  'not_an_export',
  'newer_version',
  'cut_off',
  'damaged',
  'too_many_objects',
  'too_large',
  'archive_files',
  'archive_damaged',
  'other_database',
  'too_slow',
  'upload_rejected',
  'upload_stopped',
  'failed',
  'not_an_archive',
  'encrypted',
  'archive_method',
  'path_outside',
  'link_outside',
  'too_compressed',
  'too_many_files',
  'no_files',
  'no_space',
] as const
export type CodeImportFailure = (typeof CODE_IMPORT_FAILURES)[number]

export const CODE_IMPORT_DATABASES = ['oracle', 'sqlserver', 'postgresql', 'db2', 'mysql', 'mariadb'] as const
export type CodeImportDatabase = (typeof CODE_IMPORT_DATABASES)[number]

const Count = z.number().int().min(0)
const Path = z.string().max(4_000)
const Name = z.string().max(512)
const Sha = z.string().regex(/^[0-9a-f]{40}$/)
/** The day a delivery is of. */
const Day = z.iso.date()
const Changes = z.strictObject({ added: Count, changed: Count, removed: Count })

export const CODE_ARCHIVE_FORMATS = ['zip', 'tar', 'tar.gz'] as const
/**
 * Why a file of an archive is not in the repository: it is larger than `CODE_UPLOAD_LIMITS.oneFileBytes`, a device or
 * something else that no repository holds, has a name that none can hold, or is a folder in which another version control
 * system or an archive program keeps its own files.
 */
export const CODE_LEFT_OUT_REASONS = ['too_large', 'special', 'name', 'system'] as const
export type CodeLeftOutReason = (typeof CODE_LEFT_OUT_REASONS)[number]

export const CodeImportVersion = z.strictObject({
  id: Id,
  number: z.number().int().min(1),
  state: z.enum(CODE_IMPORT_VERSION_STATES),
  /** Set for `failed`. */
  failure: z.enum(CODE_IMPORT_FAILURES).nullable(),
  /** The file of the archive that the failure is about, as the archive names it. */
  failedPath: z.string().max(1_000).nullable(),
  /** What the person called this version of the code, and the day it is of; null for a database's export. */
  named: z.string().max(CODE_UPLOAD_LIMITS.nameChars).nullable(),
  dated: Day.nullable(),
  fileName: z.string().max(255),
  sizeBytes: Count,
  createdAt: Timestamp,
  /** null when that person's account is gone. */
  createdByName: z.string().max(200).nullable(),
  /** What an export says of itself and how much is in it; set for `ready`, for a database. */
  ready: z
    .strictObject({
      commitSha: Sha,
      at: Timestamp,
      database: z.enum(CODE_IMPORT_DATABASES),
      server: z.string().max(500),
      /** The database's own name. */
      name: Name,
      /** When the script ran, as it wrote it; empty when it did not say. */
      exportedAt: z.string().max(40),
      objects: Count,
      /** Objects whose text the database keeps encrypted or encoded. */
      unreadable: Count,
      /** Places where a value that looks like a secret was hidden. */
      masked: Count,
      /** Kinds and rights the person who ran the script did not have. */
      missing: Count,
      changes: Changes,
    })
    .nullable(),
  /** What was in an archive; set for `ready`, for a folder of code. */
  code: z
    .strictObject({
      commitSha: Sha,
      /** The commit's tag (`codeVersionTag`). */
      tag: z.string().max(40),
      at: Timestamp,
      format: z.enum(CODE_ARCHIVE_FORMATS),
      files: Count,
      links: Count,
      /** Bytes of the files, unpacked. */
      bytes: Count,
      /** The folder around everything, which is not part of the paths. */
      folder: z.string().max(1_000).nullable(),
      leftOut: Count,
      changes: Changes,
    })
    .nullable(),
})
export type CodeImportVersion = z.infer<typeof CodeImportVersion>

export const CodeImport = z.strictObject({
  id: Id,
  projectId: Id,
  kind: z.enum(CODE_IMPORT_KINDS),
  /** The database's own name, or the file's until the first one was read; for a folder of code what the person called it. */
  name: z.string().max(200),
  /** The connection to the project (`specs.repositories.list`); null until a version is ready. */
  repositoryId: Id.nullable(),
  /** The repository's name everywhere else (`database/shop`, `upload/shop`); null until a version is ready. */
  fullName: z.string().max(512).nullable(),
  /** The newest version that is ready, and the newest upload when that is another one. */
  current: CodeImportVersion.nullable(),
  latest: CodeImportVersion.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type CodeImport = z.infer<typeof CodeImport>

export const CodeImportList = z.strictObject({ items: z.array(CodeImport).max(CODE_IMPORT_LIMITS.perProject * 2 * CODE_IMPORT_KINDS.length) })
export type CodeImportList = z.infer<typeof CodeImportList>

export const CodeImportDetail = CodeImport.extend({
  /** Newest first. */
  versions: z.array(CodeImportVersion).max(CODE_IMPORT_LIMITS.versions * 2),
})
export type CodeImportDetail = z.infer<typeof CodeImportDetail>

/** The most uploads that `specs.codeUploads.list` names. */
export const WORKSPACE_UPLOADS_MAX = 200

/** An upload that the signed-in person may take into a cloud workspace of their own. */
export const WorkspaceUpload = z.strictObject({
  /** `repositories.id`, as `workspaces.create` takes it. */
  repositoryId: Id,
  importId: Id,
  name: z.string().max(200),
  /** `upload/shop`. */
  fullName: z.string().max(512),
  projectId: Id,
  projectKey: z.string().max(20),
  projectName: z.string().max(200),
  /** The newest version, which a workspace checks out, and what it was called. */
  version: z.number().int().min(1),
  versionName: z.string().max(255),
})
export type WorkspaceUpload = z.infer<typeof WorkspaceUpload>

/** The last changed first. */
export const WorkspaceUploadList = z.strictObject({ items: z.array(WorkspaceUpload).max(WORKSPACE_UPLOADS_MAX) })

const listOf = <T extends z.ZodType>(item: T) => z.strictObject({ total: Count, items: z.array(item).max(CODE_IMPORT_LIMITS.listed) })

const ChangedFiles = z.strictObject({ added: listOf(Path), changed: listOf(Path), removed: listOf(Path) })

/** Why a routine's text cannot be read in the database, in the export's words. */
const UnreadableObject = z.strictObject({ path: Path, kind: z.string().max(200), name: Name, reason: z.string().max(200) })

export const CodeImportVersionDetail = CodeImportVersion.extend({
  /** Objects of each kind. */
  kinds: z.array(z.strictObject({ kind: z.string().max(200), objects: Count })).max(200),
  changedFiles: ChangedFiles,
  maskedPlaces: listOf(z.strictObject({ path: Path, line: z.number().int().min(1) })),
  unreadableObjects: listOf(UnreadableObject),
  /** What the script could not read, as the database said it. */
  missingRights: z.array(z.strictObject({ what: Name, reason: z.string().max(1_000) })).max(200),
  /** What of an archive is not in the repository; a folder stands for all in it. */
  leftOutFiles: listOf(z.strictObject({ path: Path, reason: z.enum(CODE_LEFT_OUT_REASONS) })),
})
export type CodeImportVersionDetail = z.infer<typeof CodeImportVersionDetail>

const FileName = z.string().trim().min(1).max(255).regex(/^[^\p{Cc}/\\]*$/u, { message: 'must be a file name' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const CodeImportUploadBody = z.strictObject({
  fileName: FileName,
  contentType: z.enum(CODE_IMPORT_CONTENT_TYPES),
  sizeBytes: z.number().int().min(1).max(CODE_IMPORT_LIMITS.fileBytes),
  /** Of the file, in small hex letters. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
})
export type CodeImportUploadBody = z.input<typeof CodeImportUploadBody>

export const CodeImportUpload = z.strictObject({
  import: CodeImport,
  version: CodeImportVersion,
  upload: z.strictObject({
    /** The object to complete once the bytes are sent (`objects.complete`). */
    objectId: Id,
    url: z.string().max(8192),
    method: z.literal('PUT'),
    headers: z.record(z.string().max(100), z.string().max(1024)),
    expiresAt: Timestamp,
  }),
})
export type CodeImportUpload = z.infer<typeof CodeImportUpload>

/** A name in one line. */
const Named = z.string().trim().min(1).max(CODE_UPLOAD_LIMITS.nameChars).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, { message: 'must be one line' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** The last day code can be of: today, where the day begins first (UTC+14). */
export const lastCodeDay = (now = Date.now()): string => new Date(now + 14 * 3_600_000).toISOString().slice(0, 10)

export const CodeUploadVersionBody = z.strictObject({
  /** What this version of the code is called: the message of its commit. */
  named: Named,
  /** The day it is of: the date of its commit. */
  dated: Day.refine((day) => day >= '1970-01-02', { message: 'must be 1970-01-02 or later' }).refine((day) => day <= lastCodeDay(), { message: 'must not be after today' }),
  fileName: FileName,
  sizeBytes: z.number().int().min(1).max(CODE_UPLOAD_LIMITS.fileBytes),
})
export type CodeUploadVersionBody = z.input<typeof CodeUploadVersionBody>

export const CodeUploadBody = CodeUploadVersionBody.extend({
  /** What the code is called: its repository gets this name. */
  name: Named,
})
export type CodeUploadBody = z.input<typeof CodeUploadBody>

/** Where the file goes: `parts` parts of `partBytes` bytes, the last one shorter, each once; then `complete`. */
export const CodeUpload = z.strictObject({ import: CodeImport, version: CodeImportVersion, partBytes: Count, parts: z.number().int().min(1) })
export type CodeUpload = z.infer<typeof CodeUpload>

export const CodeUploadPart = z.strictObject({ part: z.number().int().min(1), sizeBytes: Count })
export type CodeUploadPart = z.infer<typeof CodeUploadPart>

/** The files that differ between two versions of an import, `from` as the one before. */
export const CodeImportChanges = z.strictObject({ from: z.number().int().min(1), to: z.number().int().min(1), files: ChangedFiles })
export type CodeImportChanges = z.infer<typeof CodeImportChanges>

export const CodeImportFile = z.strictObject({
  path: Path,
  version: z.number().int().min(1),
  commitSha: Sha,
  sizeBytes: Count,
  text: z.string(),
  /** Its end is left out: it is larger than `CODE_IMPORT_LIMITS.shownBytes`. */
  truncated: z.boolean(),
  /** It is no text: `text` is empty. */
  binary: z.boolean(),
})
export type CodeImportFile = z.infer<typeof CodeImportFile>

/** A routine as a list shows it. */
export const ComparedRoutine = z.strictObject({
  /** `procedure`, `function`, `package`, `package body`, `trigger`, `database trigger`… in small letters. */
  kind: z.string().max(200),
  schema: Name.nullable(),
  name: Name,
  /** A trigger's table, or what tells two of one name apart. */
  detail: z.string().max(4_000).nullable(),
  /** Its file in the import. */
  path: Path,
})
export type ComparedRoutine = z.infer<typeof ComparedRoutine>

export const DifferentRoutine = ComparedRoutine.extend({
  /** Where the project's other repository has it. `url`: its lines at the Git host; null when the repository is gone. */
  other: z.strictObject({ repositoryId: Id, path: Path, line: z.number().int().min(1), endLine: z.number().int().min(1), url: z.string().max(4_096).nullable() }),
})
export type DifferentRoutine = z.infer<typeof DifferentRoutine>

/** Why a repository was not compared, or not fully. */
export const COMPARISON_REPOSITORY_NOTES = ['not_read', 'too_many_files', 'part'] as const

export const ComparedRepository = z.strictObject({
  repositoryId: Id,
  fullName: z.string().max(512),
  /** The commit that was read; null when it was not. */
  commitSha: z.string().max(64).nullable(),
  files: Count,
  /** Routines found in them. */
  routines: Count,
  /** `not_read`: the host did not answer or the provider is not read here; `too_many_files`: only the first ones; `part`: files that could not be read. */
  note: z.enum(COMPARISON_REPOSITORY_NOTES).nullable(),
})
export type ComparedRepository = z.infer<typeof ComparedRepository>

export const CODE_COMPARISON_STATES = ['none', 'waiting', 'running', 'ready', 'failed'] as const
export type CodeComparisonState = (typeof CODE_COMPARISON_STATES)[number]

/** The database's routines against those of the project's other repositories. */
export const CodeComparison = z.strictObject({
  /** `none`: no version is ready yet. The result of the last one stays while a new one is made. */
  state: z.enum(CODE_COMPARISON_STATES),
  result: z
    .strictObject({
      version: z.number().int().min(1),
      at: Timestamp,
      same: Count,
      different: listOf(DifferentRoutine),
      onlyInDatabase: listOf(ComparedRoutine),
      unreadable: listOf(ComparedRoutine),
      repositories: z.array(ComparedRepository).max(PROJECT_REPOSITORIES_MAX),
    })
    .nullable(),
})
export type CodeComparison = z.infer<typeof CodeComparison>

const OrgProject = z.strictObject({ orgId: Id, projectId: Id })
const OrgImport = z.strictObject({ orgId: Id, importId: Id })
const Version = z.coerce.number().int().min(1).max(1_000_000)
/** `<name>.git` */
const GitParams = z.strictObject({ folder: z.enum(['database', 'upload']), repository: z.string().max(200).regex(/^[A-Za-z0-9_.-]{1,100}\.git$/) })

export const GIT_ADVERTISEMENT_TYPES = { 'git-upload-pack': 'application/x-git-upload-pack-advertisement', 'git-receive-pack': 'application/x-git-receive-pack-advertisement' } as const
export const GIT_FETCH_REQUEST_TYPE = 'application/x-git-upload-pack-request'
export const GIT_FETCH_RESULT_TYPE = 'application/x-git-upload-pack-result'

export const SPECS_CODE_IMPORT_ROUTES = {
  'specs.codeImports.list': defineRoute({
    id: 'specs.codeImports.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-imports',
    params: OrgProject,
    response: CodeImportList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.create': defineRoute({
    id: 'specs.codeImports.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-imports',
    params: OrgProject,
    body: CodeImportUploadBody,
    response: CodeImportUpload,
    status: 201,
    idempotency: { refuse: 'the answer holds a signed URL' },
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.get': defineRoute({
    id: 'specs.codeImports.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/code-imports/:importId',
    params: OrgImport,
    response: CodeImportDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.delete': defineRoute({
    id: 'specs.codeImports.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/code-imports/:importId',
    params: OrgImport,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.addVersion': defineRoute({
    id: 'specs.codeImports.addVersion',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/versions',
    params: OrgImport,
    body: CodeImportUploadBody,
    response: CodeImportUpload,
    status: 201,
    idempotency: { refuse: 'the answer holds a signed URL' },
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.version': defineRoute({
    id: 'specs.codeImports.version',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/versions/:number',
    params: OrgImport.extend({ number: Version }),
    response: CodeImportVersionDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.changes': defineRoute({
    id: 'specs.codeImports.changes',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/changes',
    params: OrgImport,
    query: z.strictObject({ from: Version, to: Version }),
    response: CodeImportChanges,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeUploads.list': defineRoute({
    id: 'specs.codeUploads.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/code-uploads',
    params: z.strictObject({ orgId: Id }),
    response: WorkspaceUploadList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeUploads.create': defineRoute({
    id: 'specs.codeUploads.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-uploads',
    params: OrgProject,
    body: CodeUploadBody,
    response: CodeUpload,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeUploads.addVersion': defineRoute({
    id: 'specs.codeUploads.addVersion',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/uploads',
    params: OrgImport,
    body: CodeUploadVersionBody,
    response: CodeUpload,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeUploads.part': defineRoute({
    id: 'specs.codeUploads.part',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/versions/:number/parts/:part',
    params: OrgImport.extend({ number: Version, part: z.coerce.number().int().min(1).max(10_000) }),
    /** Of the part, in small hex letters. */
    query: z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
    response: CodeUploadPart,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: CODE_UPLOAD_LIMITS.partBytes,
    rawBody: { contentTypes: [CODE_UPLOAD_PART_TYPE], timeoutSeconds: 600 },
  }),
  'specs.codeUploads.complete': defineRoute({
    id: 'specs.codeUploads.complete',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/versions/:number/complete',
    params: OrgImport.extend({ number: Version }),
    response: CodeImportVersion,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.file': defineRoute({
    id: 'specs.codeImports.file',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/file',
    params: OrgImport,
    /** `commit`: the newest version when left out. */
    query: z.strictObject({ path: z.string().min(1).max(4_000), commit: z.string().regex(/^[0-9a-f]{7,40}$/).optional() }),
    response: CodeImportFile,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.comparison': defineRoute({
    id: 'specs.codeImports.comparison',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/comparison',
    params: OrgImport,
    response: CodeComparison,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.compare': defineRoute({
    id: 'specs.codeImports.compare',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/code-imports/:importId/comparison',
    params: OrgImport,
    response: CodeComparison,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeImports.git.refs': defineRoute({
    id: 'specs.codeImports.git.refs',
    method: 'GET',
    path: '/api/v1/git/:folder/:repository/info/refs',
    params: GitParams,
    query: z.strictObject({ service: z.enum(['git-upload-pack', 'git-receive-pack']) }),
    response: { kind: 'stream', contentTypes: Object.values(GIT_ADVERTISEMENT_TYPES) },
    auth: 'public',
    scope: 'none',
  }),
  'specs.codeImports.git.fetch': defineRoute({
    id: 'specs.codeImports.git.fetch',
    method: 'POST',
    path: '/api/v1/git/:folder/:repository/git-upload-pack',
    params: GitParams,
    response: { kind: 'stream', contentTypes: [GIT_FETCH_RESULT_TYPE] },
    auth: 'public',
    scope: 'none',
    maxBodyBytes: 1 * MiB,
    rawBody: { contentTypes: [GIT_FETCH_REQUEST_TYPE], timeoutSeconds: 600 },
  }),
} as const
