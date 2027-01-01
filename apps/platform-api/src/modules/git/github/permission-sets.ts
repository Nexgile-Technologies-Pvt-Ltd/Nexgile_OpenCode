/**
 * The permissions of the App's registration (PLT-05 step 1, docs/cloud/github-app.md) and the named permission sets
 * every caller asks for tokens with (step 5), so no caller builds its own:
 *
 * - `runner` (PLT-15, a workspace runner): contents, pull requests and issues write; checks, statuses, actions and
 *   metadata read. A runner can never get checks write, so it cannot forge the drift check.
 * - `runner_talk`, `runner_read` (PRQ-6, the same runner where commits stand in a person's name): what `runner` holds without
 *   writing to the repository, and reading it alone. A session's commands work with these, so that no push goes past the choice.
 * - `drift_check` (SAG-06, inside platform-api only, never handed to a runner): checks write, contents and pull
 *   requests read, issues write (its optional comment), metadata read.
 * - `spec_export` (SPC-13): contents and pull requests write, metadata read.
 * - `spec_pr_sync` (SPC-12, Proposed): pull requests, checks, statuses, contents and metadata read. The checks are read
 *   through the pull request's commits, which GitHub's GraphQL shows of a private repository only with contents.
 *   `spec_pr_sync_comment`: pull requests write, checks, statuses and metadata read, only when it posts a comment.
 * - `spec_link_check` (SPC-09, Proposed): contents and metadata read.
 * - `repository_sync` (this issue's sync job, `GET /installation/repositories`): metadata read.
 * - `repository_read` (the branch list of `GET …/repositories/:id/branches`): contents and metadata read.
 * - `change_reason` (DBR-3.2, "Why?" beside a rule): pull requests, issues and metadata read, for what was written about a
 *   commit.
 * - `person_access` (BRN-4, person-access.ts): metadata read, to ask GitHub which permission a person's linked
 *   account has on a private repository (`GET /repos/{owner}/{name}/collaborators/{login}/permission`).
 * - `review` (PRQ-1, inside platform-api only): checks write for its check run, pull requests write for the comments beside the
 *   lines, issues write for the one summary, contents and metadata read. `review_resolve`: pull requests and contents write, for
 *   the one call that closes a conversation of its own as solved (`resolveReviewThread`): GitHub's page about it names no
 *   permission, and Apps with pull requests write alone were refused. A token of its own, so that nothing else runs with it, and
 *   when it is refused the comment says "Solved" all the same.
 * - `repository_create` (BLD-8, new-repository.ts): makes one repository in an organisation, and nothing else there. Its right,
 *   "Repository creation", is optional (`OPTIONAL_PERMISSIONS`): the App works without it, and says that it is missing.
 *
 * `workflows` is not in the registration: agents cannot change `.github/workflows`, and GitHub refuses such pushes.
 */

export type PermissionLevel = 'read' | 'write'
/**
 * What an owner of the App can add to its registration, for one more thing each; whoever installed it agrees to that once more.
 * `repository_creation` makes repositories and gives no right over those that are there, as `administration` would
 * (https://github.blog/changelog/2026-10-13-github-app-improvements-for-least-privilege-and-management, read 2026-12-30).
 *
 * SCN-3: what GitHub found in the code, secrets and packages. No set holds them, because each of the three may be missing: security/sources/github.ts asks for
 * the one that a call needs, to read, and to write only when it closes or opens an entry again there.
 *
 * AUT-3: `deployments`, for the start of a task when a deployment finished (cowork/repository-news); with it the App can be told of `deployment_status`.
 */
export const OPTIONAL_PERMISSIONS = Object.freeze({ repository_creation: 'write', security_events: 'write', secret_scanning_alerts: 'write', vulnerability_alerts: 'write', deployments: 'read' }) satisfies Readonly<Record<string, PermissionLevel>>

export const TOKEN_PERMISSIONS = ['contents', 'pull_requests', 'issues', 'checks', 'statuses', 'actions', 'metadata', 'repository_creation', 'security_events', 'secret_scanning_alerts', 'vulnerability_alerts', 'deployments'] as const
export type TokenPermission = (typeof TOKEN_PERMISSIONS)[number]
export type PermissionMap = Partial<Record<TokenPermission, PermissionLevel>>

/** What the App is registered with (step 1). A token never asks for more than this and the optional ones. */
export const APP_PERMISSIONS: Readonly<Record<Exclude<TokenPermission, keyof typeof OPTIONAL_PERMISSIONS>, PermissionLevel>> = Object.freeze({
  metadata: 'read',
  contents: 'write',
  pull_requests: 'write',
  issues: 'write',
  checks: 'write',
  statuses: 'read',
  actions: 'read',
})

/** The webhook events the App subscribes to (step 1); `installation` and `installation_repositories` come by default. */
/** SYNC-6: `issue_comment` carries `/nexgile drift` on a pull request (it needs Issues read, which the App has as write). */
/** AUT-3: `issues`, `release` and `workflow_run` start tasks at once. An App without them is looked at by the clock. */
export const APP_EVENTS = ['check_run', 'check_suite', 'issue_comment', 'issues', 'pull_request', 'pull_request_review', 'pull_request_review_comment', 'push', 'release', 'repository', 'status', 'workflow_run'] as const
/** The events that need an optional permission: GitHub sends them once the owner of the App chose both. */
export const OPTIONAL_EVENTS = ['deployment_status'] as const

export const PERMISSION_SETS = {
  runner: { contents: 'write', pull_requests: 'write', issues: 'write', checks: 'read', statuses: 'read', actions: 'read', metadata: 'read' },
  runner_talk: { contents: 'read', pull_requests: 'write', issues: 'write', checks: 'read', statuses: 'read', actions: 'read', metadata: 'read' },
  runner_read: { contents: 'read', metadata: 'read' },
  drift_check: { checks: 'write', contents: 'read', pull_requests: 'read', issues: 'write', metadata: 'read' },
  spec_export: { contents: 'write', pull_requests: 'write', metadata: 'read' },
  spec_pr_sync: { pull_requests: 'read', checks: 'read', statuses: 'read', contents: 'read', metadata: 'read' },
  spec_pr_sync_comment: { pull_requests: 'write', checks: 'read', statuses: 'read', metadata: 'read' },
  spec_link_check: { contents: 'read', metadata: 'read' },
  repository_sync: { metadata: 'read' },
  repository_read: { contents: 'read', metadata: 'read' },
  change_reason: { pull_requests: 'read', issues: 'read', metadata: 'read' },
  person_access: { metadata: 'read' },
  review: { checks: 'write', pull_requests: 'write', issues: 'write', contents: 'read', metadata: 'read' },
  review_resolve: { pull_requests: 'write', contents: 'write', metadata: 'read' },
  repository_create: { repository_creation: 'write', metadata: 'read' },
} as const satisfies Record<string, PermissionMap>

export type PermissionSetName = keyof typeof PERMISSION_SETS

/** Who a token is for: `runner` tokens may hold only what the `runner` set holds. */
export type TokenPurpose = 'runner' | 'platform' | 'dev_script'

/** Sets that may be handed to a runner. */
export const RUNNER_PERMISSION_SETS: readonly PermissionSetName[] = ['runner', 'runner_talk', 'runner_read']

const RANK: Record<string, number> = { read: 1, write: 2, admin: 3 }

/** True when `level` is at most `limit` (`read` ≤ `write` ≤ `admin`); false when `limit` is missing. */
export function withinLevel(level: string, limit: string | undefined): boolean {
  return limit !== undefined && (RANK[level] ?? 99) <= (RANK[limit] ?? 0)
}

const REGISTERED: Readonly<Record<string, PermissionLevel>> = { ...APP_PERMISSIONS, ...OPTIONAL_PERMISSIONS }

/**
 * Why `permissions` cannot be asked for (an unknown permission such as `workflows`, more than the App's registration,
 * more than the installation was granted, or more than a runner may hold), or null when it can.
 */
export function permissionProblem(permissions: Record<string, string>, opts: { granted?: Record<string, string>; purpose?: TokenPurpose } = {}): string | null {
  const names = Object.keys(permissions)
  if (names.length === 0) return 'asks for no permission'
  for (const name of names) {
    const level = permissions[name]!
    if (!(TOKEN_PERMISSIONS as readonly string[]).includes(name)) return `asks for ${name}, which the App is not registered with`
    if (level !== 'read' && level !== 'write') return `asks for ${name}: ${level} (only read or write)`
    if (!withinLevel(level, REGISTERED[name])) return `asks for ${name}: ${level}, more than the App's registration (${REGISTERED[name]})`
    if (opts.granted && !withinLevel(level, opts.granted[name])) return `asks for ${name}: ${level}, more than the installation was granted (${opts.granted[name] ?? 'none'})`
    if (opts.purpose === 'runner' && !withinLevel(level, (PERMISSION_SETS.runner as Record<string, string>)[name])) return `asks for ${name}: ${level}, more than a runner may hold`
  }
  return null
}

/** The set's permissions as a plain object. */
export function permissionsOf(set: PermissionSetName): Record<string, PermissionLevel> {
  return { ...PERMISSION_SETS[set] }
}
