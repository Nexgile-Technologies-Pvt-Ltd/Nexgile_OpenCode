/**
 * Audit rows for events that happen inside a workspace runner (PLT-10 step 1), such as RUN-05's `repository.trusted`.
 * They reach platform-api through PLT-15's runner events (`POST /internal/v1/runner/events`), whose sinks run inside
 * the `withOrg` transaction that stores the event; the organisation and workspace come from the runner credential,
 * never from the event.
 *
 * PLT-15's `createRunnerControl` (modules/runners/control.ts) wires it as one of its default sinks:
 *   new RunnerEventSinks().add(AUDIT_RUNNER_EVENT_TYPES, auditRunnerEventSink(deps.auditSink))
 *
 * Each row: `actor = { type: 'runner', id: <the event's userId> }` (null when the runner names no person, or PLT-15
 * dropped a userId without `workspace.connect`), `target = the workspace`, `details` = the event and runner ids plus
 * the fields of `data` the catalogue lists (anything else in `data` is not kept). An event type the catalogue does not
 * list is ignored, so a runner newer than this release cannot write unknown actions.
 */
import type { OrgTx } from '@nexgile/db'
import { AUDIT_ACTIONS, isAuditAction, type AuditAction } from './catalogue.ts'
import type { AuditSink } from './sink.ts'

/** A runner event as PLT-15 delivers it to a sink (step 2 of PLT-15; `data` already checked against its type). */
export interface RunnerEvent {
  id: string
  type: string
  at: string
  sessionId?: string
  threadId?: string
  projectSlug?: string
  userId?: string | null
  title?: string
  data: Record<string, unknown>
}

export interface RunnerEventContext {
  orgId: string
  workspaceId: string
  runnerInstanceId: string
  /** Of `work.refused`: whom the event named, if they have left and worked in this workspace before. The event's `userId` is null then. */
  left?: string | null
  tx: OrgTx
}

/** PLT-15's sink type (step 7). */
export type RunnerEventSink = (event: RunnerEvent, ctx: RunnerEventContext) => Promise<void>

/** The runner event types this sink turns into audit rows (RUN-05's and RUN-11's; RUN-18 adds its with its catalogue entries). */
export const AUDIT_RUNNER_EVENT_TYPES = [
  'repository.trusted',
  'repository.untrusted',
  'llm_connection.saved',
  'llm_connection.deleted',
  'browser_secret.set',
  'browser_secret.deleted',
  'browser_project_file.approved',
  'browser_project_file.revoked',
  'setup.taken',
  'setup.keys_saved',
  'setup.commands_allowed',
] as const satisfies readonly AuditAction[]

/** Field names a runner may use in `data`, mapped to the catalogue's `details` keys. */
const DATA_FIELDS: Readonly<Record<string, string>> = {
  repository: 'repository',
  commit: 'commit',
  commitSha: 'commit',
  headSha: 'commit',
  path: 'path',
  reason: 'reason',
  // RUN-11's llm_connection.* events
  slug: 'slug',
  providerType: 'provider_type',
  authType: 'access_method',
  host: 'host',
  // RUN-18's browser_secret.* and browser_project_file.* events
  testAccount: 'test_account',
  contentHash: 'content_hash',
  // CLI-9's setup.taken
  kinds: 'kinds',
}

/** The `details` of a runner event's audit row: ids of the event and the runner, then the listed `data` fields. */
export function runnerEventDetails(action: AuditAction, event: RunnerEvent, ctx: Pick<RunnerEventContext, 'runnerInstanceId'>): Record<string, unknown> {
  const shape = (AUDIT_ACTIONS[action].details as { shape?: Record<string, unknown> }).shape ?? {}
  const details: Record<string, unknown> = { runner_event_id: event.id, runner_instance_id: ctx.runnerInstanceId }
  if (event.sessionId && 'session_id' in shape) details.session_id = event.sessionId
  if (event.threadId && 'thread_id' in shape) details.thread_id = event.threadId
  for (const [from, to] of Object.entries(DATA_FIELDS)) {
    const value = event.data?.[from]
    if (typeof value === 'string' && to in shape && details[to] === undefined) details[to] = value
  }
  return details
}

export function auditRunnerEventSink(audit: AuditSink): RunnerEventSink {
  return async (event, ctx) => {
    if (!isAuditAction(event.type) || !(AUDIT_RUNNER_EVENT_TYPES as readonly string[]).includes(event.type)) return
    const action = event.type
    await audit.record(
      {
        action,
        orgId: ctx.orgId,
        actor: { type: 'runner', id: event.userId ?? null },
        target: { type: 'workspace', id: ctx.workspaceId },
        outcome: 'success',
        details: runnerEventDetails(action, event, ctx) as never,
      },
      ctx.tx,
    )
  }
}
