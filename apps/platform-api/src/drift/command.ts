/**
 * SYNC-6 (b): `/nexgile drift` in a pull request comment re-runs the drift check of the pull request's head commit,
 * like **Re-run** on the check run, when the person who wrote it may write to the repository.
 *
 * The Git event subscriber (`webhooks.ts`) reads GitHub's `issue_comment` `created` on a pull request whose comment's
 * first line is the command (any case, spaces around it) and enqueues `drift.command` with ids, the commenter's login
 * and the delivery id: GitHub is not called while the delivery's job runs. The job:
 *
 * - does nothing while OPS-16's `specs.drift_checks` is off, without the GitHub App, or for a repository removed;
 * - asks GitHub for the commenter's permission on the repository (`GET /repos/{owner}/{repo}/collaborators/{login}/permission`
 *   with the `drift_check` token, which holds Metadata read): only `admin` or `write` (a maintainer reads as write) re-run
 *   the check; anyone else, a login GitHub does not know (404) and a bot (left out by the subscriber) change nothing;
 * - reads the pull request (its head commit): a closed one, a draft or one GitHub does not find changes nothing;
 * - enqueues `drift.pull_request` for the head with the trigger `command`, which decides as for any other delivery (the
 *   linked items, the project's settings, forks, the hourly limit of the repository) and, like a re-run, starts a
 *   finished check of that head over. A check of the head that is still queued or running is left as it is.
 *
 * Nothing is written to the pull request: the check run going back to queued is the answer. Logged
 * `drift.command_ignored` with the outcome (ids only, never the comment's text or the login).
 */
import { createJobQueue } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { RetryJobAt } from '../jobs/registry.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRateLimitError } from '../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../modules/git/github/tokens.ts'
import type { DriftEnv } from './env.ts'
import { enqueuePullRequestJob, pullRequestDataOf } from './pull-request-job.ts'

export const COMMAND_JOB = 'drift.command'
export const COMMAND_MAX_ATTEMPTS = 6
/** The command, on a comment's first line. */
export const DRIFT_COMMAND = '/nexgile drift'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** GitHub's logins: letters, digits and single hyphens, at most 39 characters. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

export interface CommandJobPayload {
  repositoryId: string
  prNumber: number
  /** The commenter's GitHub login. */
  login: string
  deliveryId: string
  repositoryPrivate: boolean
}

/** Whether a comment's body asks for a re-run: its first non-empty line is the command (any case). */
export function isDriftCommand(body: unknown): boolean {
  if (typeof body !== 'string') return false
  const first = body.slice(0, 2000).split(/\r?\n/).find((l) => l.trim().length > 0)
  return first !== undefined && first.trim().replace(/\s+/g, ' ').toLowerCase() === DRIFT_COMMAND
}

/**
 * The command of an `issue_comment` delivery, or null: only `created`, on a pull request (GitHub's `issue.pull_request`),
 * written by a person (not a bot), whose first line is the command.
 */
export function driftCommandOf(e: { event: string; action: string | null; payload: unknown }): { prNumber: number; login: string } | null {
  if (e.event !== 'issue_comment' || e.action !== 'created') return null
  const p = (e.payload ?? {}) as { issue?: { number?: unknown; pull_request?: unknown }; comment?: { body?: unknown; user?: { login?: unknown; type?: unknown } } }
  const number = p.issue?.number
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || !p.issue?.pull_request) return null
  const user = p.comment?.user
  if (!user || user.type === 'Bot' || typeof user.login !== 'string' || !LOGIN.test(user.login)) return null
  if (!isDriftCommand(p.comment?.body)) return null
  return { prNumber: number, login: user.login }
}

export function parseCommandJobPayload(p: Record<string, unknown>): CommandJobPayload | null {
  const { repositoryId, prNumber, login, deliveryId, repositoryPrivate } = p
  if (typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof login !== 'string' || !LOGIN.test(login)) return null
  if (typeof deliveryId !== 'string' || deliveryId.length === 0 || typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber < 1) return null
  return { repositoryId, prNumber, login, deliveryId: deliveryId.slice(0, 200), repositoryPrivate: repositoryPrivate === true }
}

/** Enqueue the command's job (the Git event subscriber), once per delivery. */
export async function enqueueCommandJob(env: Pick<DriftEnv, 'db' | 'queue'>, orgId: string, payload: CommandJobPayload): Promise<void> {
  const job = { kind: COMMAND_JOB, orgId, payload: { ...payload }, dedupeKey: `drift-command:${payload.repositoryId}:${payload.prNumber}:${payload.deliveryId}`.slice(0, 400), maxAttempts: COMMAND_MAX_ATTEMPTS }
  if (env.queue) await env.queue.enqueue(job)
  else await env.db.withOrg(orgId, (tx) => createJobQueue(env.db).enqueue(job, tx), { name: 'drift.enqueue_command' })
}

export type CommandOutcome = 'disabled' | 'no_app' | 'not_connected' | 'not_writer' | 'access_lost' | 'not_found' | 'closed' | 'draft' | 'queued'

/** Whether GitHub's permission answer lets the person write: `admin` or `write` (`maintain` reads as `write`). */
export const mayWrite = (answer: unknown): boolean => {
  const a = (answer ?? {}) as { permission?: unknown; role_name?: unknown }
  return a.permission === 'admin' || a.permission === 'write' || a.role_name === 'maintain'
}

/** The `drift.command` handler's work (exported for tests). */
export async function handleDriftCommand(env: DriftEnv, ctx: Pick<JobContext, 'attempt'>, orgId: string, input: CommandJobPayload): Promise<CommandOutcome> {
  const outcome = await decide(env, orgId, input)
  if (outcome !== 'queued') env.logger.info('A drift command changed nothing', { event: 'drift.command_ignored', org_id: orgId, repository_id: input.repositoryId, pr_number: input.prNumber, outcome, attempt: ctx.attempt })
  return outcome
}

async function decide(env: DriftEnv, orgId: string, input: CommandJobPayload): Promise<CommandOutcome> {
  if (!env.enabled(orgId)) return 'disabled'
  const tokens = env.github.tokens
  if (!tokens) return 'no_app'
  const repo = await env.db.withOrg(
    orgId,
    async (tx) =>
      (
        await tx.named('drift.command_repository')<{ fullName: string; installationId: string; removed: boolean }>`
          select full_name as "fullName", installation_id as "installationId", removed_at is not null as removed
          from repositories where org_id = ${tx.orgId} and id = ${input.repositoryId} and provider = 'github'`
      )[0] ?? null,
    { name: 'drift.command_repository' },
  )
  if (!repo || repo.removed) return 'not_connected'
  const [owner, name] = repo.fullName.split('/') as [string, string]
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
  let headSha: string
  try {
    const token = (await tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [input.repositoryId], permissionSet: 'drift_check', purpose: 'platform' })).token
    let permission: unknown
    try {
      const res = await env.github.client.request<unknown>({ endpoint: 'drift.collaborator_permission', path: `${base}/collaborators/${encodeURIComponent(input.login)}/permission`, auth: { kind: 'token', token } })
      env.metrics?.githubRequests.inc({ op: 'read_permission', status: String(res.status) })
      permission = res.data
    } catch (err) {
      // no such person on GitHub: nobody who may write
      if (err instanceof GitHubNotFoundError) return 'not_writer'
      throw err
    }
    if (!mayWrite(permission)) return 'not_writer'
    const res = await env.github.client.request<unknown>({ endpoint: 'drift.pull_request', path: `${base}/pulls/${input.prNumber}`, auth: { kind: 'token', token } })
    env.metrics?.githubRequests.inc({ op: 'read_pull', status: String(res.status) })
    const pr = pullRequestDataOf(res.data)
    if (!pr) return 'not_found'
    if (pr.state !== 'open') return 'closed'
    if (pr.draft) return 'draft'
    headSha = pr.headSha
  } catch (err) {
    if (err instanceof GitHubNotFoundError) return 'not_found'
    if (err instanceof GitHubAuthError || err instanceof GitHubInstallationUnavailableError || err instanceof GitHubTokenRefusedError) return 'access_lost'
    if (err instanceof GitHubRateLimitError) throw new RetryJobAt(new Date(err.resetAt), 'GitHub rate limit')
    throw err
  }
  await enqueuePullRequestJob(env, orgId, { repositoryId: input.repositoryId, prNumber: input.prNumber, headSha, deliveryId: input.deliveryId, trigger: 'command', repositoryPrivate: input.repositoryPrivate })
  env.logger.info('A drift command re-runs a check', { event: 'drift.command_queued', org_id: orgId, repository_id: input.repositoryId, pr_number: input.prNumber })
  return 'queued'
}

/** Registers `drift.command` on the worker's job registry. */
export function registerCommandJob(registry: JobRegistry, envOf: () => DriftEnv | null): void {
  registry.register(COMMAND_JOB, {
    maxAttempts: COMMAND_MAX_ATTEMPTS,
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', prNumber: 12, login: 'octocat', deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958', repositoryPrivate: true },
    async handler(payload, ctx) {
      const env = envOf()
      const input = parseCommandJobPayload(payload)
      if (!env || !input || !ctx.orgId) return
      await handleDriftCommand(env, ctx, ctx.orgId, input)
    },
  })
}
