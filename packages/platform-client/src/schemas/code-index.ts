/**
 * The code index of a workspace's repositories (SAG-07). The runner keeps one index per repository it checks out,
 * over its default branch; these routes read how fresh it is and ask for a full rebuild. docs/cloud/code-index.md has
 * what is indexed, the limits and the freshness rules.
 *
 * GET  /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index          workspaces.codeIndex.get      workspace.connect or workspace.manage
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index/rebuild  workspaces.codeIndex.rebuild  the owner or workspace.manage
 *
 * The status comes from the running runner (at most 5 s); when the workspace is stopped, or the runner does not answer
 * in time, it is the last status platform-api kept, with `cached: true`. A rebuild needs a running workspace (409
 * `workspace_not_running`) and answers 202 at once: the runner reads every file again in the background.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { WorkspaceParams } from './workspaces.ts'

/** `unknown`: the runner has not reported this repository yet (a new workspace, or one that never ran since). */
export const CODE_INDEX_STATES = ['unknown', 'idle', 'indexing', 'ready', 'error'] as const
export type CodeIndexState = (typeof CODE_INDEX_STATES)[number]

/** Why the last refresh failed (the runner's `CodeIndexErrorCode` of a refresh; the previous index still answers). */
export const CODE_INDEX_ERROR_CODES = ['no_checkout', 'worktree_failed', 'fetch_failed', 'commit_not_found', 'checkout_failed', 'index_failed'] as const

/**
 * The EBCDIC code pages a project can name for the mainframe files of a repository (CIX-9,
 * `@nexgile/shared/codebase-index/charset` `CODE_PAGES`; a test keeps them the same).
 */
export const CODE_PAGES = [
  'ibm037', 'ibm273', 'ibm277', 'ibm278', 'ibm280', 'ibm284', 'ibm285', 'ibm297', 'ibm500', 'ibm1047',
  'ibm1140', 'ibm1141', 'ibm1142', 'ibm1143', 'ibm1144', 'ibm1145', 'ibm1146', 'ibm1147', 'ibm1148',
] as const
export const CodePageSchema = z.enum(CODE_PAGES)
export type CodePage = z.infer<typeof CodePageSchema>

/**
 * What the files are written in that hold a company's rules as such, or compute its figures (CIX-10), and that are read
 * in words (CIX-8, `@nexgile/shared/codebase-index/readers` `RULES_LANGUAGES`; a test keeps them the same). The last three
 * are the platforms whose exports are read (DBR-9).
 */
export const RULE_FILE_LANGUAGES = ['BPMN', 'DMN', 'Drools', 'Drools decision table', 'SSIS', 'SSRS', 'SAS', 'Jupyter', 'ServiceNow', 'Power Platform', 'SAP'] as const
/** Whether a platform delivers an object of its configuration, the company changed it, or made it (DBR-9, `OBJECT_ORIGINS`; the same test). */
export const RULE_FILE_ORIGINS = ['standard', 'configured', 'custom'] as const
export const RULE_FILE_ENTRY_KINDS = ['process', 'decision', 'rule', 'load', 'report', 'dataset', 'program', 'macro', 'step', 'notebook'] as const

/**
 * Why the index did not take a file (CIX-1, `@nexgile/shared/codebase-index/file-rules` `LEFT_OUT_REASONS`; a test
 * compares both): a type it does not read, a folder of downloaded libraries, generated or binary content, a lock file,
 * a file over the size limit of its kind, an ignore file or a tool's own settings, more files than it takes, and the project's setting.
 */
export const LEFT_OUT_REASONS = ['unknown_type', 'dependency', 'generated', 'binary', 'lock_file', 'too_large', 'ignored', 'over_limit', 'setting'] as const
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number]
/** Rows of `leftOut.groups` in one answer; what does not fit is added up per reason. */
export const LEFT_OUT_GROUPS = 40

/** Files left out for one reason. `label` is an extension (`.xyz`, '' for none) or a folder's name; null for the rest of the reason. */
export const leftOutGroup = <R extends readonly [string, ...string[]]>(reasons: R) =>
  z.strictObject({ reason: z.enum(reasons), label: z.string().max(100).nullable(), files: z.number().int().min(1) })

/**
 * Files that are in the index as plain text only, by their type (`BPMN`): its reader could not read them, because they
 * are damaged or name other documents (CIX-8). They are not among `files` of what was left out.
 */
export const readAsText = z.array(z.strictObject({ label: z.string().max(100), files: z.number().int().min(1) })).max(LEFT_OUT_GROUPS)

const Commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)

/** Rows of `areas`: the folders a project puts first and those a run works on. */
export const CODE_INDEX_AREAS = 150

/** RPO-6: a folder whose files are indexed before the others. */
export const CodeIndexArea = z.strictObject({
  folder: z.string().min(1).max(1_000),
  /** A run works on it now: it is indexed beside the rest until the run is over. */
  open: z.boolean(),
  files: z.number().int().min(0),
  indexed: z.number().int().min(0),
})
export type CodeIndexArea = z.infer<typeof CodeIndexArea>

/** The most submodules of a repository that are looked at, those of its submodules with them. */
export const REPOSITORY_SUBMODULES = 100

/**
 * What became of a submodule (RPO-11, `SUBMODULE_STATES` of `@nexgile/shared/codebase-index/git-pointers`; a test compares
 * both): `read`; `not_connected`: its repository is on a host the organisation uses, and not connected here; `other_host`:
 * it is on another host; `refused`: its address is none that is followed (a local path, a command, another protocol);
 * `no_address`: `.gitmodules` does not say where it is; `too_deep`: more than three levels down; `commit_missing`: its
 * repository does not have the pinned commit; `unavailable`: it could not be read this time.
 */
export const REPOSITORY_SUBMODULE_STATES = ['read', 'not_connected', 'other_host', 'refused', 'no_address', 'too_deep', 'commit_missing', 'unavailable'] as const

export const RepositorySubmodule = z.strictObject({
  /** Its folder. */
  path: z.string().min(1).max(1_000),
  /** The path of its repository, as its address names it; null when the address names none. */
  repository: z.string().min(1).max(2_048).nullable(),
  /** The host of that address, when it is not the one of the repository that has the submodule. */
  host: z.string().min(1).max(2_048).nullable(),
  state: z.enum(REPOSITORY_SUBMODULE_STATES),
})
export type RepositorySubmodule = z.infer<typeof RepositorySubmodule>

export const CodeIndexRepository = z.strictObject({
  /** PLT-05's repository id. */
  repositoryId: Id,
  /** `owner/name`. */
  fullName: z.string().min(3).max(512),
  state: z.enum(CODE_INDEX_STATES),
  /** Files, chunks and symbols in the index (0 before the first build). */
  fileCount: z.number().int().min(0),
  chunkCount: z.number().int().min(0),
  symbolCount: z.number().int().min(0),
  /** RPO-6: the files the index would hold with room for all of them; null from a runner that does not say. */
  fileTotal: z.number().int().min(0).nullable(),
  /** More files than the runner has room for: those of `areas` are in it first, then those nearest the root. */
  truncated: z.boolean(),
  /** RPO-6: the folders that come first, in their order, while there is not room for all files. */
  areas: z.array(CodeIndexArea).max(CODE_INDEX_AREAS),
  /** The default branch's commit the index answers from; null before the first build. */
  commit: Commit.nullable(),
  /** The newest commit pushed while the workspace was stopped, applied when it starts. */
  pendingCommit: Commit.nullable(),
  /** Pushes to the default branch since the workspace stopped. */
  pendingPushes: z.number().int().min(0),
  /** The repository's files the index did not take, by reason, the most first; null until the runner counted them. */
  leftOut: z.strictObject({ files: z.number().int().min(0), groups: z.array(leftOutGroup(LEFT_OUT_REASONS)).max(LEFT_OUT_GROUPS), asText: readAsText }).nullable(),
  /** RPO-11: the submodules of the checkout, by folder; absent when there are none, or the runner did not say. */
  submodules: z.array(RepositorySubmodule).max(REPOSITORY_SUBMODULES).optional(),
  /** The last refresh's failure: a code and a fixed sentence, never a file path. */
  lastError: z.strictObject({ code: z.string().min(1).max(40), message: z.string().max(200), at: Timestamp }).nullable(),
  /** When the index last changed (the runner's clock). */
  indexedAt: Timestamp.nullable(),
  /** When platform-api last heard from the runner about this repository. */
  updatedAt: Timestamp.nullable(),
})
export type CodeIndexRepository = z.infer<typeof CodeIndexRepository>

export const CodeIndexAnswer = z.strictObject({
  repositories: z.array(CodeIndexRepository),
  /** The status is platform-api's last copy: the workspace is not running, or its runner did not answer in 5 s. */
  cached: z.boolean(),
})
export type CodeIndexAnswer = z.infer<typeof CodeIndexAnswer>

export const RebuildCodeIndexBody = z.strictObject({
  /** The repository to read again, by PLT-05 id; one of the workspace's repositories. */
  repositoryId: Id,
})

export const RebuildCodeIndexAnswer = z.strictObject({ queued: z.literal(true) })

export const CODE_INDEX_ROUTES = {
  'workspaces.codeIndex.get': defineRoute({
    id: 'workspaces.codeIndex.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/code-index',
    params: WorkspaceParams,
    response: CodeIndexAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'workspaces.codeIndex.rebuild': defineRoute({
    id: 'workspaces.codeIndex.rebuild',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/code-index/rebuild',
    params: WorkspaceParams,
    body: RebuildCodeIndexBody,
    response: RebuildCodeIndexAnswer,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 1_024,
  }),
} as const
