/** How long everything took (SEE-1): where the time of one run went, and how long the models of an area take. (docs/agents/console.md#where-the-time-went, docs/agents/models.md#how-long-a-model-takes) */
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { PARTS_OF_TIME, shortened, timesOfRun } from '@nexgile/agent-runtime/runs'
import { getArea, readTimesOfRun, timesOfModels } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

const Ms = z.number()
const ModelName = z.object({ connection: z.string(), model: z.string() })
const Span = z.tuple([Ms, Ms])

const Row = z.object({
  part: z.enum(PARTS_OF_TIME).exclude(['rest']),
  /** The run, or one that its steps have started. */
  run: Id,
  /** The step without the item or the round, such as `assess/payments`. Empty: the run itself. */
  step: z.string(),
  /** Of a tool or a rule its id, of a person the role or `person:` and an id. `@code`: a program that an agent has written. `@computer`: what it did on its computer. */
  name: z.string().nullable(),
  /** From and to, in milliseconds since the beginning of the run. */
  spans: z.array(Span),
  /** When a model had written its first word, each time. */
  firstWords: z.array(Ms),
  /** All of its spans together. */
  ms: Ms,
})

const Call = z.object({
  run: Id,
  /** The number of its event in the record of that run. */
  number: z.int(),
  /** With the item or the round. */
  step: z.string(),
  role: z.string(),
  /** Null: no model was asked. */
  model: ModelName.nullable(),
  /** Why it gave no answer. */
  failure: z.string().nullable(),
  /** False: it is from before this was measured, or a program of before has made it. */
  isMeasured: z.boolean(),
  /** Since the beginning of the run. Of a call that nobody has measured: when it was over. */
  fromMs: Ms,
  ms: Ms.nullable(),
  /** From the moment at which the request went out. Null: it wrote no word, or nobody has measured it. */
  firstWordMs: Ms.nullable(),
  wordsInSecond: z.number().nullable(),
  /** `input`: all of it, with what came from the cache. `cached` and `thinking` null: the vendor does not tell it, which is not 0. */
  tokens: z.object({ input: z.number(), cached: z.number().nullable(), output: z.number(), thinking: z.number().nullable(), estimated: z.boolean() }).nullable(),
  /** In US dollars, and a part of `costUsd`. */
  thinkingUsd: z.string().nullable(),
  costUsd: z.string().nullable(),
  /** Why the model stopped, in the word of its vendor. */
  stopped: z.string().nullable(),
  /** The requests that went out for it, the last one too. */
  tries: z.array(ModelName.extend({ failure: z.string().nullable() })),
  /** The models of the list that did not answer before this one. */
  passedOver: z.array(ModelName.extend({ reason: z.string() })),
  /** The event of the run with what the model has thought, where the area keeps it. */
  thought: z.int().nullable(),
})

const Spread = z.object({
  /** From so many calls: the others say nothing about it. */
  of: z.number(),
  /** Half of the calls did not go over it, 95 of 100, and 99 of 100. */
  half: z.number(), p95: z.number(), p99: z.number(),
})

export const timeRoutes = [
  route({
    id: 'runs.times',
    feature: 'models',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/times',
    who: { kind: 'any_role' },
    summary: 'Where the time of a run went, with the runs that its steps have started: every moment belongs to one of the `parts`, so together they are the whole time. With a line for each step, and every call of a model with its first word, its tokens for thinking, and why it stopped. What a vendor does not tell is null, and never 0.',
    params: RunPath,
    answer: z.object({
      /** From its beginning to its end, or until now. */
      ms: Ms,
      isOver: z.boolean(),
      /** The record is longer than what is read here: everything ends with its last event that was read. */
      isCut: z.boolean(),
      /** When two things happened at once, the moment counts for the first one of this order. `wait`: for a time or an event. `rest`: the program itself, and calls that nobody has measured. */
      parts: z.object({ model: Ms, tool: Ms, person: Ms, queue: Ms, wait: Ms, rule: Ms, rest: Ms }),
      /** Until the first word that a person could read. `shown`: it was an answer in a conversation, and this is when they saw it. */
      firstWord: z.object({ ms: Ms, of: z.enum(['shown', 'model']) }).nullable(),
      /** `notMeasured`: their time is in `rest`. */
      models: z.object({ calls: z.number(), notMeasured: z.number() }),
      /** Those that began first stand first. Of more than 200, the longest ones. */
      rows: z.array(Row),
      moreRows: z.number(),
      /** Of more than 1,000, the first ones. Every one stands in the record. */
      calls: z.array(Call),
      moreCalls: z.number(),
      /** The runs that its steps have started, those of them that `rows` or `calls` name. */
      inner: z.array(z.object({ id: Id, package: z.string(), workflow: z.string() })),
    }),
    async handle({ runtime, area, caller, params: { run: runId } }) {
      const found = await runtime.store.inArea(area, async (tx) => {
        const record = (await isThere(tx, runId, caller, area)) ? await readTimesOfRun(tx, runId) : null
        if (!record) return null
        const times = shortened(timesOfRun(record, runtime.clock.now()))
        const named = new Set([...times.rows, ...times.calls].map((one) => one.runId))
        named.delete(runId)
        return { times, inner: record.runs.filter(({ id }) => named.has(id)) }
      }, 'runs.times')
      if (!found) throw noSuchRun()
      const { rows, calls, ...times } = found.times
      return {
        ...times,
        rows: rows.map(({ runId: run, ...row }) => ({ run, ...row })),
        calls: calls.map(({ runId: run, ...call }) => ({ run, ...call })),
        inner: found.inner.map(({ id, package: name, workflow }) => ({ id, package: name, workflow })),
      }
    },
  }),
  route({
    id: 'models.times',
    feature: 'models',
    method: 'GET',
    path: '/api/v1/areas/:area/models/times',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'How long the models of the area took in the last days until their first word and altogether, and how many tokens they spent on thinking: for each model, and for each one by the days of the area. Only calls that were measured count. Null: no call says anything about it.',
    query: z.object({ /** Today and those before it. */ days: z.coerce.number().int().min(1).max(30).default(7) }),
    answer: z.object({
      timeZone: z.string(),
      /** Today in the area. */
      today: z.iso.date(),
      models: z.array(
        ModelName.extend({
          /** The day, such as `2027-01-04`. Null: all days together. Days without a call are missing. */
          day: z.iso.date().nullable(),
          calls: z.number(),
          /** Those that gave no answer. */
          failed: z.number(),
          /** In milliseconds, from the moment at which the request went out. */
          firstWord: Spread.nullable(),
          /** In milliseconds, the whole call with its tries. */
          whole: Spread,
          /** Tokens of one call. Null: the vendor told it for none. */
          thinking: Spread.nullable(),
          /** Half of the calls wrote more words in a second. */
          wordsInSecond: z.number().nullable(),
        }),
      ),
    }),
    async handle({ runtime, area, query: { days } }) {
      const now = runtime.clock.now()
      const [timeZone, models] = await runtime.store.inArea(area, async (tx) => [(await getArea(tx))!.timeZone, await timesOfModels(tx, { days, now })] as const, 'models.times')
      return { timeZone, today: dayOf(now, timeZone), models }
    },
  }),
]
