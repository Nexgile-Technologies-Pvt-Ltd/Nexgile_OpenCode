import type { RunEvent } from './events.ts'
import type { Time } from './json.ts'
import type { Actor, RunScope } from './scope.ts'

/** An event as it is kept. */
export interface KeptEvent {
  areaId: string
  runId: string
  caseId: string
  releaseDigest: string
  /** Counts from 1 within the run, without a gap. The order of the events is this number and never the time. */
  number: number
  at: Time
  actor: Actor
  event: RunEvent
  /** SHA-256 of the event before it, or null for the first one. */
  previousDigest: string | null
  digest: string
  /** The personal data of the case was deleted: the personal fields of `event` are empty, and all others are as they were written. */
  personalDataDeleted?: true
}

/** What happened in the runs (RTM-8). Events are only ever added. */
export interface RunRecord {
  /**
   * Adds an event. When it cannot be written, it rejects, and the caller does not do what the event speaks of.
   *
   * - Repeat: `eventKey` names the event within the run. The same key again writes nothing and gives the event that is there, so that a step
   *   that is done again after a restart does not tell its story twice.
   * - Restart: an event that was answered is there.
   * - Cancel: a canceled run gets its last events too.
   */
  append(input: { scope: RunScope; eventKey: string; actor: Actor; event: RunEvent }): Promise<KeptEvent>

  /**
   * The events of a run in their order, `limit` at most, those after the number `after`.
   *
   * - Repeat: only reads.
   * - Restart: the same answer.
   * - Cancel: does not concern it.
   */
  read(input: { areaId: string; runId: string; after: number; limit: number }): Promise<KeptEvent[]>
}
