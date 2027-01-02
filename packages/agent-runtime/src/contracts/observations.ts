import type { SeenBy } from './gateway.ts'
import type { Json, JsonObject, Time } from './json.ts'
import type { SeenPage } from './documents.ts'
import type { RunScope, SeenThrough, ToolRef } from './scope.ts'
import type { LastMet, MetFile } from './tools.ts'

/** What was read, for whom and when. A decision rests on observations, and before a write they are compared with what is there now. */
export interface Observation {
  observationId: string
  scope: RunScope
  tool: SeenThrough
  input: JsonObject
  forPerson: string | null
  /** Whoever wrote in the channel, of a read that tells its system who that is, when `forPerson` is nobody. Two people ask two questions with the same input. */
  worksFor?: string
  at: Time
  /** The version of the record, when the system tells one. */
  version: string | null
  /** SHA-256 of the answer. */
  digest: string
  /** Only of a read of documents. What rests on it rests on these pages: the words of a search are other ones each time. */
  documents?: SeenPage[]
}

/**
 * A step remembers at most so many observations, as many as the longest `each` of a package has items. A list of this length may have been
 * longer, so an action that rests on so many is refused: nobody knows any more what the others were (#1722).
 */
export const MOST_OBSERVATIONS = 100_000

/** What of an answer must still be so when an action is done. */
export interface Counts {
  /** The business object that these fields belong to. */
  object: string
  /** The fields that tell one such object from the others. */
  key: readonly string[]
  /** The value of its key says something about a person, so no message names it. */
  isKeyPersonal: boolean
  /** Null: all fields. */
  fields: readonly string[] | null
  /** Those of `fields` that this answer cannot have, because its shape does not name them. */
  missing: readonly string[]
  /** Fields that change all the time and decide nothing. */
  except: readonly string[]
  /** False: the read does not say which object it is about. Then only what has the key of the object in it counts. */
  isAboutIt: boolean
}

/** Something that is not as it was read. */
export interface Change {
  observationId: string
  /** The key of the record in an answer that holds several, or that an action names. Null: the answer as a whole. */
  record: string | null
  /** Null: all of it, or nobody can say what. */
  field: string | null
  /** It was deleted, or it may not be read any more. */
  isGone: boolean
  before?: Json
  now?: Json
}

export type Comparison =
  /** Nothing that the action rests on has changed. `version` is what the system calls the record now, for `ToolCall.expectVersion`, and `versionOf` the observations that have it. */
  | { kind: 'same'; version: string | null; versionOf: string[] }
  /** At least one change. The values in it are what was read, so they go to nobody who may not read them. */
  | { kind: 'changed'; changes: Change[] }

/** One that a system can be asked again. What a program of an agent gave (SBX-3) is not: it holds as long as the reads on which it rests. */
export type AskedObservation = Omit<Observation, 'tool'> & { tool: ToolRef }

/** Keeps what was seen, and says whether it is still so (KDL-4). */
export interface Observations {
  /**
   * Keeps an answer.
   *
   * - Repeat: each read is an observation of its own, also with the same answer.
   * - Restart: one that was answered is there, until the area's time to keep it is over.
   * - Cancel: stays for the record.
   */
  keep(input: { /** Without it a new number. With it, the same observation again is the one that is there. */ observationId?: string; scope: RunScope; tool: SeenThrough; input: JsonObject; forPerson: string | null; at: Time; version: string | null; output: Json; documents?: SeenPage[]; /** Nothing proves who has sent an email in it. */ mailSender?: 'not_proven' | 'failed' | 'passed_on' | 'through_colleague' | null }): Promise<Observation>

  /**
   * Notes which files over there a call has shown, fetched or put there. `observationId`: the read that showed them, and null for an action.
   *
   * - Repeat: the last one counts, and one that was only in a list does not count before one that was read or put there.
   * - Restart: what was noted is there.
   * - Cancel: stays.
   */
  noteFiles(input: { scope: RunScope; /** Of the area. */ connection: string; files: readonly MetFile[]; observationId: string | null; at: Time }): Promise<void>

  /**
   * How this run has met a file last, or one that belongs together with it. Null: it has met none that is called so.
   *
   * - Repeat: the same, until the run meets it again.
   * - Restart: call it again.
   * - Cancel: it only reads.
   */
  lastFile(scope: RunScope, connection: string, called: string): Promise<LastMet | null>

  /**
   * The answers themselves, for each number that this run or one that belongs together with it has. Null: it is not kept any more, or there is
   * no such one.
   *
   * - Repeat: the same, until the area's time to keep it is over.
   * - Restart: call it again.
   * - Cancel: it only reads.
   */
  answers(scope: RunScope, observationIds: readonly string[]): Promise<Array<{ tool: SeenThrough; /** What was asked. */ input: JsonObject; output: Json; /** When it was read. */ at: Time; /** With whose access, as in `Observation`. */ forPerson: string | null } | null>>

  /**
   * Compares what a run has read with what `readAgain` gives now. An observation of another run counts as gone.
   *
   * `about` is the action: the object that it changes, and its input. When the input names the key of some of the records that were read,
   * the action rests on those alone. What was read several times counts as it was read last, for whoever has seen both answers (`seenBy`, as in
   * `ActionRequest`) or when the runs that belong together have changed something in between. `countsOf` says what counts in an answer; an
   * answer without any is not read again, and the same question is asked once.
   *
   * `readAgain` gives a version only when it is the one of the record that the action changes. Two different ones are none.
   *
   * After the time to keep an answer is over, its digest is left: the same answer is still the same, and any other one is a change.
   *
   * - Repeat: reads again. An answer is not a permission for later: compare right before the write.
   * - Restart: call it again.
   * - Cancel: rejects when `readAgain` does. That gives null when the system or a check refuses the read.
   */
  compare(input: {
    scope: RunScope
    observationIds: string[]
    seenBy?: SeenBy
    about: { object: string; input: JsonObject }
    countsOf: (observation: AskedObservation) => readonly Counts[]
    /** Whether a read tells its system for whom the run works. Left out: none does. */
    namesPerson?: (tool: SeenThrough) => boolean
    readAgain: (observation: AskedObservation) => Promise<{ output: Json; version: string | null } | null>
  }): Promise<Comparison>
}
