/**
 * Repeating a run from one of its steps (FLW-10, docs/agents/repeat.md): what would happen, a look into the business system before anybody
 * decides, and the doing. Only operators, who also let a failed step run again, and only as people.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { lookForPerson } from '@nexgile/agent-runtime/ledger'
import type { RepeatRefusal, RepeatRefused } from '@nexgile/agent-runtime/repeats'
import { z } from 'zod'
import { HttpError, type HttpErrorCode, overBudget } from '../http/errors.ts'
import { BudgetStop, Id, reason, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { packageOf } from '../runs/packages.ts'
import { Settled, settledOf } from '../runs/settled.ts'
import { wordsAbout } from '../runs/words-about.ts'
import { personOf } from './people.ts'
import { RunPath } from './runs.ts'
import { idempotencyKey } from './starts.ts'

const REASONS = [
  'run_open', 'repeat_open', 'not_repeatable', 'done_anew', 'begins_unknown', 'data_deleted', 'results_left', 'release_retired', 'release_revoked', 'release_unusable', 'steps_differ', 'input_differs', 'in_their_name', 'release_changed', 'no_values', 'input_wrong',
  'content_refused', 'other_input', 'budget_over', 'runtime_full', 'no_such_run', 'no_such_step',
] as const satisfies readonly RepeatRefusal[]
const CODES: Partial<Record<RepeatRefusal, HttpErrorCode>> = { no_such_run: 'not_found', no_such_step: 'not_found', input_wrong: 'bad_request', content_refused: 'bad_request', no_values: 'bad_request', budget_over: 'too_many', runtime_full: 'unavailable' }
const refusedRepeat = ({ reason, message, fields, stop }: RepeatRefused): HttpError => new HttpError(CODES[reason] ?? 'conflict', message, { reason, ...(fields && { fields }), ...(stop && overBudget(stop)) })

const WhyNot = z.object({
  reason: z.enum(REASONS),
  message: z.string(),
  /** The run that is at work now. */
  runId: Id.optional(),
  /** The step that the other release does otherwise. */
  step: z.string().optional(),
})
/** The key of a step in its run: `book`, or `book/3` for the third item. */
const StepKey = z.string().min(1).max(2_000)

const Looked = z.object({
  /** The steps around it in the runs above, by their keys, from the outside to the inside. */
  inside: z.array(StepKey),
  step: z.string(),
  title: z.string(),
  kind: z.string(),
})

const Repeat = z.object({
  /** The run that is repeated as a whole, and its workflow. Another one than the one in the address, when a step of it has started that one. */
  run: z.object({ id: Id, ...RunNames, package: z.string(), workflow: z.string() }),
  /** The step of that run with which the new one begins, and of the runs inside of it. */
  from: z.array(StepKey),
  begins: z.object({ step: z.string(), title: z.string(), kind: z.string() }),
  /** It begins earlier than asked: the step was done only because this one failed. */
  isEarlier: z.boolean(),
  /** Null: it can be repeated, with one of the releases that say so. */
  whyNot: WhyNot.nullable(),
  /** That of the run before, and the active one when it is another. */
  releases: z.array(z.object({ digest: z.string(), version: z.string(), isSame: z.boolean(), whyNot: WhyNot.nullable() })),
  /** Steps whose results the new run takes over, in their order, the first 500 of `takenCount`. */
  taken: z.array(Looked.extend({ key: StepKey, result: z.enum(['done', 'failed', 'skipped']) })),
  takenCount: z.int(),
  /** What is done again and touches a business system or a person, in its order. What only reads, thinks or waits is done again too, and does not stand here. */
  again: z.array(
    Looked.extend({
      /** How the run before came out of it. Null: it did not come so far. */
      before: z.enum(['waiting', 'running', 'done', 'failed', 'skipped', 'canceled']).nullable(),
      /** For how many items or rounds. */
      places: z.int(),
      /** People are asked again. */
      asks: z.boolean(),
      /**
       * What the run before has asked the business system for. The new one asks with the same key: what is `done` is not done a second time. `taken_back`: somebody
       * has taken it back since. `canLook`: `actions.look` asks the system about it.
       */
      actions: z.array(z.object({ id: Id, action: z.string(), title: z.string(), state: z.enum(['claimed', 'sent', 'done', 'failed', 'unknown', 'taken_back']), at: z.iso.datetime(), canLook: z.boolean() })),
      hasMore: z.boolean(),
    }),
  ),
  /**
   * What the step got before, and the form in which it can be changed, as the package describes the input of the step. `whyNot`: nobody can change it, because
   * the run works in the name of a person, or the step takes no values.
   */
  values: z.object({ form: z.record(z.string(), z.unknown()).nullable(), input: z.record(z.string(), z.unknown()).nullable(), whyNot: z.enum(['in_their_name', 'no_values']).nullable() }),
  /** A person has said that nothing is left to do in the run before, such as because somebody has done the rest by hand. Whoever repeats it has it done a second time. */
  settled: Settled.nullable(),
})

export const repeatRunRoutes = [
  route({
    id: 'runs.repeat_look',
    feature: 'flows',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/repeat',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'What would happen when this run is repeated from one of its steps: which results the new run takes over, what it does again one by one with what the run before has done there, and with which release. Nothing is changed.',
    params: RunPath,
    query: z.object({ /** The key of the step in this run, such as `book/2` for the second item. */ step: StepKey }),
    errors: ['conflict'],
    answer: Repeat,
    async handle({ runtime, area, params, query }) {
      const look = await runtime.repeats.look({ areaId: area, runId: params.run, step: query.step })
      if (look.kind === 'refused') throw refusedRepeat(look)
      const { kind: _, run, values, whyNot, ...rest } = look
      return {
        ...rest, run: { id: run.id, ...runNames(run), package: run.package, workflow: run.workflow }, whyNot: whyNot && { reason: whyNot.reason, message: whyNot.message, ...(whyNot.runId !== undefined && { runId: whyNot.runId }) },
        values: { ...values, form: values.form && { ...values.form } }, settled: await settledOf(runtime, area, run.id),
      }
    },
  }),
  route({
    id: 'runs.repeat',
    feature: 'flows',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/repeat',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Repeats a run from one of its steps, as a new run in the same case. It takes over the results of the steps before. An action whose key was used is not done a second time, and people are asked again. The name, the reason and changed values stand in the record of both runs. With the header Idempotency-Key, the same request can be sent again.',
    params: RunPath,
    body: z.strictObject({
      step: StepKey,
      /** `digest` of one of the releases of `runs.repeat_look`. Left out: the one of the run before. */
      release: z.string().min(1).max(200).optional(),
      reason: reason('say why the run is repeated'),
      /** What the step gets in place of what it got before. Left out: the same as before. */
      input: z.record(z.string(), z.unknown()).optional(),
    }),
    anyText: 'the input goes to the step as somebody wrote it, as that of a start does',
    errors: ['conflict', 'too_many'],
    answer: z.object({
      runId: Id,
      /** False: the same request came before, and nothing was started. */
      isNew: z.boolean(),
      /** The run is written down, and begins by itself when this budget of the area has something free. */
      waitsFor: BudgetStop.optional(),
    }),
    async handle({ runtime, request, area, params, body: { input, ...body }, caller }) {
      const by = personOf(caller).id
      const result = await runtime.repeats.start({ areaId: area, runId: params.run, by, idempotencyKey: idempotencyKey(request), ...body, reason: await wordsAbout(runtime, area, params.run, body.reason), ...(input && { input: input as JsonObject }) })
      if (result.kind === 'refused') throw refusedRepeat(result)
      const { kind: _, ...started } = result
      if (started.isNew) runtime.log.info('run_repeated', { run: params.run, as: started.runId, by })
      return started
    },
  }),
  route({
    id: 'actions.look',
    feature: 'flows',
    method: 'POST',
    path: '/api/v1/areas/:area/actions/:action/look',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Asks the business system how it stands with an action now: whether it shows there. What the look finds goes into the ledger, as after the looks that the Runtime does by itself.',
    params: z.object({ area: z.string(), action: Id }),
    errors: ['conflict'],
    answer: z.object({
      /** `unclear`: the system did not answer, its answer proves nothing, or the agent of another platform that does it is still at work. */
      saw: z.enum(['happened', 'not_happened', 'unclear']),
      /** More than 1: the system has done it more than once. Null: nobody can say. */
      times: z.int().nullable(),
      /** The business system, as the package calls it. */
      system: z.string(),
      at: Time,
    }),
    async handle({ runtime, request, area, params }) {
      const { ledger, gateway, clock } = runtime
      const attempt = await ledger.get(area, params.action)
      if (!attempt) throw new HttpError('not_found', 'There is no such action in this area.')
      if (attempt.sentAt === null) throw new HttpError('conflict', 'This action has never left the Runtime, so the business system knows nothing of it.', { reason: 'never_sent' })
      const seen = await lookForPerson(ledger, attempt, await gateway.toolsOf(attempt), AbortSignal.any([request.signal, AbortSignal.timeout(LOOK_MS)]))
      const pkg = await packageOf(runtime, area, attempt.scope.releaseDigest)
      const connection = pkg?.actions[attempt.actionId]?.connection
      return {
        saw: seen.saw === 'said_done' || seen.saw === 'at_work' ? ('unclear' as const) : seen.saw, times: seen.saw === 'happened' ? (seen.times ?? 1) : seen.saw === 'not_happened' ? 0 : null,
        system: (connection !== undefined && pkg?.connections?.connections[connection]?.title) || connection || attempt.actionId, at: clock.now(),
      }
    },
  }),
]

/** Somebody waits for the answer. */
const LOOK_MS = 20_000
