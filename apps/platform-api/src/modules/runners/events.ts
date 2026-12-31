/**
 * The runner event intake (PLT-15 steps 2 and 7): `POST /internal/v1/runner/events` with at most 100 events.
 *
 * Each event is checked on its own against the envelope and the schema of its type in `RUNNER_EVENT_TYPES`
 * (`@nexgile/platform-client/internal`, `runnerEventRejection`), so one bad event never drops the others: it is
 * answered in `rejected` with `unknown_type`, `too_large` (more than 8 KiB of `data`) or `invalid_data` (anything
 * else, an extra `orgId` or `workspaceId` field included, since the envelope is strict).
 *
 * A good event is stored in `runner_events` and handed to the sinks of its type (event-sinks.ts) in one
 * `Db.withOrg` transaction of the credential's organisation; its workspace and runner instance are the credential's.
 * - Its id is its idempotency key within the workspace: a second event with the same id is accepted and ignored (no
 *   sink runs again), so a runner may resend a batch whose answer it lost.
 * - Its `userId` is kept only when that person has `workspace.connect` on the workspace (the owner, an editor or a
 *   viewer of an interactive workspace, still a member); otherwise the event is stored with `userId` null and
 *   `runner_event_user_dropped` is logged, so a runner cannot attribute usage or audit rows to someone else.
 * - The words of a chat are not kept with it (`withoutWords`): a sink puts them where they belong, with a retention of their own.
 * - A sink that throws rolls the event back: `rejected` with `invalid_data`, logged `runner_event_rejected` with
 *   `sink_failed`. A database failure outside the sinks fails the whole call (5xx), and the runner resends it.
 *
 * Counted in `runner_events_total{type}` (stored) and `runner_events_rejected_total{type,reason}`; an unknown type
 * is counted as `unknown`, so a runner cannot add label values.
 */
import type { Db } from '@nexgile/db'
import { isRunnerEventType, RunnerEvent, runnerEventRejection, type RunnerEventRejectReason, type RunnerEventsResponse, type WorkstreamNewsData } from '@nexgile/platform-client/internal'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { RunnerPrincipal } from '../../http/context.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import { placeFor } from './access.ts'
import type { RunnerEventSinks } from './event-sinks.ts'

/** Rejections logged one by one per call; the rest are counted in one line. */
export const REJECTIONS_LOGGED_PER_CALL = 20

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface RunnerEventIntakeOptions {
  db: Db
  sinks: RunnerEventSinks
  metrics: Pick<HttpMetrics, 'runnerEvents' | 'runnerEventsRejected'>
  now: () => number
}

/** A sink threw: the event's transaction is rolled back and the event rejected. */
class SinkFailed extends Error {
  override readonly name = 'SinkFailed'
  constructor(readonly cause: unknown) {
    super('a runner event sink failed')
  }
}

/** The id to answer a rejection with: the event's own when it is a short string, else empty. */
function idOf(raw: unknown): string {
  const id = raw && typeof raw === 'object' ? (raw as { id?: unknown }).id : undefined
  return typeof id === 'string' && id.length <= 100 ? id : ''
}

/** A metric and log label for the event's type: a registered type, or `unknown`. */
function typeLabel(raw: unknown): string {
  const type = raw && typeof raw === 'object' ? (raw as { type?: unknown }).type : undefined
  return typeof type === 'string' && isRunnerEventType(type) ? type : 'unknown'
}

/** The data that `runner_events` keeps: titles and ids, never what a person or an agent wrote (docs/privacy/data-inventory.md). */
function withoutWords({ type, data }: Pick<RunnerEvent, 'type' | 'data'>): unknown {
  if (type === 'message_rule.hit') {
    // CTL-13: `message_rule_hits` has the words around a find, encrypted
    const { excerpt: _excerpt, ...kept } = data as { excerpt?: string }
    return kept
  }
  if (type === 'task_event.seen') {
    // AUT-4: `cowork_task_messages` has the texts of the pull request, as long as the message keeps its content
    const { title: _title, fields: _fields, ...kept } = data as { title?: string; fields?: unknown }
    return kept
  }
  if (type === 'workstream.news') {
    // AUT-8: `cowork_chat_homes` and `cowork_chat_messages` have what a channel shows of it
    const { projectId, news } = data as WorkstreamNewsData
    const of = news.kind === 'thread' ? { threadId: news.thread.threadId, state: news.thread.state } : news.kind === 'card' ? { id: news.card.id } : news.kind === 'now' ? {} : { id: news.id }
    return { projectId, news: { kind: news.kind, ...of } }
  }
  if (type !== 'outside_thread.changed') return data
  // DOR-1: `cowork_threads` has the report and the question, until the thread ended and its text is taken away
  const { report: _report, question, ...kept } = data as { report?: string; question?: { needs: string } }
  return { ...kept, ...(question ? { question: { needs: question.needs } } : {}) }
}

export function createRunnerEventIntake(o: RunnerEventIntakeOptions) {
  return async function takeEvents(p: RunnerPrincipal, events: readonly unknown[], log: Logger): Promise<RunnerEventsResponse> {
    let accepted = 0
    let logged = 0
    let unlogged = 0
    const rejected: RunnerEventsResponse['rejected'] = []
    const reject = (raw: unknown, reason: RunnerEventRejectReason, fields: Record<string, unknown> = {}) => {
      const type = typeLabel(raw)
      rejected.push({ id: idOf(raw), reason })
      o.metrics.runnerEventsRejected.inc({ type, reason })
      if (logged < REJECTIONS_LOGGED_PER_CALL) {
        logged++
        log.warn('A runner event was rejected', { event: 'runner_event_rejected', type, reason, runner_instance_id: p.runnerInstanceId, workspace_id: p.workspaceId, ...fields })
      } else {
        unlogged++
      }
    }

    for (const raw of events) {
      const reason = runnerEventRejection(raw)
      if (reason) {
        reject(raw, reason)
        continue
      }
      const ev = RunnerEvent.parse(raw)
      const receivedAt = new Date(o.now())
      let outcome: { stored: boolean; dropped: boolean }
      try {
        outcome = await o.db.withOrg(
          p.orgId,
          async (tx) => {
            let userId = ev.userId ?? null
            let dropped = false
            if (userId !== null && !(UUID.test(userId) && (await placeFor(tx, p.homeWorkspaceId, userId)))) {
              userId = null
              dropped = true
            }
            const payload = {
              ...(ev.sessionId !== undefined ? { sessionId: ev.sessionId } : {}),
              ...(ev.threadId !== undefined ? { threadId: ev.threadId } : {}),
              ...(ev.projectSlug !== undefined ? { projectSlug: ev.projectSlug } : {}),
              ...(ev.title !== undefined ? { title: ev.title } : {}),
              data: withoutWords(ev),
            }
            const rows = await tx.named('runners.event_insert')<{ id: string }>`
              insert into runner_events (id, org_id, workspace_id, runner_instance_id, type, at, received_at, user_id, payload)
              values (${ev.id}, ${tx.orgId}, ${p.homeWorkspaceId}, ${p.runnerInstanceId}, ${ev.type}, ${new Date(ev.at)}, ${receivedAt}, ${userId}::uuid, ${payload}::jsonb)
              on conflict (workspace_id, id) do nothing
              returning id`
            if (rows.length === 0) return { stored: false, dropped: false }
            const event = { ...ev, userId }
            for (const sink of o.sinks.for(ev.type)) {
              try {
                await sink(event, { orgId: p.orgId, workspaceId: p.homeWorkspaceId, runnerInstanceId: p.runnerInstanceId, tx })
              } catch (err) {
                throw new SinkFailed(err)
              }
            }
            return { stored: true, dropped }
          },
          { name: 'runners.event' },
        )
      } catch (err) {
        if (!(err instanceof SinkFailed)) throw err
        const cause = err.cause
        reject(raw, 'invalid_data', { sink_failed: true, error_message: redactSecretsInText(cause instanceof Error ? cause.message : String(cause)).slice(0, 300) })
        continue
      }
      accepted++
      if (outcome.stored) o.metrics.runnerEvents.inc({ type: ev.type })
      if (outcome.dropped) {
        log.warn('A runner event named a person without access to the workspace; stored without them', {
          event: 'runner_event_user_dropped',
          type: ev.type,
          runner_event_id: ev.id,
          runner_instance_id: p.runnerInstanceId,
          workspace_id: p.workspaceId,
          ...(ev.userId && UUID.test(ev.userId) ? { user_id: ev.userId } : {}),
        })
      }
    }
    if (unlogged > 0) {
      log.warn('More runner events were rejected', { event: 'runner_event_rejected_more', count: unlogged, runner_instance_id: p.runnerInstanceId, workspace_id: p.workspaceId })
    }
    return { accepted, rejected }
  }
}
