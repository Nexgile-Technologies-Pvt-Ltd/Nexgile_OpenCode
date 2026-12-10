/**
 * The code index routes (SAG-07 steps 5 and 7a).
 *
 * GET  /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index          workspaces.codeIndex.get      workspace.connect or workspace.manage
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/code-index/rebuild  workspaces.codeIndex.rebuild  the owner or workspace.manage
 *
 * Access is PLT-07's: the caller must see the workspace as `workspaces.get` lets them (`allowed(view, 'any')`); a
 * rebuild needs what changing the workspace needs (`allowed(view, 'own')`: its owner, or an organisation owner or
 * admin). A workspace the organisation does not have answers 404.
 *
 * The status: while the workspace runs, platform-api asks the runner (`codebaseIndex:status`, acting for the caller,
 * `wake: false`, 5 s), keeps each repository's answer on its row, and answers it; otherwise, or when the runner does
 * not answer in time, it answers what it kept with `cached: true`. Rows are read in a short transaction of their own,
 * never held open while the runner is asked. Limit 60 a minute per person; not audited (a read).
 *
 * A rebuild: 409 `workspace_not_running` unless the workspace runs, 404 for a repository the workspace does not
 * check out, else the audit row `code_index.rebuild_requested` and a `code_index.refresh` job with `full: true` in
 * the same transaction, answered 202. Limit 6 an hour per person; OPS-16's `specs.code_index` gates it (403
 * `feature_disabled` while off).
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { CodeIndexRepository } from '@nexgile/platform-client'
import { createJobQueue } from '@nexgile/db'
import type { CodeIndexRepoStatus } from '@nexgile/shared/protocol'
import { RunnerCallError } from '../modules/runners/call-runner.ts'
import { allowed } from '../modules/runners/handlers.ts'
import { workspaceView } from '../modules/runners/store.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { WithStatus } from '../http/bind-routes.ts'
import { callCodeIndex, codeIndexEnvOf, STATUS_TIMEOUT_MS } from './env.ts'
import { REFRESH_JOB, REFRESH_MAX_ATTEMPTS } from './push-events.ts'
import { indexRows, keepStatus, keptStatus, type IndexRow } from './store.ts'

type Routes = typeof ROUTES

export const STATUS_READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
export const REBUILDS: RateLimitRule = { key: 'user', limit: 6, windowSeconds: 3600 }

const OWN_AUDIT = 'the handler writes code_index.rebuild_requested in the transaction that enqueues the rebuild'

const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null)

/** A repository row as the status route answers it. */
export function repositoryJson(row: IndexRow): CodeIndexRepository {
  const s = row.status
  return {
    repositoryId: row.repositoryId,
    fullName: row.fullName,
    state: s?.state ?? 'unknown',
    fileCount: s?.fileCount ?? 0,
    chunkCount: s?.chunkCount ?? 0,
    symbolCount: s?.symbolCount ?? 0,
    truncated: s?.truncated ?? false,
    commit: row.commit,
    pendingCommit: row.pendingCommit,
    pendingPushes: row.pendingCommit ? Math.max(1, row.pendingPushes) : 0,
    lastError: s?.lastError ? { code: s.lastError.code, message: s.lastError.message, at: iso(s.lastError.at) ?? new Date(0).toISOString() } : null,
    indexedAt: iso(s?.updatedAt ?? null),
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  }
}

function userOf(ctx: RequestContext): string {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

function roleOf(ctx: RequestContext) {
  if (!ctx.org) throw new Error(`route ${ctx.route.id} has no organisation scope`)
  return ctx.org.role
}

export function codeIndexHandlers(deps: AppDeps): {
  'workspaces.codeIndex.get': HandlerDef<Routes['workspaces.codeIndex.get']>
  'workspaces.codeIndex.rebuild': HandlerDef<Routes['workspaces.codeIndex.rebuild']>
} {
  return {
    'workspaces.codeIndex.get': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: STATUS_READS,
      audit: null,
      async handle(ctx, { params }) {
        const userId = userOf(ctx)
        const seen = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const view = await workspaceView(tx, params.workspaceId, userId, roleOf(ctx))
            if (!view) throw new ApiError('not_found')
            allowed(view, 'any')
            return { running: view.state === 'running', rows: (await indexRows(tx, params.workspaceId)).filter((r) => !r.removed) }
          },
          { userId, name: 'code_index.status_read' },
        )
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!seen.running || seen.rows.length === 0) return { repositories: seen.rows.map(repositoryJson), cached: seen.running ? false : true }
        let statuses: CodeIndexRepoStatus[]
        try {
          const answer = await callCodeIndex<CodeIndexRepoStatus[]>(codeIndexEnvOf(deps), { orgId: params.orgId, workspaceId: params.workspaceId }, 'codebaseIndex:status', [], {
            timeoutMs: STATUS_TIMEOUT_MS,
            actingFor: { userId },
          })
          statuses = Array.isArray(answer) ? answer : []
        } catch (err) {
          if (!(err instanceof RunnerCallError)) throw err
          ctx.log.info('The runner did not answer the code index status: the kept one is answered', { event: 'code_index.status_cached', reason: err.reason })
          return { repositories: seen.rows.map(repositoryJson), cached: true }
        }
        const at = new Date(deps.now())
        const rows = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            for (const row of seen.rows) {
              const s = statuses.find((x) => typeof x?.repository === 'string' && x.repository.toLowerCase() === row.fullName.toLowerCase())
              if (s) await keepStatus(tx, params.workspaceId, row.repositoryId, keptStatus(s), at, { clearPending: false })
            }
            return (await indexRows(tx, params.workspaceId)).filter((r) => !r.removed)
          },
          { userId, name: 'code_index.status_keep' },
        )
        return { repositories: rows.map(repositoryJson), cached: false }
      },
    },

    'workspaces.codeIndex.rebuild': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: REBUILDS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = userOf(ctx)
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const view = await workspaceView(tx, params.workspaceId, userId, roleOf(ctx))
            if (!view) throw new ApiError('not_found')
            allowed(view, 'own')
            const row = (await indexRows(tx, params.workspaceId)).find((r) => r.repositoryId === body.repositoryId && !r.removed)
            if (!row) throw new ApiError('not_found', 'This workspace does not check this repository out.')
            if (view.state !== 'running') {
              throw new ApiError('conflict', 'Start the workspace first: its runner rebuilds the index.', { details: { reason: 'workspace_not_running' } })
            }
            await deps.auditSink.record(
              {
                orgId: params.orgId,
                action: 'code_index.rebuild_requested',
                actor: { type: 'user', id: userId },
                target: { type: 'workspace', id: params.workspaceId },
                outcome: 'success',
                requestId: ctx.requestId,
                ip: ctx.clientIp,
                userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
                details: { workspace_id: params.workspaceId, repository_id: row.repositoryId },
              },
              tx,
            )
            await createJobQueue(deps.db).enqueue(
              {
                kind: REFRESH_JOB,
                orgId: params.orgId,
                payload: { workspaceId: params.workspaceId, repositoryId: row.repositoryId, commit: row.commit ?? '', full: true, requestedBy: userId },
                dedupeKey: `code-index-rebuild:${params.workspaceId}:${row.repositoryId}:${ctx.requestId}`,
                maxAttempts: REFRESH_MAX_ATTEMPTS,
              },
              tx,
            )
          },
          { userId, name: 'code_index.rebuild' },
        )
        ctx.log.info('A code index rebuild was asked for', { event: 'code_index.rebuild_requested', workspace_id: params.workspaceId, repository_id: body.repositoryId })
        return new WithStatus(202, { queued: true as const })
      },
    },
  }
}
