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
 *
 * An error that lasts until a person does something (`AI_CONNECTION_STOPS`: the key, the bill, the model, the data policy) is told to the
 * organisation's owners and admins (`ai.connection_failing`): agents also work when nobody looks. Once a week while it goes on, and again
 * when a connection that was repaired fails anew.
 */
import { AI_CONNECTION_ERROR_WARNING, type RunnerEventData } from '@nexgile/platform-client/internal'
import { AI_CONNECTION_STOPS, ORG_CONNECTION_SLUG_PREFIX, type AiConnectionStopReason } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { Notifier } from '../../notifications/notify.ts'
import type { RunnerEventSink } from '../runners/event-sinks.ts'
import { connectionScopeWorkspace } from './service.ts'

/** The runner event types this sink reads. */
export const AI_CONNECTION_ERROR_EVENT_TYPES = ['runner.warning'] as const

/** A connection that still fails is told again after this long. */
const TELL_AGAIN_MS = 7 * 86_400_000

interface Kept {
  id: string
  name: string
  version: string
  stop_told: string | null
  stop_told_at: Date | null
}

async function tellManagers(notifier: Notifier, tx: OrgTx, kept: Kept, stop: AiConnectionStopReason, at: Date): Promise<void> {
  // of each setting of the connection: one that was repaired and stops working again is told as well
  const what = `${kept.version}:${stop}`
  if (kept.stop_told === what && kept.stop_told_at && at.getTime() - kept.stop_told_at.getTime() < TELL_AGAIN_MS) return
  await tx.named('ai_settings.connection_stop_told')`update org_ai_connections set stop_told = ${what}, stop_told_at = ${at} where org_id = ${tx.orgId} and id = ${kept.id}`
  const managers = await tx.named('ai_settings.connection_managers')<{ user_id: string }>`
    select user_id from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin') order by user_id`
  if (managers.length === 0) return
  await notifier.notify(tx, {
    type: 'ai.connection_failing',
    orgId: tx.orgId,
    recipients: managers.map((m) => m.user_id),
    payload: { connectionId: kept.id, name: kept.name, stop },
    // two reasons that take turns are told once a day each
    dedupeKey: `ai-connection-failing:${kept.id}:${what}:${at.toISOString().slice(0, 10)}`,
  })
}

export function aiConnectionErrorSink(now: () => number, notifier?: Notifier): RunnerEventSink {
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
    const [kept] = await tx.named('ai_settings.connection_error')<Kept>`
      update org_ai_connections c
      set last_error_code = ${data.errorCode}, last_error_at = ${at}, last_error_workspace_id = ${ctx.workspaceId}
      where c.org_id = ${tx.orgId} and c.slug = ${slug}
        and c.errors_from_version <= ${data.settingsVersion}
        and (c.last_error_at is null or c.last_error_at <= ${at})
        and (c.workspace_scope = 'all' or exists (
          select 1 from org_ai_connection_workspaces w where w.org_id = c.org_id and w.connection_id = c.id and w.workspace_id = ${scoped}))
      returning c.id, c.name, c.errors_from_version::text as version, c.stop_told, c.stop_told_at`
    const stop = AI_CONNECTION_STOPS[data.errorCode]
    if (kept && stop && notifier) await tellManagers(notifier, tx, kept, stop, at)
  }
}
