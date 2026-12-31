/** Entries of the memory from before the area had kinds get one, once, when a person says so (REM-3, #2167; docs/agents/memory.md, "Kinds for entries from before"). */
import { type KindsRefused, MOST_KINDS_USD, type OldKinds } from '@nexgile/agent-runtime/agent-memory'
import { KIND_JOB_STATES, KIND_PAUSES } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { CHANGERS, FEATURE, READERS, zoneOf } from './memory-shared.ts'
import { namesIn, personOf } from './people.ts'

const Answer = z.object({
  /** So many entries have no kind, and nobody has looked at them. */
  entries: z.number(),
  /** What a model costs at the most for all of them, in US dollars. Null: there is nothing to ask, the Runtime is at it, or `why` says what is missing. */
  mostUsd: z.string().nullable(),
  /** Why no model can be asked. `no_model`: the settings name none. `no_price`: nobody knows what it costs. */
  why: z.enum(['no_model', 'no_price']).nullable(),
  /** The work that is under way, or the last one. Null: there was none. */
  job: z.object({
    number: z.number(),
    /** `paused`: it waits for a person, and `why` says why. `stopped`: a person has ended it. */
    state: z.enum(KIND_JOB_STATES),
    /** `no_money`: what it may cost is used up. `no_price`: nobody knows what the model costs. `no_model`: the settings name none. `away`: it did not answer several times. */
    why: z.enum(KIND_PAUSES).nullable(),
    /** The model has not answered, and it is asked again then. Null: it does not rest. */
    restsUntil: Time.nullable(),
    /** So many had no kind when it began. */
    entries: z.number(),
    /** So many have a kind because of a word that the area has a rule for, and so many because a model has said it. */
    byWords: z.number(), byModel: z.number(),
    /** The model has looked at them, and no kind fits. */
    without: z.number(),
    /** What it may cost, and what it has cost, in US dollars. */
    mostUsd: z.string(), usd: z.string(),
    by: z.object({ id: z.string(), name: z.string() }),
    begunAt: Time, endedAt: Time.nullable(),
  }).nullable(),
  /** Somebody has stopped the area: the work waits while that holds. */
  isStopped: z.boolean(),
  /** Of the area. All times of the page stand in it. */
  timeZone: z.string(),
})

async function shown(runtime: Runtime, area: string, { entries, mostUsd, why, job, isStopped }: OldKinds): Promise<z.input<typeof Answer>> {
  const names = job && (await namesIn(runtime, area, [job.begunBy]))
  return {
    entries, mostUsd: mostUsd === null ? null : mostUsd.toFixed(2), why, isStopped, timeZone: zoneOf(runtime, area),
    job: job && {
      number: job.number, state: job.state, why: job.why, restsUntil: job.restsUntil, entries: job.entries, byWords: job.byWords, byModel: job.byModel, without: job.without, mostUsd: job.mostUsd, usd: job.usd,
      by: { id: job.begunBy, name: names!.get(job.begunBy) ?? job.begunBy }, begunAt: job.begunAt, endedAt: job.endedAt,
    },
  }
}

const REFUSED: Record<KindsRefused, string> = {
  under_way: 'This is under way already.',
  none: 'Every entry has a kind, or somebody has looked at it.',
  not_waiting: 'This does not wait for anybody any more.',
  too_little: 'This is no more than it was allowed to cost, or less than it has cost.',
}

export const memoryOldKindsRoutes = [
  route({
    id: 'memory.old_kinds',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-old-kinds',
    who: READERS,
    feature: FEATURE,
    summary: 'How many entries of the memory have no kind and were looked at by nobody, what a model costs at the most to say it, and how far the work is.',
    answer: Answer,
    async handle({ runtime, area }) {
      // which model it is and what it costs says a setting, and it can have been changed at another copy
      await runtime.areaSettings.look()
      return shown(runtime, area, await runtime.memoryKinds.now(area))
    },
  }),
  route({
    id: 'memory.give_old_kinds',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-old-kinds',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Gives the entries without a kind one, in the background: first by the words that the area has for its kinds, which cost nothing, then by a model, for `mostUsd` US dollars at the most; with 0 no model is asked. `begin`: begins it. `go_on`: it waits for a person, and goes on for up to `mostUsd` in all. `stop`: ends it; what was said so far stays. Refused (`conflict`): `under_way`, `none`, `not_waiting`, and `too_little`, when `mostUsd` is not more than what was used up.',
    body: z.discriminatedUnion('does', [
      z.strictObject({ does: z.enum(['begin', 'go_on']), mostUsd: z.number().min(0).max(MOST_KINDS_USD) }),
      z.strictObject({ does: z.literal('stop') }),
    ]),
    errors: ['conflict'],
    answer: Answer,
    async handle({ runtime, area, caller, body }) {
      const actor = personOf(caller)
      const { memoryKinds: kinds } = runtime
      const done = body.does === 'stop' ? await kinds.stop(area, actor) : body.does === 'begin' ? await kinds.begin(area, body.mostUsd, actor) : await kinds.goOn(area, body.mostUsd, actor)
      if (typeof done === 'string') throw new HttpError('conflict', REFUSED[done], { reason: done })
      runtime.log.info('memory_kinds_asked', { area, does: body.does, job: done.number, by: actor.id })
      return shown(runtime, area, await kinds.now(area))
    },
  }),
]
