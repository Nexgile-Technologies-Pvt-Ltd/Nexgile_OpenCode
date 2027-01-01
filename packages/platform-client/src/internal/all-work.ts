/**
 * How a workspace's runner tells platform-api what its chats and threads are now (CLI-8, docs/cloud/all-work.md), for the list of all work:
 *
 * POST /internal/v1/runner/work   runner.allWork   what changed since the last call
 *
 * A runner that starts begins a list (`isFirst`) and tells all of it, in as many calls as it takes; the last one (`isLast`) says that
 * what the list does not hold is over. From then on it tells each change. `n` counts its calls, `after` is the last one that was answered:
 * a call that comes late changes nothing, and platform-api, when it does not have `after` (its database is an older one), answers
 * `again` and gets the whole list anew. An entry is always told whole, so no change can be half there.
 *
 * And the channel by which a person's answer goes the other way:
 *
 * `allWork:answer` (AllWorkRunnerAnswer) → AllWorkAnswerResult
 * `allWork:tell` (AllWorkRunnerTell) → AllWorkTellResult: a message to a chat or a thread, from somebody who talks with the agent (EVR-4)
 *
 * Browser-safe: zod only.
 */
import { z } from 'zod'
import { AllWorkAnswerRequest, AllWorkEntry, AllWorkKind, ALL_WORK_LIMITS } from '../schemas/all-work.ts'

/** The parts of the route after `/internal/v1/runner/`. */
export const ALL_WORK_ROUTE = 'work'
/** Entries, and those that are gone, in one call: so many of the largest ones fit into a body. */
export const ALL_WORK_PER_CALL = 50

export const RunnerAllWork = z.strictObject({
  list: z.uuid(),
  n: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  isFirst: z.boolean(),
  isLast: z.boolean(),
  entries: z.array(AllWorkEntry).max(ALL_WORK_PER_CALL),
  gone: z.array(z.strictObject({ kind: AllWorkKind, id: z.string().min(1).max(ALL_WORK_LIMITS.id) })).max(ALL_WORK_PER_CALL),
})
export type RunnerAllWork = z.infer<typeof RunnerAllWork>

export const RunnerAllWorkAnswer = z.object({ again: z.boolean() })
export type RunnerAllWorkAnswer = z.infer<typeof RunnerAllWorkAnswer>

/** `name`: the person's, as their colleagues read it beside their words. */
export const AllWorkRunnerAnswer = AllWorkAnswerRequest.extend({ name: z.string().max(200).nullable() })
export type AllWorkRunnerAnswer = z.infer<typeof AllWorkRunnerAnswer>

/** `key`: the same one again is the same message. */
export const AllWorkRunnerTell = z.object({
  kind: AllWorkKind,
  id: z.string().min(1).max(ALL_WORK_LIMITS.id),
  key: z.uuid(),
  text: z.string().trim().min(1).max(ALL_WORK_LIMITS.answer),
  name: z.string().max(200).nullable(),
})
export type AllWorkRunnerTell = z.infer<typeof AllWorkRunnerTell>
/** `gone`: there is no such chat any more. `not_begun`: the thread waits for its turn and has no chat yet. */
export const AllWorkTellResult = z.object({ result: z.enum(['taken', 'gone', 'not_begun']) })
export type AllWorkTellResult = z.infer<typeof AllWorkTellResult>
