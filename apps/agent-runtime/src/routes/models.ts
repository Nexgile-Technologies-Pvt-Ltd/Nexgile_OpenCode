/**
 * The models of an area by their roles (MDL-2): which one does the work of a role, which ones step in for it and when, how the last test of each
 * one ended, and which of them do not answer now. An administrator changes them as every other setting (`area-settings.ts`), under `models.<role>`.
 * An area without the part `models` has none of this. (docs/agents/models.md)
 */
import { EMBEDDING_ROLE, everyModel, MODEL_QUESTIONS, type ModelChoice, modelChoice, modelsInOrder, roleProblem, SORTING_ROLE, STEP_IN_REASONS, type TestedAs, testedAs } from '@nexgile/agent-runtime/models'
import { trySorting, tryVectors, type VectorProblemCode } from '@nexgile/agent-runtime/search'
import type { ModelTestRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { actorOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { type ModelOfRole, MOST_NOT_FOR, rolesOfArea } from '../models-of-area.ts'
import { KEY_STATES, WAYS_IN } from '../model-connections.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { ChangedBy, namesIn } from './people.ts'

/** So long the answer waits for the end of a test. A model may think longer, and then the page asks again. */
const WAITS_MS = 15_000

const LeftOutValue = z.enum(['temperature', 'top_p'])
const Test = z.object({
  /** Null: it was good. */
  problem: z.object({ code: z.string(), message: z.string() }).nullable(),
  at: Time,
  ms: z.number(),
  /** The exact version that has answered. Null: the vendor did not say. */
  version: z.string().nullable(),
  /** In US dollars. Null: there is no price. */
  costUsd: z.string().nullable(),
  /** Null: the program by itself. */
  by: ChangedBy.nullable(),
  /** What each question brought. `not_tested`: nobody has asked it, or the answer said nothing about it. Questions that nobody has asked yet are missing. */
  lines: z.array(z.object({ question: z.enum(MODEL_QUESTIONS), state: z.enum(['yes', 'no', 'not_tested']), message: z.string().nullable(), ms: z.number().nullable(), at: Time })),
})

const RoleModel = z.object({
  connection: z.string(),
  /** The name that is sent to the vendor. */
  model: z.string(),
  /** The vendor's own name of the model, when `model` is a name that the customer has given to a deployment. */
  knownAs: z.string().nullable(),
  /** Null: the first one, which does the work. */
  when: z.array(z.enum(STEP_IN_REASONS)).nullable(),
  /** In US dollars for one million tokens. `list`: a start price that comes with the program. Null: nobody has said one. */
  price: z.object({ input: z.string(), output: z.string(), from: z.enum(['settings', 'list']) }).nullable(),
  /** So many tokens fit into one question with its answer. Null: nobody has said it. */
  contextTokens: z.number().nullable(),
  /** Whether agents show it pictures. `list`: the list that comes with the program says so. Null: nobody has said it, so they show it none. */
  sees: z.object({ pictures: z.boolean(), from: z.enum(['settings', 'list']) }).nullable(),
  /** The values that this model does not take: the call goes on without them. */
  doesNotTake: z.array(LeftOutValue),
  /** Null: it has not been tested with these values yet. */
  test: Test.nullable(),
  isTesting: z.boolean(),
  /** It does not answer now. */
  away: z.object({ reason: z.enum(STEP_IN_REASONS), since: Time, nextTryAt: Time, message: z.string() }).nullable(),
  /** A person has stopped it, or its connection. */
  stopped: z.object({ by: z.string().nullable(), reason: z.string(), allowsReserve: z.boolean() }).nullable(),
  /** Why it steps in for nobody. Null: nothing speaks against it. Of the first one only `no_price`: then no agent works with it, because each one has a limit for its money. */
  staysOut: z.enum(['not_tested', 'test_failed', 'no_price']).nullable(),
  /** The rules of the whole organisation keep it from every agent (SAF-1). `labels`: those that its connection lacks; empty: its name is not allowed. */
  notAllowed: z.object({ labels: z.array(z.string()) }).nullable(),
  /** The active packages that it does not work for. `labels`: its connection lacks some that the agent asks for. `tests`: the release has not passed its tests with it. `tools`: the agent has some, and the model called none in its test. */
  notFor: z.array(z.object({ package: z.string(), /** Null: all agents of the package that have this role. */ agent: z.string().nullable(), why: z.enum(['labels', 'tests', 'tools']), labels: z.array(z.string()) })),
  /** There are more than the list has. */
  moreNotFor: z.boolean(),
})

const Numbers = z.object({
  tests: z.number(),
  /** Those that passed in every run. */
  right: z.number(),
  runs: z.number(),
  /** US dollars of a run on average. Null: there is no price. */
  costUsd: z.number().nullable(),
  /** The time of the run in the middle. */
  ms: z.number().nullable(),
})
const Steps = z.object({ easy: z.number(), normal: z.number(), hard: z.number() })
const LevelModel = RoleModel.pick({ connection: true, model: true, knownAs: true, price: true, test: true, isTesting: true, stopped: true, notFor: true, moreNotFor: true }).extend({
  /** Why no request goes to it. Then all of them stay with the model of the role. */
  staysOut: z.enum(['no_price', 'not_allowed']).nullable(),
})
/** Easy requests go to a cheaper model (MDL-3). */
const Levels = z.object({
  on: z.boolean(),
  easy: LevelModel,
  hard: LevelModel.nullable(),
  /** It says how hard a request is when no rule does. Null: the one for easy requests says it. */
  decides: LevelModel.nullable(),
  /** So sure it has to be, from 0.5 to 1. */
  sureFrom: z.number(),
  /** So many percent of the tests may be right with the model of the role alone and not with the levels. */
  mayFall: z.number(),
  /** The agents whose requests all stay with the model of the role. */
  notFor: z.array(z.string()),
  /** What the calls of this month cost in US dollars and what the same work costs with the model of the role, from the prices of the calls. `savedUsd` is below zero when the levels cost more than they saved. */
  month: z.object({ steps: Steps, usd: z.string(), decidesUsd: z.string(), normalUsd: z.string(), savedUsd: z.string() }),
  /** False in an area for tests: there it works at once. */
  needsTests: z.boolean(),
  /** What the tests of each active release say. Only those without a `why` send their easy requests to the other model. */
  releases: z.array(
    z.object({
      package: z.string(),
      version: z.string(),
      why: z.enum(['not_tested', 'other_model', 'less_sure', 'nothing_easy', 'failed', 'fell']).nullable(),
      message: z.string().nullable(),
      compared: z.object({ without: Numbers, with: Numbers, /** How many steps of the tests each model did. */ steps: Steps }).nullable(),
    }),
  ),
})

const Connection = z.object({
  name: z.string(),
  kind: z.string(),
  labels: z.array(z.string()),
  /** The host, or the region at a cloud. */
  at: z.string(),
  mostTemperature: z.number(),
  /** Whether the settings file names it, or an administrator has saved it on a page. */
  from: z.enum(['file', 'page']),
  /** `machine`: the Runtime signs in as who it is in the cloud, and no key is stored. `client`: as a program that the cloud knows. */
  signIn: z.enum(WAYS_IN),
  /** The name that the cloud has for the Runtime. Null: it has none, or nobody has signed in since this program began. */
  signsInAs: z.string().nullable(),
  /** `missing`: an administrator has to give it, and calls do not leave. `elsewhere`: the settings file names its place. */
  key: z.enum(KEY_STATES),
  /** The models that were tested as the connection is now: first those with a problem. */
  tested: z.array(z.object({ model: z.string(), problem: z.object({ code: z.string(), message: z.string() }).nullable(), at: Time })),
  /** How many of them were good. */
  good: z.number(),
  /** Its newest change on a page. */
  change: z.object({ number: z.number(), by: ChangedBy, at: Time, reason: z.string() }).nullable(),
  /** A change that waits for another administrator. */
  waits: z.object({ by: ChangedBy, at: Time, reason: z.string() }).nullable(),
})

const Role = z.object({
  role: z.string(),
  /** It writes texts, so it can have a list, and temperature and top-p. The one that makes vectors for the search cannot. */
  writes: z.boolean(),
  /** The agents of the active releases that work with this role, and their packages. */
  agents: z.number(),
  /** Their ids, up to 200. Two packages can have one of the same name. */
  agentIds: z.array(z.string()),
  packages: z.array(z.string()),
  /** What these agents ask for together: the first model needs all of them. */
  labels: z.array(z.string()),
  thinking: z.enum(['off', 'low', 'medium', 'high']),
  temperature: z.number().nullable(),
  topP: z.number().nullable(),
  /** The most that every model of the role takes. */
  mostTemperature: z.number(),
  agentsMaySet: z.object({ temperature: z.object({ from: z.number(), to: z.number() }).nullable(), topP: z.object({ from: z.number(), to: z.number() }).nullable() }),
  /** Seconds without a first word, after which a model is too slow. */
  slowAfter: z.number(),
  /** In their order. Empty: an agent asks for this role, and the settings name no model for it. */
  models: z.array(RoleModel),
  /** Null: every request goes to the model of the role. */
  levels: Levels.nullable(),
  /** For a change with `PUT …/settings/models.<role>`. Null: the area has the part `settings` switched off, so that only the settings file says it. */
  setting: z
    .object({
      /** As the settings file writes it. Null: nothing. */
      value: z.unknown(),
      /** `locked`: the settings file locks it. */
      may: z.enum(['free', 'locked']),
      /** Its newest change: a new one names its number. Null: there was none. */
      change: z.object({ number: z.number(), by: ChangedBy, at: Time, reason: z.string() }).nullable(),
      /** A change that waits for another administrator. Nobody can make another one before that is decided. */
      waits: z.object({ by: ChangedBy, at: Time, reason: z.string() }).nullable(),
    })
    .nullable(),
})

/** What the test asks is the same for all: only what says which model it is, and how it works. */
const Tested = modelChoice.pick({ connection: true, model: true, knownAs: true, prices: true, contextTokens: true, maxOutputTokens: true, thinking: true, temperature: true, topP: true, sees: true })

const TestAnswer = z.object({
  /** `running`: it is not over yet. The list says how it ended. */
  state: z.enum(['over', 'running']),
  test: Test.nullable(),
})
/** A model on this machine is read from its files first. */
const LONGEST_SEARCH_MS = 120_000
/** What a model of a search says when it is only away for now. */
const AWAY: ReadonlySet<string> = new Set<VectorProblemCode>(['away', 'too_many'])

const shownTest = ({ problem, at, ms, version, costUsd, byId, lines }: ModelTestRow, names: ReadonlyMap<string, string>): z.input<typeof Test> => ({
  problem, at, ms, version, costUsd, by: byId === null ? null : { id: byId, name: names.get(byId) ?? null },
  lines: MODEL_QUESTIONS.flatMap((question) => (Object.hasOwn(lines, question) ? [{ question, ...lines[question]!, at: new Date(lines[question]!.at) }] : [])),
})

function isInSettings(runtime: Runtime, area: string, digest: string): boolean {
  const connections = runtime.areaSettings.of(area, 'modelConnections')
  return Object.values(runtime.areaSettings.of(area, 'models')).some((choice) => everyModel(choice).some((one) => runtime.modelTests.digestOf(one, connections) === digest))
}

export const modelRoutes = [
  route({
    id: 'models.list',
    method: 'GET',
    path: '/api/v1/areas/:area/models',
    feature: 'models',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'The models of the area by their roles, in the order in which they step in: when each one does, how its last test ended, whether it answers now, and for which agents it does not work. Never a key.',
    answer: z.object({
      timeZone: z.string(),
      /** Those to models that write. `labels`: what the company says about them, such as where the data goes. */
      connections: z.array(Connection),
      /** An administrator can save another one here. */
      canAdd: z.boolean(),
      /** Those that do not hold yet, because another administrator has to agree first. */
      newOnes: z.array(z.object({ name: z.string(), by: ChangedBy, at: Time, reason: z.string() })),
      /** The labels that each model of this area needs. */
      labels: z.array(z.string()),
      roles: z.array(Role),
    }),
    async handle({ runtime, area }) {
      // another copy of the Runtime may have made a change a moment ago
      await runtime.areaSettings.look()
      const { roles, connections, newOnes, ...found } = await rolesOfArea(runtime, area)
      const names = await namesIn(runtime, area, [...new Set([...newOnes.map(({ by }) => by), ...connections.flatMap(({ change, waits }) => [change?.by ?? [], waits?.by ?? []].flat()), ...roles.flatMap(({ models, levels, setting }) => [...[...models, ...(levels ? [levels.easy, levels.hard, levels.decides] : [])].flatMap((one) => one?.test?.byId ?? []), setting?.change?.by ?? [], setting?.waits?.by ?? []].flat())])])
      const said = <T extends { by: string }>(one: T | null | undefined) => (one ? { ...one, by: { id: one.by, name: names.get(one.by) ?? null } } : null)
      const shownModel = <T extends Pick<ModelOfRole, 'test' | 'notFor'>>({ test, notFor, ...model }: T) => ({ ...model, test: test && shownTest(test, names), notFor: notFor.slice(0, MOST_NOT_FOR), moreNotFor: notFor.length > MOST_NOT_FOR })
      return {
        ...found,
        connections: connections.map(({ change, waits, ...one }) => ({ ...one, change: said(change), waits: said(waits) })),
        newOnes: newOnes.map((one) => said(one)!),
        roles: roles.map(({ models, levels, setting, ...role }) => ({
          ...role,
          setting: setting && { ...setting, change: said(setting.change), waits: said(setting.waits) },
          models: models.map(shownModel),
          levels: levels && { ...levels, easy: shownModel(levels.easy), hard: levels.hard && shownModel(levels.hard), decides: levels.decides && shownModel(levels.decides) },
        })),
      }
    },
  }),
  route({
    id: 'models.test',
    method: 'POST',
    path: '/api/v1/areas/:area/models/test',
    feature: 'models',
    who: { kind: 'roles', roles: ['operator', 'administrator'] },
    summary: 'Tests a model with three small questions, with the connection, the key and the values of the body: whether it answers, calls a tool, answers in a shape, sends its words while it writes them, and reads a picture. Nothing of a case is in it. A good test holds for a day, also for a model that is saved after it. An administrator can test any model of the connections, an operator those of the settings.',
    body: Tested,
    answer: TestAnswer,
    async handle({ runtime, area, caller, body }) {
      await runtime.areaSettings.look()
      const connections = runtime.areaSettings.of(area, 'modelConnections')
      const connection = Object.hasOwn(connections, body.connection) ? connections[body.connection]! : null
      const problem = connection === null ? { at: 'connection', message: 'is no connection to models of this area' } : roleProblem('main', connection, body)
      if (problem) throw new HttpError('bad_request', `The model cannot be tested: ${problem.at} ${problem.message}.`, { fields: [{ field: problem.at, message: problem.message }] })
      const { id } = actorOf(caller)
      if (!rolesOf(caller, area).has('administrator') && !isInSettings(runtime, area, runtime.modelTests.digestOf(body, connections)!)) {
        throw new HttpError('forbidden', 'This model with these values is not in the settings of the area. Only an administrator can test it.', { reason: 'not_in_settings' })
      }
      runtime.log.info('model_test_asked', { area, connection: body.connection, model: body.model, by: id })
      return endOf(runtime, area, body, 'writes', () => runtime.modelTests.test(area, body, id))
    },
  }),
  route({
    id: 'models.test_search',
    method: 'POST',
    path: '/api/v1/areas/:area/models/roles/:role/test',
    feature: 'models',
    who: { kind: 'roles', roles: ['operator', 'administrator'] },
    summary: 'Tests the model of a search as the settings of the area name it: the one that makes vectors with a question and its answer in another language, the one that sorts with this answer and a text about something else. No word of a document is in it.',
    params: z.object({ role: z.enum([EMBEDDING_ROLE, SORTING_ROLE]) }),
    answer: TestAnswer,
    async handle({ runtime, area, caller, params: { role } }) {
      await runtime.areaSettings.look()
      const chosen = runtime.areaSettings.of(area, 'models')[role]
      if (!chosen) throw new HttpError('not_found', `The settings of this area name no model for the role "${role}".`)
      const { id } = actorOf(caller)
      runtime.log.info('model_test_asked', { area, connection: chosen.connection, model: chosen.model, by: id })
      const { models } = runtime.search
      const as = testedAs(role)
      return endOf(runtime, area, chosen, as, () =>
        runtime.modelTests.testWith(area, chosen, { by: id, as }, async () => {
          const { problem, line } = await (role === EMBEDDING_ROLE ? tryVectors : trySorting)(models, area, AbortSignal.timeout(LONGEST_SEARCH_MS))
          return { problem, passes: problem !== null && AWAY.has(problem.code), ms: line.ms ?? 0, version: null, leftOut: [], costUsd: null, lines: { [as]: line } }
        }),
      )
    },
  }),
]

/** The test goes on when nobody waits for it any more. Whoever presses while the program tests the model by itself hears how that one ends. */
async function endOf(runtime: Runtime, area: string, chosen: ModelChoice, as: TestedAs, begin: () => Promise<ModelTestRow | 'running'>): Promise<z.input<typeof TestAnswer>> {
  const work = begin().then((test) => (test === 'running' ? runtime.modelTests.endOfOther(area, chosen, WAITS_MS, as) : test)).catch((error: unknown) => {
    runtime.log.warn('model_not_tested', { area, connection: chosen.connection, model: chosen.model, error: (error as Error).message })
    throw new HttpError('unavailable', 'The test could not be done now. Try again in a moment.')
  })
  const { promise: isLong, resolve } = Promise.withResolvers<'running'>()
  const timer = setTimeout(() => resolve('running'), WAITS_MS)
  const test = await Promise.race([work, isLong]).finally(() => clearTimeout(timer))
  if (test === 'running' || test === null) return { state: 'running', test: null }
  return { state: 'over', test: shownTest(test, await namesIn(runtime, area, test.byId === null ? [] : [test.byId])) }
}
