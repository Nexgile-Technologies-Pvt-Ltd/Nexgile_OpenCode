/**
 * CWK-4: how the change of a cloud run was tried out in the running application. After the tests, another agent that knows the
 * "Done when" lines and nothing of the change uses the application as a person would, and says for each line whether it holds, in a
 * sentence and with the second of the recording. The workspace's runner reports each time (`work_item_thread.tried`,
 * `internal/runner-events.ts`); the platform keeps the last one of each round.
 */
import { z } from 'zod'
import { CLOUD_RUN_STEP_LIMITS } from './cloud-run-steps.ts'
import { CloudRunFilmNote } from './cloud-run-film.ts'
import { Timestamp } from './common.ts'

/** `not_started`: the application did not start. `not_tried`: nobody could try it: no browser, no AI model, the agent gave up. */
export const CLOUD_RUN_TRY_STATES = ['tried', 'not_started', 'not_tried'] as const
export type CloudRunTryState = (typeof CLOUD_RUN_TRY_STATES)[number]

/** `web`: its pages, in a browser. `api`: with requests. `command`: with commands. */
export const CLOUD_RUN_TRY_KINDS = ['web', 'api', 'command'] as const
export type CloudRunTryKind = (typeof CLOUD_RUN_TRY_KINDS)[number]

export const CLOUD_RUN_TRY_RESULTS = ['holds', 'does_not_hold', 'could_not_try'] as const
export type CloudRunTryResult = (typeof CLOUD_RUN_TRY_RESULTS)[number]

export const CLOUD_RUN_TRY_LIMITS = {
  /** Lines that are tried in a round. */
  lines: 20,
  lineChars: 500,
  sentenceChars: 300,
  /** Things a user would do wrong. */
  extras: 3,
  whyChars: 260,
  /** Hosts outside the workspace that were asked for and refused. */
  refused: 20,
  /** How often a round tries at most. */
  tries: 8,
} as const

const second = z.int().min(0).max(100_000)

export const CloudRunTryLine = z.strictObject({
  /** Its number among the item's "Done when" lines, from 1. */
  line: z.int().min(1).max(500),
  text: z.string().min(1).max(CLOUD_RUN_TRY_LIMITS.lineChars),
  result: z.enum(CLOUD_RUN_TRY_RESULTS),
  sentence: z.string().min(1).max(CLOUD_RUN_TRY_LIMITS.sentenceChars),
  /** The second of the recording at which it was tried; absent without one. */
  second: second.optional(),
})
export type CloudRunTryLine = z.infer<typeof CloudRunTryLine>

export const CloudRunTryExtra = z.strictObject({
  /** What a user would do wrong. */
  what: z.string().min(1).max(CLOUD_RUN_TRY_LIMITS.lineChars),
  result: z.enum(CLOUD_RUN_TRY_RESULTS),
  sentence: z.string().min(1).max(CLOUD_RUN_TRY_LIMITS.sentenceChars),
  second: second.optional(),
})
export type CloudRunTryExtra = z.infer<typeof CloudRunTryExtra>

/** The last try of a round. */
export const CloudRunTry = z.strictObject({
  round: z.int().min(1).max(CLOUD_RUN_STEP_LIMITS.rounds),
  /** Which time in the round, from 1. */
  time: z.int().min(1).max(CLOUD_RUN_TRY_LIMITS.tries),
  state: z.enum(CLOUD_RUN_TRY_STATES),
  kind: z.enum(CLOUD_RUN_TRY_KINDS),
  /** Why it was not tried, in words for people. */
  why: z.string().max(CLOUD_RUN_TRY_LIMITS.whyChars).nullable(),
  lines: z.array(CloudRunTryLine).max(CLOUD_RUN_TRY_LIMITS.lines),
  extras: z.array(CloudRunTryExtra).max(CLOUD_RUN_TRY_LIMITS.extras),
  /** It was looked at in the window of a phone too. */
  phone: z.boolean(),
  refused: z.array(z.string().max(253)).max(CLOUD_RUN_TRY_LIMITS.refused),
  /** The length of the recording, when there is one. */
  recordingSeconds: second.nullable(),
  /** CWK-5: its film; null when none was made. Absent from an older server. */
  film: CloudRunFilmNote.nullable().optional(),
  at: Timestamp,
})
export type CloudRunTry = z.infer<typeof CloudRunTry>
