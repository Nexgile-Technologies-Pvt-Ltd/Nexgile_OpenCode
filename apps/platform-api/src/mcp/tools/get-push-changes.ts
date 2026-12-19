/**
 * `get_push_changes` (SYNC-1.1): what a push changed in a connected GitHub repository, from `before` to `after`, through
 * SPC-13's Git host client with PLT-05's `spec_link_check` installation tokens (contents and metadata read, as SPC-09's
 * link checks; the same comparison BRN-3.2 reads for moved files). GitHub's three-dot comparison gives each file's path, its earlier path after a rename, its status, its
 * line counts and its diff:
 *
 * - diffs are given for a push of at most 200 files (`pushFilesWithDiffs`) and up to 400 KB of diff in all
 *   (`pushDiffBytes`, in the order GitHub lists the files); a larger push is listed by file only (`too_many_files`), a
 *   file past the budget has none (`size_limit`), and one GitHub shows no diff for (binary, too large) neither
 *   (`not_given`);
 * - GitHub lists at most 300 files: then `complete` is false;
 * - credential-looking values in diffs are masked (`redactSecretsInText`) before they reach a model, as code search hits.
 *
 * Needs `specs:read` and a role on a live project the repository is connected to (Viewers too); otherwise the repository
 * is not found. `feature_disabled` while the organisation's `specs.repo_sync` is off (it turns off Specs' reads of
 * GitHub); `unavailable` when the GitHub App is not configured, the repository is on GitLab, the installation is
 * suspended or removed, or GitHub fails; `rate_limited` at GitHub's limit; `not_found` for a commit GitHub does not
 * have. Paths and diffs are never logged: the call's audit event holds the arguments' ids only.
 */
import { PUSH_COMPARE_STATUSES, SPECS_MCP_LIMITS, type PUSH_FILE_STATUSES, type PUSH_PATCH_OMITTED } from '@nexgile/platform-client/mcp-tools'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { GitHubError, GitHubRateLimitError, isGitHubUnavailable, type CommitChanges, type ComparedFileChanges } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../../modules/git/github/tokens.ts'
import { githubHost } from '../../specs/repo-sync/routes.ts'
import { connectedRepository } from '../../specs/repo-sync/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { findOne, organisationsOf, requireScope } from './lookup.ts'
import type { McpOrganisation } from '../store.ts'
import { findVisibleRepository } from './repositories.ts'

type FileStatus = (typeof PUSH_FILE_STATUSES)[number]
type Omitted = (typeof PUSH_PATCH_OMITTED)[number]

export interface PushFile {
  path: string
  previousPath: string | null
  status: FileStatus
  additions: number
  deletions: number
  patch: string | null
  patchOmitted: Omitted | null
}

export interface PushFileLimits {
  filesWithDiffs: number
  diffBytes: number
  pathChars: number
}

const DEFAULT_LIMITS: PushFileLimits = {
  filesWithDiffs: SPECS_MCP_LIMITS.pushFilesWithDiffs,
  diffBytes: SPECS_MCP_LIMITS.pushDiffBytes,
  pathChars: SPECS_MCP_LIMITS.pushPathChars,
}

const utf8 = new TextEncoder()

/**
 * The files of a comparison as the tool answers them: diffs (credentials masked) while the push has at most
 * `filesWithDiffs` files and the answer's `diffBytes` last, in GitHub's order. Pure.
 */
export function pushFiles(files: readonly ComparedFileChanges[], limits: PushFileLimits = DEFAULT_LIMITS): { files: PushFile[]; diffBytes: number } {
  const byFileOnly = files.length > limits.filesWithDiffs
  let used = 0
  const out = files.map((f): PushFile => {
    const base = {
      path: f.path.slice(0, limits.pathChars),
      previousPath: f.previousPath === null ? null : f.previousPath.slice(0, limits.pathChars),
      // parseComparison reads a status GitHub may add later as `changed`
      status: f.status satisfies FileStatus,
      additions: f.additions,
      deletions: f.deletions,
    }
    if (byFileOnly) return { ...base, patch: null, patchOmitted: 'too_many_files' }
    if (f.patch === null) return { ...base, patch: null, patchOmitted: 'not_given' }
    const patch = redactSecretsInText(f.patch)
    const bytes = utf8.encode(patch).byteLength
    if (used + bytes > limits.diffBytes) return { ...base, patch: null, patchOmitted: 'size_limit' }
    used += bytes
    return { ...base, patch, patchOmitted: null }
  })
  return { files: out, diffBytes: used }
}

/** `feature_disabled` while Specs' reads of GitHub are off for the organisation (OPS-16's `specs.repo_sync`). */
function requireRepoSync(deps: McpToolDeps, ctx: McpToolContext, org: Pick<McpOrganisation, 'id'>): void {
  if (!deps.app.flags.isEnabled('specs.repo_sync', { orgId: org.id, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', "Reading repositories is turned off for now in this organisation.", { flag: 'specs.repo_sync' })
  }
}

/** A failure of GitHub or of the installation as a tool error (never GitHub's own message, which may name paths). */
function githubFailure(err: unknown): McpToolFailure | null {
  if (err instanceof GitHubRateLimitError) return new McpToolFailure('rate_limited', "GitHub's rate limit for this repository is reached: try again later.")
  if (err instanceof GitHubInstallationUnavailableError) {
    return new McpToolFailure('unavailable', `The GitHub App's installation for this repository is ${err.reason === 'suspended' ? 'suspended' : 'removed'}: an organisation admin fixes it in the web app.`, {
      reason: `installation_${err.reason}`,
    })
  }
  if (err instanceof GitHubTokenRefusedError) return new McpToolFailure('unavailable', 'GitHub refused access to this repository for now.', { reason: 'github_refused' })
  if (isGitHubUnavailable(err)) return new McpToolFailure('unavailable', 'GitHub did not answer: try again in a moment.', { reason: 'github_unavailable' })
  if (err instanceof GitHubError) return new McpToolFailure('unavailable', 'GitHub could not compare these commits.', { reason: 'github_error', status: err.status })
  return null
}

export const getPushChangesTool = defineSpecsTool('get_push_changes', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const before = input.before.toLowerCase()
  const after = input.after.toLowerCase()
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'get_push_changes', `The repository ${input.repository}`, async (tx) => {
    const repo = await findVisibleRepository(deps, tx, ctx.actor, input.repository)
    return repo ? { ...repo, connected: await connectedRepository(tx, repo.projectId, repo.connectionId) } : null
  })
  const repo = found.hit
  requireRepoSync(deps, ctx, found.org)
  if (repo.provider !== 'github') throw new McpToolFailure('unavailable', 'The changes of a push are read from GitHub repositories only.', { reason: 'not_github' })
  if (repo.removed) throw new McpToolFailure('repository_not_connected', `${repo.fullName} was removed from the organisation's GitHub App installation: a project admin connects it again in the web app.`)
  const ref = { orgId: found.org.id, repositoryId: repo.connectionId, owner: repo.connected.owner, name: repo.connected.name }
  let comparison: CommitChanges | null
  try {
    const host = githubHost(deps.app, 'spec_link_check')(found.org.id, repo.connected)
    if (!host.compareCommits) throw new McpToolFailure('unavailable', 'The changes of a push are read from GitHub repositories only.', { reason: 'not_github' })
    comparison = await host.compareCommits(ref, before, after)
  } catch (err) {
    const failure = githubFailure(err)
    if (failure) throw failure
    throw err
  }
  if (!comparison) throw new McpToolFailure('not_found', `GitHub has no commit ${before.slice(0, 12)} or ${after.slice(0, 12)} in ${repo.fullName}.`)
  const status = (PUSH_COMPARE_STATUSES as readonly string[]).includes(comparison.status) ? (comparison.status as (typeof PUSH_COMPARE_STATUSES)[number]) : null
  if (!status) throw new McpToolFailure('unavailable', 'GitHub could not compare these commits.', { reason: 'github_error' })
  // the call acted on the project it found the repository through (its audit event)
  ctx.scope.projectId = repo.projectId
  const shaped = pushFiles(comparison.files)
  const complete = !comparison.truncated
  const result = {
    repository: { id: repo.id, fullName: repo.fullName },
    before,
    after,
    status,
    commits: comparison.totalCommits,
    files: shaped.files,
    complete,
    diffBytes: shaped.diffBytes,
  }
  const lines = shaped.files.slice(0, 50).map((f) => `- ${f.status} ${f.previousPath ? `${f.previousPath} → ` : ''}${f.path} (+${f.additions} −${f.deletions})${f.patchOmitted ? ` [no diff: ${f.patchOmitted.replaceAll('_', ' ')}]` : ''}`)
  const head = `${repo.fullName} ${before.slice(0, 12)}…${after.slice(0, 12)}: ${comparison.totalCommits} commit${comparison.totalCommits === 1 ? '' : 's'}, ${shaped.files.length}${complete ? '' : '+'} file${shaped.files.length === 1 ? '' : 's'} changed.`
  const more = shaped.files.length > 50 ? `\n…and ${shaped.files.length - 50} more (all are in the structured result).` : ''
  const partial = complete ? '' : '\n\n_GitHub lists at most 300 files: this push changed more, which are not listed._'
  const text = shaped.files.length === 0 ? `${head}\nNo file changed.` : `${head}\n${lines.join('\n')}${more}${partial}`
  return { result, text }
})
