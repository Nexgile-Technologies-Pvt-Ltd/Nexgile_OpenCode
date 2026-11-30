/**
 * Runner event sinks (PLT-15 step 7): where the events a runner posts to `POST /internal/v1/runner/events` go after
 * they are checked and stored.
 *
 * A sink runs inside the `Db.withOrg` transaction that stores its event, so it writes its rows (audit, activity,
 * notifications, usage) atomically with it. A sink that throws rolls that event back: the event is answered
 * `rejected` with reason `invalid_data` and logged `runner_event_rejected`, and the other events of the batch are
 * stored. The organisation and workspace of `ctx` come from the runner credential, never from the event; the event's
 * `userId` is already null unless that person has `workspace.connect` on the workspace.
 *
 * Who registers, at startup:
 * - this issue, in the runner control service (control.ts), for every app it builds: PLT-10's `auditRunnerEventSink`
 *   (`AUDIT_RUNNER_EVENT_TYPES`) and `activityRunnerEventSink` (`ACTIVITY_RUNNER_EVENT_TYPES`);
 * - PLT-11 (usage from `usage.ai_tokens` and `session.turn_finished`), PLT-12 (notifications for the `thread.*`
 *   notice types) and HND-02 (`work_item_thread.changed`) call `registerRunnerEventSink` with their own.
 *
 * Until a sink exists for a type, its events are only stored (`runner_events`, 30 days), so later issues can
 * backfill from there.
 */
import type { RunnerEventType } from '@nexgile/platform-client/internal'
import type { RunnerEvent, RunnerEventContext, RunnerEventSink } from '../../audit/runner-event-sink.ts'

export type { RunnerEvent, RunnerEventContext, RunnerEventSink }

interface Entry {
  types: ReadonlySet<string>
  sink: RunnerEventSink
}

const registered: Entry[] = []

/**
 * Adds a sink for some event types (called once at startup). Sinks run in the order they were registered. Returns a
 * function that removes it (tests).
 */
export function registerRunnerEventSink(types: readonly RunnerEventType[], sink: RunnerEventSink): () => void {
  const entry: Entry = { types: new Set<string>(types), sink }
  registered.push(entry)
  return () => {
    const i = registered.indexOf(entry)
    if (i >= 0) registered.splice(i, 1)
  }
}

/** A set of sinks: the ones a runner control service was built with, then every registered one. */
export class RunnerEventSinks {
  private readonly own: Entry[] = []

  /** A sink of this service only (another app in the same process does not get it). */
  add(types: readonly string[], sink: RunnerEventSink): this {
    this.own.push({ types: new Set(types), sink })
    return this
  }

  /** The sinks of one event type, in order. */
  for(type: string): RunnerEventSink[] {
    return [...this.own, ...registered].filter((e) => e.types.has(type)).map((e) => e.sink)
  }
}
