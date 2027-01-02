/**
 * Questions about runs in plain language (OBS-6, #2052): a person asks, a model looks up what the person may see, and every number in the answer comes with
 * the filter that finds its runs. A conversation is for one person and one day. docs/agents/run-questions.md is the page.
 */
import { writesTexts } from '@nexgile/agent-runtime/models'
import { CANNOT, LONGEST_QUESTION, MOST_QUESTIONS, type RunQuestion } from '@nexgile/agent-runtime/run-questions'
import { listRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { FINDER, SentFilter } from '../runs/finder.ts'
import { rolesOf, runsOf, seesAllRuns } from '../runs/may-see.ts'
import { checkNotOfOne } from '../runs/of-one-person.ts'
import type { Runtime } from '../runtime.ts'
import { personOf } from './people.ts'

const PATH = '/api/v1/areas/:area/run-questions'
const PEOPLE = { kind: 'any_role', people: true } as const
/** The fields of `runs.list`, as they stand in its address. */
const Filter = z.record(z.string(), z.string())

const Fact = z.object({
  /** Its mark in a sentence is `{f4}`. */
  id: z.string(),
  /**
   * What `value` is. `count`: so many runs, which `filter` finds. `calls`: of a tool or a model in them. `share`: of 1. `ms`: work, in milliseconds. `usd`: US dollars. `times`: so
   * many times as much, or so many calls in a run. `day`: of the area. `moment`: in UTC. `run`: the id of one. `release`: the id of one, with its name in `name`.
   */
  kind: z.enum(['count', 'calls', 'share', 'ms', 'usd', 'times', 'day', 'moment', 'run', 'release']),
  value: z.union([z.number(), z.string()]),
  /** Of a release, such as "Refunds 1.8.0". */
  name: z.string().nullable(),
  /** The runs that it is about, for `runs.list`. */
  filter: Filter,
})
const Asked = z.object({
  id: Id,
  text: z.string(),
  /** Of the page on which it was asked. */
  filter: Filter,
  askedAt: Time,
  /** `works`: the answer comes. Ask for the list again in a second. */
  state: z.enum(['works', 'answered', 'failed', 'stopped']),
  /**
   * Why there is no answer. `no_model`, `no_price`, `model_not_allowed`: the model of the settings is missing or refuses our key, has no price, or may not get what is written in this area. `no_money`: the
   * money of the day is used up. `area_stopped`, `model_stopped`: a person has stopped it. `model_away`, `too_slow`: ask again later. `no_answer`: the model wrote nothing that can be read.
   * `held_back`: a rule of the area for contents. `not_proven`: everything that it wrote had numbers that nobody has counted. `rights_changed`: you see fewer runs than when you asked. `interrupted`: the
   * Runtime was stopped several times.
   */
  reason: z.enum(['no_model', 'no_price', 'model_not_allowed', 'no_money', 'area_stopped', 'model_stopped', 'model_away', 'too_slow', 'no_answer', 'held_back', 'not_proven', 'rights_changed', 'interrupted']).nullable(),
  /** So often a model was asked for it until now, and what that cost in US dollars. */
  calls: z.int(),
  costUsd: z.string(),
  answer: z
    .object({
      /** In which it is written: `de`. */
      language: z.string(),
      /** With the marks of facts in place of numbers. A sentence without a mark rests on no number: say so beside it. */
      sentences: z.array(z.string()),
      /** Why this is no question that runs can answer. `person`: nobody is told how somebody works. */
      cannot: z.enum(CANNOT).nullable(),
      /** So many sentences are missing, because they had a number that nobody has counted. */
      leftOut: z.int(),
      /** What it has looked at, the most important one first. */
      filters: z.array(Filter),
      /** The marks of what to open next. */
      shown: z.array(z.string()),
      facts: z.array(Fact),
      /** What the runs of its facts are called. One that you may not see any more is missing. */
      runs: z.array(z.object({ id: Id, ...RunNames })),
    })
    .nullable(),
})
type Names = Map<string, { caseKey: string; subject: string | null }>
const shown = ({ answer, ...asked }: RunQuestion, names: Names): z.input<typeof Asked> => ({
  ...asked,
  answer: answer && {
    ...answer, facts: answer.facts.map((fact) => ({ ...fact, name: fact.kind === 'release' ? fact.name : null })),
    runs: [...new Set(answer.facts.flatMap(({ kind, value }) => (kind === 'run' ? [value] : [])))].flatMap((id) => (names.has(id) ? [{ id, ...runNames(names.get(id)) }] : [])),
  },
})

const canChange = (runtime: Runtime, caller: Caller, area: string): boolean => hasFeature(runtime.settings, area, 'settings') && rolesOf(caller, area).has('administrator') && !runtime.settingsDesk.one(area, 'runQuestions').isLocked
/** The numbers of all runs of the area are for whoever sees all of them, and the page belongs to the runs. */
const assertRuns = (runtime: Runtime, area: string): void => {
  if (!hasFeature(runtime.settings, area, 'runs')) throw new HttpError('not_found', 'Questions about runs need the part "runs" beside "run_questions" in this area.')
}

export const runQuestionRoutes = [
  route({
    id: 'run_questions.list',
    feature: 'run_questions',
    method: 'GET',
    path: PATH,
    who: PEOPLE,
    summary: 'Your conversation of today about the runs of the area: what you have asked, the first question first, and the answers. Nobody else reads it, and at midnight in the area it is deleted.',
    answer: z.object({
      timeZone: z.string(),
      questions: z.array(Asked),
      /** The role of the model that answers, and whether the area has a model for it. */
      model: z.string(),
      hasModel: z.boolean(),
      /** For the answers of everybody in a day together, in US dollars, and how much of it is used today. */
      money: z.string(),
      spentUsd: z.string(),
      /** You can change the model and the money here: they are the setting `runQuestions` of the area. */
      canChange: z.boolean(),
      /** The roles in the models of the area that can be chosen for it. Empty for whoever cannot change it. */
      roles: z.array(z.string()),
      /** The number of the newest change of this setting on a page. The next one names it. */
      change: z.int().nullable(),
    }),
    async handle({ runtime, area, caller }) {
      assertRuns(runtime, area)
      const { areaSettings, runQuestions, settings, settingsDesk, store } = runtime
      await areaSettings.look()
      const { questions, spentUsd } = await runQuestions.list(area, { personId: personOf(caller).id, seesAll: seesAllRuns(caller, area) })
      const ids = [...new Set(questions.flatMap(({ answer }) => (answer?.facts ?? []).flatMap(({ kind, value }) => (kind === 'run' ? [String(value)] : []))))]
      const runs = ids.length === 0 ? [] : await store.inArea(area, (tx) => listRuns(tx, { ids, limit: ids.length, ...runsOf(caller, area) }), 'run_questions.names')
      const names: Names = new Map(runs.map((run) => [run.id, run]))
      const { model, money } = areaSettings.of(area, 'runQuestions')
      const [models, mayChange] = [areaSettings.of(area, 'models'), canChange(runtime, caller, area)]
      return {
        timeZone: settings.areas.find(({ id }) => id === area)!.timeZone, questions: questions.map((one) => shown(one, names)), model, hasModel: Object.hasOwn(models, model), money, spentUsd,
        canChange: mayChange, roles: mayChange ? Object.keys(models).filter((role) => writesTexts(role, models[role])) : [], change: settingsDesk.one(area, 'runQuestions').change?.row.number ?? null,
      }
    },
  }),
  route({
    id: 'run_questions.ask',
    feature: 'run_questions',
    method: 'POST',
    path: PATH,
    who: PEOPLE,
    summary: 'Asks something about the runs of the area. A model answers with tools that only read, and only what you may see. The answer comes into the list: ask for it again. One question after the other, so while one is answered this is refused with the reason `busy`.',
    body: z.strictObject({
      /** From you, a new one for each question: the same question that is sent twice is asked once. */
      id: z.uuid(),
      text: z.string().trim().min(1).max(LONGEST_QUESTION).regex(/^[^\p{Cs}]*$/u, 'has half of a sign in it'),
      /** What the page shows, for "these runs". The fields of `runs.list`. */
      filter: SentFilter.default({}),
    }),
    answer: z.object({ id: Id }),
    errors: ['conflict', 'too_many'],
    example: { body: { id: '0198f0a2-7c1e-7000-8000-000000000001', text: 'Why are refunds slower since Friday?', filter: { last: '30d' } }, answer: { id: '0198f0a2-7c1e-7000-8000-000000000001' } },
    async handle({ runtime, area, caller, body: { id, text, filter } }) {
      assertRuns(runtime, area)
      const { id: personId } = personOf(caller)
      checkNotOfOne(runtime, area, caller, z.object(FINDER).parse(filter), 'numbers')
      const done = await runtime.runQuestions.ask({ areaId: area, personId, id, text, filter, seesAll: seesAllRuns(caller, area) })
      if (done === 'busy') throw new HttpError('conflict', 'Your last question is not answered yet. Wait for the answer, or stop it.', { reason: 'busy' })
      if (done === 'taken') throw new HttpError('conflict', 'Another question has this id. Send this one with a new id.', { reason: 'id_taken' })
      if (done === 'too_many') throw new HttpError('too_many', `You have asked ${MOST_QUESTIONS} questions today. Tomorrow you can ask again.`, { reason: 'day_over' })
      return { id }
    },
  }),
  route({
    id: 'run_questions.stop',
    feature: 'run_questions',
    method: 'POST',
    path: `${PATH}/:question/stop`,
    who: PEOPLE,
    summary: 'Stops your question while it is answered. What the model has cost until then stays counted.',
    params: z.object({ area: z.string(), question: Id }),
    answer: z.object({
      /** False: it was over already. */
      stopped: z.boolean(),
    }),
    errors: ['not_found'],
    async handle({ runtime, area, caller, params: { question } }) {
      const { id: personId } = personOf(caller)
      const stopped = await runtime.runQuestions.stop(area, { personId, id: question })
      if (!stopped && !(await runtime.runQuestions.list(area, { personId, seesAll: true })).questions.some(({ id }) => id === question)) throw new HttpError('not_found', 'There is no such question in your conversation of today.')
      return { stopped }
    },
  }),
  route({
    id: 'run_questions.forget',
    feature: 'run_questions',
    method: 'DELETE',
    path: PATH,
    who: PEOPLE,
    summary: 'Deletes your conversation of today with its answers, and stops a question that is still answered.',
    answer: null,
    async handle({ runtime, area, caller }) {
      await runtime.runQuestions.forget(area, personOf(caller).id)
    },
  }),
]
