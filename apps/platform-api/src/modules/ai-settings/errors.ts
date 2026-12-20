/**
 * WEB-17: the last error a workspace reported for an organisation's shared AI connection (docs/cloud/organisation-ai.md,
 * "When a shared connection fails").
 *
 * A runner sends `runner.warning` with `code: 'org_ai_connection_error'`, the connection as it calls it (`org-<slug>`),
 * the error's code (`AI_CONNECTION_ERROR_CODES`) and the AI settings version it had applied. This sink, in the event's
 * transaction, keeps it on the connection when all of these hold, and otherwise does nothing:
 * - the connection exists and its scope includes the reporting workspace (the workspace comes from the runner's
 *   credential, never from the event), so a runner cannot mark a connection it was never given;
 * - the version is at least the connection's `errors_from_version`: a runner still on the settings before a new key or
 *   new provider settings reports about those, not about the current ones;
 * - it is not older than the error already kept (events can arrive late and out of order).
 *
 * The time kept is the event's, but never later than now (a runner's clock can be ahead).
 */
import { AI_CONNECTION_ERROR_WARNING, type RunnerEventData } from '@nexgile/platform-client/internal'
import { ORG_CONNECTION_SLUG_PREFIX } from '@nexgile/platform-client'
import type { RunnerEventSink } from '../runners/event-sinks.ts'
import { connectionScopeWorkspace } from './service.ts'

/** The runner event types this sink reads. */
export const AI_CONNECTION_ERROR_EVENT_TYPES = ['runner.warning'] as const

export function aiConnectionErrorSink(now: () => number): RunnerEventSink {
  return async (event, ctx) => {
    if (event.type !== 'runner.warning') return
    const data = event.data as RunnerEventData<'runner.warning'>
    if (data.code !== AI_CONNECTION_ERROR_WARNING || !data.connectionSlug || !data.errorCode || data.settingsVersion === undefined) return
    if (!data.connectionSlug.startsWith(ORG_CONNECTION_SLUG_PREFIX)) return
    const slug = data.connectionSlug.slice(ORG_CONNECTION_SLUG_PREFIX.length)
    const reported = Date.parse(event.at)
    const at = new Date(Number.isFinite(reported) ? Math.min(reported, now()) : now())
    const { tx } = ctx
    // BRN-4: a limited agent workspace reports for its project's own agent workspace's place in a `selected` list
    const scoped = await connectionScopeWorkspace(tx, ctx.workspaceId)
    await tx.named('ai_settings.connection_error')`
      update org_ai_connections c
      set last_error_code = ${data.errorCode}, last_error_at = ${at}, last_error_workspace_id = ${ctx.workspaceId}
      where c.org_id = ${tx.orgId} and c.slug = ${slug}
        and c.errors_from_version <= ${data.settingsVersion}
        and (c.last_error_at is null or c.last_error_at <= ${at})
        and (c.workspace_scope = 'all' or exists (
          select 1 from org_ai_connection_workspaces w where w.org_id = c.org_id and w.connection_id = c.id and w.workspace_id = ${scoped}))`
  }
}
