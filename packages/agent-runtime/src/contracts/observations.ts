import type { Json, JsonObject, Time } from './json.ts'
import type { RunScope, ToolRef } from './scope.ts'

/** What was read, for whom and when. A decision rests on observations, and before a write they are compared with what is there now. */
export interface Observation {
  observationId: string
  scope: RunScope
  tool: ToolRef
  input: JsonObject
  forPerson: string | null
  at: Time
  /** The version of the record, when the system tells one. */
  version: string | null
  /** SHA-256 of the answer. */
  digest: string
}

export type Comparison =
  /** Nothing that the action rests on has changed. `version` is what the system calls the record now, for `ToolCall.expectVersion`. */
  | { kind: 'same'; version: string | null }
  /** `fields` names what is different, as `<observationId>.<field>`. */
  | { kind: 'changed'; fields: string[] }
  /** It cannot be compared: it was deleted, the right to read it is gone, or the time to keep it is over. Treat it as changed. */
  | { kind: 'gone'; reason: string }

/** Keeps what was seen, and says whether it is still so (KDL-4). */
export interface Observations {
  /**
   * Keeps an answer.
   *
   * - Repeat: each read is an observation of its own, also with the same answer.
   * - Restart: one that was answered is there, until the area's time to keep it is over.
   * - Cancel: stays for the record.
   */
  keep(input: { scope: RunScope; tool: ToolRef; input: JsonObject; forPerson: string | null; at: Time; version: string | null; output: Json }): Promise<Observation>

  /**
   * Compares kept observations with what `readAgain` gives now. `fields` names what must not have changed; null: all fields.
   *
   * - Repeat: reads again. An answer is not a permission for later: compare right before the write.
   * - Restart: call it again.
   * - Cancel: rejects when `readAgain` does.
   */
  compare(input: { areaId: string; observationIds: string[]; fields: string[] | null; readAgain: (observation: Observation) => Promise<{ output: Json; version: string | null } | null> }): Promise<Comparison>
}
