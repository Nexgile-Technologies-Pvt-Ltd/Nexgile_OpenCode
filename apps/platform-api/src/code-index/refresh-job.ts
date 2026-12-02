/**
 * The `code_index.refresh` job (SAG-07 step 4, worker role): moves a workspace's index of one repository to a pushed
 * commit, or rebuilds it (`full`, the **Rebuild index** button). Payload `{ workspaceId, repositoryId, commit, full? }`
 * (ids and a commit id only).
 *
 * - With `specs.code_index` off for the organisation: nothing (`disabled`).
 * - The workspace or the repository is gone from it: nothing (`gone`).
 * - The workspace is not running (PLT-07's state): a push is kept as the pending commit and counted
 *   (`index_pending_commit`, `index_pending_pushes`), and the runner is not woken: it catches up to its default
 *   branch by itself at its next start. Logged `code_index.refresh_deferred`. A rebuild of a stopped workspace is
 *   dropped (the route refuses it before; the workspace stopped meanwhile).
 * - Running: `codebaseIndex:refresh({ repository, commit, full? })` through PLT-15's `callRunner` (`code-index`
 *   service, acting for the automation `code-index`, or for the person who asked a rebuild; `wake: false`, 2 minutes).
 *   The answer is kept (`keepStatus`); a refresh answer of the pushed commit clears the pending one. A rebuild first
 *   reads the repository's commit from the runner's status (the index is rebuilt where it is).
 * - The runner refuses (`unknown_repository`: its checkouts do not have the repository yet; `invalid_commit`): kept
 *   as is, no retry (`refused`). It does not answer in 2 minutes: the refresh goes on there (`timeout`). It cannot be
 *   reached: the job is tried again with PLT-02's backoff, and after its last attempt the push is kept as pending
 *   (`unreachable`), so the next start applies it.
 *
 * Counted in `code_index_refresh_jobs_total{result}`. Logs carry ids, a 12-character commit, the result and the
 * runner's error code: never a path, a branch name or the runner's words.
 */
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { RunnerCallError, type RunnerCallTarget } from '../modules/runners/call-runner.ts'
import type { CodeIndexRepoStatus } from '@nexgile/shared/protocol'
import { callCodeIndex, REFRESH_TIMEOUT_MS, runnerRefusalOf, STATUS_TIMEOUT_MS, type CodeIndexEnv } from './env.ts'
import { REFRESH_JOB, REFRESH_MAX_ATTEMPTS } from './push-events.ts'
import { indexRows, keepStatus, keptStatus, notePendingPush, workspaceState } from './store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export type RefreshResult = 'refreshed' | 'failed' | 'deferred' | 'disabled' | 'gone' | 'refused' | 'timeout' | 'unreachable' | 'retry' | 'invalid'

export interface RefreshPayload {
  workspaceId: string
  repositoryId: string
  /** The pushed commit; for a rebuild, the commit of the index when the button was pressed (or empty). */
  commit: string
  full?: boolean
  /** The person who asked a rebuild (the call acts for them). */
  requestedBy?: string
}

function payloadOf(p: Record<string, unknown>): RefreshPayload | null {
  const { workspaceId, repositoryId, commit, full, requestedBy } = p
  if (typeof workspaceId !== 'string' || !UUID.test(workspaceId) || typeof repositoryId !== 'string' || !UUID.test(repositoryId)) return null
  if (typeof commit !== 'string' || !(COMMIT.test(commit) || (full === true && commit === ''))) return null
  if (requestedBy !== undefined && (typeof requestedBy !== 'string' || !UUID.test(requestedBy))) return null
  return { workspaceId, repositoryId, commit, ...(full === true ? { full: true } : {}), ...(requestedBy ? { requestedBy } : {}) }
}

/** Runs one refresh job; returns what happened (also counted and logged). */
export async function runRefreshJob(env: CodeIndexEnv, raw: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'attempt' | 'maxAttempts'>): Promise<RefreshResult> {
  const p = payloadOf(raw)
  const orgId = ctx.orgId
  const fields = { org_id: orgId, workspace_id: p?.workspaceId, repository_id: p?.repositoryId, commit: p?.commit.slice(0, 12) || null, full: p?.full === true }
  const done = (result: RefreshResult, extra: Record<string, unknown> = {}, level: 'info' | 'warn' = 'info'): RefreshResult => {
    env.metrics.refreshJobs.inc({ result })
    if (result === 'deferred') env.logger.info('The workspace is not running: the push waits for its next start', { event: 'code_index.refresh_deferred', ...fields, ...extra })
    else env.logger[level]('Code index refresh job ended', { event: 'code_index.refresh_job', result, ...fields, ...extra })
    return result
  }
  if (!p || !orgId) return done('invalid', {}, 'warn')
  if (!env.enabled(orgId)) return done('disabled')

  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const ws = await workspaceState(tx, p.workspaceId)
      const row = ws ? (await indexRows(tx, p.workspaceId)).find((r) => r.repositoryId === p.repositoryId && !r.removed) : undefined
      if (!ws || !row || ws.desiredState === 'deleted' || ws.state === 'deleting') return null
      if (ws.state === 'running') return { running: true as const, fullName: row.fullName }
      // Not running: a push waits for the next start (counted once per commit); a rebuild is dropped.
      const noted = p.full ? false : await notePendingPush(tx, p.workspaceId, p.repositoryId, p.commit)
      return { running: false as const, noted, state: ws.state }
    },
    { name: 'code_index.refresh_job' },
  )
  if (!found) return done('gone')
  if (!found.running) return done('deferred', { workspace_state: found.state, noted: found.noted, ...(p.full ? { reason: 'rebuild_not_running' } : {}) })

  const target: RunnerCallTarget = { orgId, workspaceId: p.workspaceId }
  const actingFor = p.requestedBy ? { userId: p.requestedBy } : undefined
  try {
    let commit = p.commit
    if (p.full) {
      // A rebuild reads the files again where the index is (the runner's commit now, else the one the button saw)
      const statuses = await callCodeIndex<CodeIndexRepoStatus[]>(env, target, 'codebaseIndex:status', [], { timeoutMs: STATUS_TIMEOUT_MS, ...(actingFor ? { actingFor } : {}) })
      const now = Array.isArray(statuses) ? statuses.find((s) => s?.repository?.toLowerCase() === found.fullName.toLowerCase()) : undefined
      if (typeof now?.commit === 'string' && COMMIT.test(now.commit)) commit = now.commit
      if (!commit) return done('refused', { code: 'no_commit' })
    }
    const answer = await callCodeIndex<CodeIndexRepoStatus>(
      env,
      target,
      'codebaseIndex:refresh',
      [{ repository: found.fullName, commit, ...(p.full ? { full: true } : {}) }],
      { timeoutMs: REFRESH_TIMEOUT_MS, ...(actingFor ? { actingFor } : {}) },
    )
    const status = keptStatus(answer ?? {})
    await env.db.withOrg(
      orgId,
      (tx) => keepStatus(tx, p.workspaceId, p.repositoryId, status, new Date(env.now()), { clearPending: !p.full && status.commit === commit }),
      { name: 'code_index.refresh_keep' },
    )
    if (status.lastError && status.commit !== commit) return done('failed', { code: status.lastError.code }, 'warn')
    return done('refreshed', { files: status.fileCount, indexed_commit: status.commit?.slice(0, 12) ?? null })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (err.reason === 'workspace_unavailable') {
      // Stopped between the read and the call
      const noted = p.full
        ? false
        : await env.db.withOrg(orgId, (tx) => notePendingPush(tx, p.workspaceId, p.repositoryId, p.commit), { name: 'code_index.refresh_pending' })
      return done('deferred', { noted, ...(p.full ? { reason: 'rebuild_not_running' } : {}) })
    }
    if (err.reason === 'timeout') return done('timeout')
    const refusal = runnerRefusalOf(err)
    if (refusal) return done('refused', { code: refusal })
    if (ctx.attempt < ctx.maxAttempts && err.reason === 'disconnected') {
      env.metrics.refreshJobs.inc({ result: 'retry' })
      throw err
    }
    const noted = p.full
      ? false
      : await env.db.withOrg(orgId, (tx) => notePendingPush(tx, p.workspaceId, p.repositoryId, p.commit), { name: 'code_index.refresh_pending' })
    return done('unreachable', { reason: err.reason, detail: err.detail?.slice(0, 64) ?? null, noted }, 'warn')
  }
}

/** Registers `code_index.refresh` (worker role). */
export function registerCodeIndexJobs(registry: JobRegistry, env: () => CodeIndexEnv): void {
  registry.register(REFRESH_JOB, {
    maxAttempts: REFRESH_MAX_ATTEMPTS,
    samplePayload: { workspaceId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e6f', repositoryId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70', commit: 'a'.repeat(40) },
    handler: async (payload, ctx) => {
      await runRefreshJob(env(), payload, ctx)
    },
  })
}
