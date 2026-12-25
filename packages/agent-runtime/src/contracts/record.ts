import type { RunEvent } from './events.ts'
import type { JsonObject, Time } from './json.ts'
import type { Actor, RunScope } from './scope.ts'

/**
 * An event whose form only a newer version of the Runtime knows. Somebody updated the program and went back, or both versions run side by side.
 * It has a type of its own, so that nobody takes it for one that they know. The record never holds this type.
 */
export interface NewerEvent {
  type: 'newer'
  v: 0
  /** What it is called in the record. */
  wrote: { type: string; v: number }
  /** What it says without personal data, as it was written. */
  fields: JsonObject
  /**
   * Its personal fields, by names such as `output` and `problem.message`. Nobody can say here whose they are: they go only to somebody who may
   * read everything of the case. Null: there are none, or they were not opened.
   */
  personal: JsonObject | null
}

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
  event: RunEvent | NewerEvent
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
