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
 * Why the index did not take a file (CIX-1, `@nexgile/shared/codebase-index/file-rules` `LEFT_OUT_REASONS`; a test
 * compares both): a type it does not read, a folder of downloaded libraries, generated or binary content, a lock file,
 * a file over 512 KB, an ignore file or a tool's own settings, more files than it takes, and the project's setting.
 */
export const LEFT_OUT_REASONS = ['unknown_type', 'dependency', 'generated', 'binary', 'lock_file', 'too_large', 'ignored', 'over_limit', 'setting'] as const
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number]
/** Rows of `leftOut.groups` in one answer; what does not fit is added up per reason. */
export const LEFT_OUT_GROUPS = 40

/** Files left out for one reason. `label` is an extension (`.xyz`, '' for none) or a folder's name; null for the rest of the reason. */
export const leftOutGroup = <R extends readonly [string, ...string[]]>(reasons: R) =>
  z.strictObject({ reason: z.enum(reasons), label: z.string().max(100).nullable(), files: z.number().int().min(1) })

const Commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)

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
  /** More files than the runner indexes (20,000): only the first ones are in it. */
  truncated: z.boolean(),
  /** The default branch's commit the index answers from; null before the first build. */
  commit: Commit.nullable(),
  /** The newest commit pushed while the workspace was stopped, applied when it starts. */
  pendingCommit: Commit.nullable(),
  /** Pushes to the default branch since the workspace stopped. */
  pendingPushes: z.number().int().min(0),
  /** The repository's files the index did not take, by reason, the most first; null until the runner counted them. */
  leftOut: z.strictObject({ files: z.number().int().min(0), groups: z.array(leftOutGroup(LEFT_OUT_REASONS)).max(LEFT_OUT_GROUPS) }).nullable(),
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
