/**
 * The GitHub writes of drift checks (SAG-06 step 5): each is its own PLT-02 job `drift.github_write`
 * `{ driftCheckId, op }`, at most 4 attempts.
 *
 * - `sync` makes the check run show the row's state: it creates "Nexgile drift check" on the head commit when the row
 *   has none yet (queued, or already completed when the row was decided at once), else updates it (in progress,
 *   completed with its conclusion and output). It reads the row when it runs, so writes that run late or twice show
 *   the latest state.
 * - `comment` writes the optional pull request comment (`comment.ts`).
 *
 * Only PLT-05's `drift_check` installation token is used (checks write; a person's token cannot create check runs).
 * A 5xx, a timeout or a rate limit is tried again (PLT-02's backoff; a rate limit waits for its reset); after the
 * last attempt the row is `stale` with `github_unavailable`. A 401, 403 or 404 (the App uninstalled, the repository
 * removed) is not tried again: the row is `stale` with `github_access_lost` at once. `stale_from` keeps the state
 * GitHub should show, so Retry (`specs.drift.retry`) writes it again.
 *
 * Logged `drift.github_write_failed` (op, status; ids only) and counted in `drift_github_requests_total{op,status}`.
 *
 * SYNC-6: a GitLab merge request's check is the commit status "Nexgile drift check" on its head commit (on its source
 * branch), an Azure DevOps pull request's (RPO-3.2) its status and a Bitbucket pull request's (RPO-4) the build status of
 * that name (`connected-host.ts`), written with the connection's credential (`writeToConnectedHost`); the `comment` op writes its note (`comment.ts`).
 * GitLab has no `queued`, `in progress` or `neutral`: queued and running are `pending`, and a state GitLab shows
 * already is not written again (`GET` of the commit's statuses first: GitLab refuses `pending` on `pending`, and
 * adds a second status for a finished one), success is `success`, failure `failed`, a cancelled check `canceled`, a check that compared
 * nothing (a reason, or `skipped`) `skipped`, and a verdict whose differences the project does not fail on (`neutral`)
 * `success` with "(information only)", so it never fails a pipeline the project did not ask it to. The description is
 * the check run's title (at most 255 characters) and the link is the check in Nexgile. The same errors end in the same
 * states (`github_access_lost`, `github_unavailable`), named for GitHub but meaning the repository's host.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { RetryJobAt, type JobContext } from '../jobs/registry.ts'
import { checkRunThere } from '../modules/git/github/check-runs.ts'
import { GitHubAuthError, GitHubError, GitHubNotFoundError, GitHubRateLimitError } from '../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../modules/git/github/tokens.ts'
import { recordSpecsEvent } from '../specs/activity.ts'
import type { GitLabCommitState } from '../specs/repo-sync/gitlab-host-client.ts'
import { HOST_NAMES, HostAccessError, HostRateLimitError, HostRequestError, HostScopeError } from '../specs/repo-sync/host-error-types.ts'
import { connectedDriftHost } from './connected-host.ts'
import type { DriftEnv } from './env.ts'
import { cancelledOutput, outcomeOf, reasonOutput, type CheckOutput } from './output.ts'
import { isUrgentReason, urgentOutput } from './urgent.ts'
import { readCheck, shownStatus, type DriftCheckRow } from './store.ts'

export const CHECK_NAME = 'Nexgile drift check'
export const GITHUB_WRITE_JOB = 'drift.github_write'
/**
 * A write holds the check's lock while the host is asked, and the database hears nothing in the meantime: up to eleven calls of 10 s for a
 * comment (`comment.ts`), or the two minutes for which a job waits when Azure DevOps or Bitbucket says that it is asked too often.
 */
export const HOST_SILENCE_MS = 5 * 60_000
export const GITHUB_WRITE_MAX_ATTEMPTS = 4
/** GitHub's limit for `output.summary` and `output.text` is 65,535 characters; the summary stops before it. */
export const OUTPUT_MAX_CHARS = 60_000

export type WriteOp = 'sync' | 'comment'

/** Jobs are enqueued only in the transaction that changed their row. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('drift writes are enqueued in the transaction of the change only')
    },
  }),
)

/** Enqueue a GitHub write of `driftCheckId`; `tag` tells two writes of the same op apart (a second enqueue of the same tag adds nothing). */
export async function enqueueGitHubWrite(tx: OrgTx, driftCheckId: string, op: WriteOp, tag: string): Promise<void> {
  await IN_TX.enqueue({ kind: GITHUB_WRITE_JOB, payload: { driftCheckId, op }, dedupeKey: `drift-write:${driftCheckId}:${op}:${tag}`, maxAttempts: GITHUB_WRITE_MAX_ATTEMPTS }, tx)
}

/** The project page in Nexgile a check run links to (its "Drift checks" list, this check selected). */
export async function detailsUrlOf(env: Pick<DriftEnv, 'publicUrl'>, tx: OrgTx, row: Pick<DriftCheckRow, 'id' | 'projectId'>): Promise<string> {
  const rows = await tx.named('drift.details_url')<{ slug: string; key: string }>`
    select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${row.projectId}`
  const found = rows[0]
  const base = env.publicUrl.replace(/\/+$/, '')
  if (!found) return base
  return `${base}/o/${encodeURIComponent(found.slug)}/specs/${encodeURIComponent(found.key)}/settings/drift-checks?check=${row.id}`
}

/** Every string that reaches GitHub is masked and cut to GitHub's limit. */
export function forGitHub(output: CheckOutput): CheckOutput {
  return { title: redactSecretsInText(output.title).slice(0, 255), summary: redactSecretsInText(output.summary).slice(0, OUTPUT_MAX_CHARS) }
}

/**
 * The completed output of a check that compared something. Set by the drift job module (`summary.ts`), which reads
 * the job's report; until then a check with counts says them.
 */
export type VerdictOutput = (env: DriftEnv, tx: OrgTx, row: DriftCheckRow, detailsUrl: string) => Promise<CheckOutput>
let verdictOutput: VerdictOutput = async (_env, _tx, row, detailsUrl) => {
  const c = row.counts
  return { title: c ? `${c.matches} of ${c.items} work items match the spec` : 'The drift check completed', summary: `[Details in Nexgile](${detailsUrl})` }
}
export function setVerdictOutput(f: VerdictOutput): void {
  verdictOutput = f
}

interface CheckRunState {
  status: 'queued' | 'in_progress' | 'completed'
  conclusion?: string
  started_at?: string
  completed_at?: string
  output?: CheckOutput
}

/** What a completed check says: its verdict, or why it compared nothing. */
async function completedOutput(env: DriftEnv, tx: OrgTx, row: DriftCheckRow, detailsUrl: string): Promise<CheckOutput> {
  if (row.reason === null) return verdictOutput(env, tx, row, detailsUrl)
  if (isUrgentReason(row.reason)) return urgentOutput(tx, row, row.reason, detailsUrl, env.now())
  return reasonOutput(row.reason, detailsUrl, env.perRepositoryPerHour)
}

async function stateOf(env: DriftEnv, tx: OrgTx, row: DriftCheckRow, detailsUrl: string): Promise<CheckRunState> {
  const shown = shownStatus(row)
  if (shown === 'queued') return { status: 'queued' }
  if (shown === 'running') return { status: 'in_progress', started_at: row.updatedAt.toISOString() }
  const completedAt = (row.completedAt ?? new Date(env.now())).toISOString()
  if (shown === 'canceled') return { status: 'completed', conclusion: 'cancelled', completed_at: completedAt, output: forGitHub(cancelledOutput(detailsUrl)) }
  const conclusion = row.conclusion ?? 'neutral'
  const output = await completedOutput(env, tx, row, detailsUrl)
  return { status: 'completed', conclusion, completed_at: completedAt, output: forGitHub(output) }
}

const statusLabel = (err: unknown): string => {
  if (err instanceof GitHubError && err.status) return String(err.status)
  if (err instanceof HostRequestError && err.status) return String(err.status)
  if (err instanceof HostRateLimitError) return String(err.status)
  if (err instanceof HostAccessError) return '401'
  if (err instanceof HostScopeError) return '403'
  return 'error'
}

/** The row's writes failed for good: `stale`, keeping the state GitHub should show. */
async function markStale(env: DriftEnv, orgId: string, id: string, why: 'github_access_lost' | 'github_unavailable'): Promise<void> {
  await env.db.withOrg(
    orgId,
    (tx) => tx.named('drift.stale')`
      update drift_checks set stale_from = coalesce(stale_from, status), status = 'stale', github_error = ${why}, updated_at = now()
      where org_id = ${tx.orgId} and id = ${id} and status <> 'stale'`,
    { name: 'drift.stale' },
  )
  env.logger.warn('A drift check could not be written to GitHub', { event: 'drift.check_stale', org_id: orgId, drift_check_id: id, reason: why })
}

/** One GitHub write (the `drift.github_write` handler). */
export async function writeToGitHub(env: DriftEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, driftCheckId: string, op: WriteOp): Promise<void> {
  const first = await env.db.withOrg(orgId, (tx) => readCheck(tx, driftCheckId), { name: 'drift.write_read' })
  if (!first || first.status === 'stale') return
  if (op === 'comment') return writeComment(env, ctx, orgId, first)
  if (first.provider !== 'github') return writeToConnectedHost(env, ctx, orgId, first)
  const tokens = env.github.tokens
  if (!tokens) return
  const repo = await env.db.withOrg(
    orgId,
    async (tx) => (await tx.named('drift.write_repository')<{ installationId: string | null; removed: boolean }>`
      select installation_id as "installationId", removed_at is not null as removed from repositories where org_id = ${tx.orgId} and id = ${first.repositoryId}`)[0] ?? null,
    { name: 'drift.write_repository' },
  )
  if (!repo || repo.removed || !repo.installationId) return markStale(env, orgId, driftCheckId, 'github_access_lost')
  const opName = first.checkRunId ? 'update' : 'create'
  try {
    const token = (await tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [first.repositoryId], permissionSet: 'drift_check', purpose: 'platform' })).token
    // read again with the URL and the output in one transaction: what GitHub gets is the row's state now
    await env.db.withOrg(
      orgId,
      async (tx) => {
        // locked while GitHub is called: two writes of one check never both create a check run
        const row = await readCheck(tx, driftCheckId, { lock: true })
        if (!row || row.status === 'stale') return
        const detailsUrl = await detailsUrlOf(env, tx, row)
        const state = await stateOf(env, tx, row, detailsUrl)
        const [owner, name] = row.fullName.split('/') as [string, string]
        const repository = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
        const base = `${repository}/check-runs`
        const keep = (id: number) => tx.named('drift.check_run_created')`update drift_checks set check_run_id = ${id}, updated_at = now() where org_id = ${tx.orgId} and id = ${row.id} and check_run_id is null`
        let { checkRunId } = row
        if (!checkRunId) {
          checkRunId = await checkRunThere(
            async (path, query) => (await env.github.client.request({ endpoint: 'drift.check_run_find', path: `${repository}${path}`, query, auth: { kind: 'token', token } })).data,
            { headSha: row.headSha, name: CHECK_NAME, externalId: row.id },
          )
          if (checkRunId !== null) await keep(checkRunId)
        }
        if (checkRunId) {
          await env.github.client.request({ endpoint: 'drift.check_run_update', method: 'PATCH', path: `${base}/${checkRunId}`, auth: { kind: 'token', token }, json: { ...state, details_url: detailsUrl } })
          env.metrics?.githubRequests.inc({ op: 'update', status: '200' })
        } else {
          const res = await env.github.client.request<{ id: number }>({
            endpoint: 'drift.check_run_create',
            method: 'POST',
            path: base,
            auth: { kind: 'token', token },
            json: { name: CHECK_NAME, head_sha: row.headSha, external_id: row.id, details_url: detailsUrl, ...state },
          })
          env.metrics?.githubRequests.inc({ op: 'create', status: String(res.status) })
          await keep(res.data.id)
        }
        if (state.status === 'completed') await onCompletedWrite(env, tx, row)
      },
      { name: 'drift.write', silentMs: HOST_SILENCE_MS },
    )
  } catch (err) {
    return staleAfterFailure(env, ctx, orgId, driftCheckId, opName, err)
  }
}

/** SYNC-6: the GitLab commit state of a completed check's conclusion (GitLab has no `neutral`). */
export function gitlabStateOf(conclusion: string, reason: string | null): GitLabCommitState {
  if (conclusion === 'failure') return 'failed'
  if (conclusion === 'cancelled') return 'canceled'
  if (conclusion === 'skipped' || reason !== null) return 'skipped'
  return 'success'
}

/** SYNC-6: the status a row's state shows on a connected host, its description, and whether it is the completed state. */
async function hostStatusOf(env: DriftEnv, tx: OrgTx, row: DriftCheckRow, detailsUrl: string): Promise<{ state: GitLabCommitState; description: string; completed: boolean }> {
  const shown = shownStatus(row)
  if (shown === 'queued') return { state: 'pending', description: 'The drift check is queued.', completed: false }
  if (shown === 'running') return { state: 'pending', description: 'The drift check is running.', completed: false }
  if (shown === 'canceled') return { state: 'canceled', description: forGitHub(cancelledOutput(detailsUrl)).title, completed: true }
  const conclusion = row.conclusion ?? 'neutral'
  const output = await completedOutput(env, tx, row, detailsUrl)
  const state = gitlabStateOf(conclusion, row.reason)
  const title = forGitHub(output).title
  return { state, description: state === 'success' && conclusion === 'neutral' ? `${title} (information only)` : title, completed: true }
}

/** GitLab, which takes the shortest, keeps a status's link at 255 characters: the check's page, else the project's drift settings, else none. */
export function statusUrlOf(detailsUrl: string): string | null {
  if (detailsUrl.length <= 255) return detailsUrl
  const page = detailsUrl.split('?')[0]!
  return page.length <= 255 ? page : null
}

/** SYNC-6 and RPO-3.2: one write of the status on a pull request of a connected host (the `sync` op). */
async function writeToConnectedHost(env: DriftEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, first: DriftCheckRow): Promise<void> {
  const repo = await env.db.withOrg(
    orgId,
    async (tx) => (await tx.named('drift.write_repository')<{ installationId: string | null; removed: boolean }>`
      select installation_id as "installationId", removed_at is not null as removed from repositories where org_id = ${tx.orgId} and id = ${first.repositoryId}`)[0] ?? null,
    { name: 'drift.write_repository' },
  )
  if (!repo || repo.removed || !repo.installationId) return markStale(env, orgId, first.id, 'github_access_lost')
  const host = connectedDriftHost(env, first.provider, orgId, { installationId: repo.installationId, gitRepositoryId: first.repositoryId })
  if (!host) return
  const op = host.ops.status
  try {
    const show = await host.statusWriter(first.prNumber)
    await env.db.withOrg(
      orgId,
      async (tx) => {
        // locked while the host is called: two writes of one check never run at once
        const row = await readCheck(tx, first.id, { lock: true })
        if (!row || row.status === 'stale') return
        const detailsUrl = await detailsUrlOf(env, tx, row)
        const status = await hostStatusOf(env, tx, row, detailsUrl)
        const written = await show(row.headSha, { state: status.state, name: CHECK_NAME, targetUrl: statusUrlOf(detailsUrl), description: status.description })
        if (written !== null) env.metrics?.githubRequests.inc({ op, status: written })
        if (status.completed) await onCompletedWrite(env, tx, row)
      },
      { name: 'drift.write_connected', silentMs: HOST_SILENCE_MS },
    )
  } catch (err) {
    return staleAfterFailure(env, ctx, orgId, first.id, op, err)
  }
}

/**
 * After the completed state reached GitHub: the audit row `specs.drift.check_completed` (actor system) once per
 * check, the metrics and the log, and the optional comment.
 */
let afterCompleted: (env: DriftEnv, tx: OrgTx, row: DriftCheckRow) => Promise<void> = async () => {}
export function setAfterCompleted(f: (env: DriftEnv, tx: OrgTx, row: DriftCheckRow) => Promise<void>): void {
  afterCompleted = f
}

/** When this run of the check was queued. A re-run starts the head's row over, so its agent job knows it and the row's own time does not. */
async function queuedAtOf(tx: OrgTx, row: DriftCheckRow): Promise<Date> {
  if (!row.jobId) return row.createdAt
  const jobs = await tx.named('drift.completed_queued_at')<{ createdAt: Date }>`select created_at as "createdAt" from agent_jobs where org_id = ${tx.orgId} and id = ${row.jobId}`
  return jobs[0]?.createdAt ?? row.createdAt
}

async function onCompletedWrite(env: DriftEnv, tx: OrgTx, row: DriftCheckRow): Promise<void> {
  // once per completion: the first write that shows it marks the row
  const marked = await tx.named('drift.completed_reported')<{ id: string }>`
    update drift_checks set reported_at = now() where org_id = ${tx.orgId} and id = ${row.id} and reported_at is null returning id`
  if (marked.length === 0) return
  const conclusion = shownStatus(row) === 'canceled' ? 'cancelled' : (row.conclusion ?? 'neutral')
  await recordSpecsEvent(tx, { audit: env.audit }, {
    projectId: row.projectId,
    verb: 'specs.drift.check_completed',
    objectType: 'drift_check',
    objectId: row.id,
    source: 'system',
    data: { driftCheckId: row.id, repositoryId: row.repositoryId, prNumber: row.prNumber, conclusion, itemCount: row.counts?.items ?? 0 },
  })
  env.metrics?.checks.inc({ conclusion, outcome: outcomeOf(row.reason, conclusion === 'cancelled') })
  const durationMs = Math.max(0, env.now() - (await queuedAtOf(tx, row)).getTime())
  env.metrics?.seconds.observe(undefined, durationMs / 1000)
  env.logger.info('A drift check completed', { event: 'drift.check_completed', org_id: tx.orgId, drift_check_id: row.id, conclusion, duration_ms: durationMs })
  await afterCompleted(env, tx, row)
}

let commentWriter: (env: DriftEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, row: DriftCheckRow) => Promise<void> = async () => {}
export function setCommentWriter(f: typeof commentWriter): void {
  commentWriter = f
}
async function writeComment(env: DriftEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, row: DriftCheckRow): Promise<void> {
  await commentWriter(env, ctx, orgId, row)
}

/**
 * A write failed: access lost (401, 403, 404, the installation gone or refused) makes the row `stale` at once; any
 * other error is tried again (a rate limit at its reset time) until the last attempt, which makes it `stale` with
 * `github_unavailable`. The comment writer's errors end here too.
 */
export async function staleAfterFailure(env: DriftEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, id: string, op: string, err: unknown): Promise<void> {
  env.metrics?.githubRequests.inc({ op, status: statusLabel(err) })
  env.logger.warn('A drift check write to GitHub failed', { event: 'drift.github_write_failed', org_id: orgId, drift_check_id: id, op, status: statusLabel(err), attempt: ctx.attempt })
  const last = ctx.attempt >= ctx.maxAttempts
  // a rate limit is a 403 or 429 too: it waits for its reset, it never means the access is lost
  if (err instanceof GitHubRateLimitError || err instanceof HostRateLimitError) {
    if (last) return markStale(env, orgId, id, 'github_unavailable')
    throw new RetryJobAt(new Date(err.resetAt), `${err instanceof HostRateLimitError ? HOST_NAMES[err.provider] : 'GitHub'} rate limit`)
  }
  if (err instanceof GitHubNotFoundError || err instanceof GitHubAuthError || err instanceof GitHubInstallationUnavailableError || err instanceof GitHubTokenRefusedError || (err instanceof GitHubError && (err.status === 401 || err.status === 403 || err.status === 404))) {
    return markStale(env, orgId, id, 'github_access_lost')
  }
  // SYNC-6: the connected host refused the credential, or what it may do, or the pull request or repository is gone
  if (err instanceof HostAccessError || err instanceof HostScopeError || (err instanceof HostRequestError && (err.status === 401 || err.status === 403 || err.status === 404))) {
    return markStale(env, orgId, id, 'github_access_lost')
  }
  if (last) return markStale(env, orgId, id, 'github_unavailable')
  throw err
}
