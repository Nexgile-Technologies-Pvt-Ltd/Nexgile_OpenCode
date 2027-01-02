/**
 * The models of an area by their roles (MDL-2): which one does the work of a role, which ones step in for it and when, how the last test of each
 * one ended, and which of them do not answer now. An administrator changes them as every other setting (`area-settings.ts`), under `models.<role>`.
 * An area without the part `models` has none of this. (docs/agents/models.md)
 */
import { EMBEDDING_ROLE, END_OF_LIFE, everyModel, MODEL_QUESTIONS, type ModelChoice, modelChoice, modelsInOrder, PICTURE_QUALITIES, PICTURE_ROLE, PRICE_LIST, roleProblem, SORTING_ROLE, STEP_IN_REASONS, type TestedAs, testedAs } from '@nexgile/agent-runtime/models'
import { DATA_PLACES, MAKERS_OF_RULES } from '@nexgile/agent-spec/model-makers'
import { tryPictures } from '@nexgile/agent-runtime/pictures'
import { trySorting, tryVectors, type VectorProblemCode } from '@nexgile/agent-runtime/search'
import type { ModelTestRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { actorOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { type ModelOfRole, MOST_NOT_FOR, rolesOfArea } from '../models-of-area.ts'
import { errorWords } from '../log.ts'
import { catalogueOf, type ModelToChoose, type PriceNow } from '../model-catalogue.ts'
import { KEY_STATES, WAYS_IN } from '../model-connections.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { type LastTests as LastTestsOfRole, placesFor, studioForTests } from '../tests-again.ts'
import { placesToTry } from '../where-to-try.ts'
import { ChangedBy, namesIn } from './people.ts'

/** So long the answer waits for the end of a test. A model may think longer, and then the page asks again. */
const WAITS_MS = 15_000

export const ModelLine = z.object({ question: z.enum(MODEL_QUESTIONS), state: z.enum(['yes', 'no', 'not_tested']), message: z.string().nullable(), ms: z.number().nullable(), at: Time })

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
  lines: z.array(ModelLine),
})

const Amounts = z.object({
  input: z.string(),
  output: z.string(),
  /** For a thousand searches: of a model that sorts, and is paid for each. */
  searches: z.string().optional(),
  /** For a million letters: of a model for the search by meaning whose vendor counts these in place of tokens. */
  letters: z.string().optional(),
})
const Source = z.object({ day: z.string(), page: z.string() }).nullable()

/**
 * Why the rules of the whole organisation keep it from every agent. `labels`: those that its connection lacks. `makers` and `places`: who may not get a text and can
 * get it there, and where none may go and can go (BLD-1). All empty: a name of it is not allowed.
 */
export const NotAllowed = z.object({ labels: z.array(z.string()), makers: z.array(z.enum(MAKERS_OF_RULES)), places: z.array(z.enum(DATA_PLACES)) })

const RoleModel = z.object({
  connection: z.string(),
  /** The name that is sent to the vendor. */
  model: z.string(),
  /** The vendor's own name of the model, when `model` is a name that the customer has given to a deployment. */
  knownAs: z.string().nullable(),
  /** Null: the first one, which does the work. */
  when: z.array(z.enum(STEP_IN_REASONS)).nullable(),
  /** In US dollars for one million tokens. `list`: a start price that comes with the program. Null: nobody has said one. */
  price: Amounts.extend({
    from: z.enum(['settings', 'list']),
    /** Since when a price that somebody saved on a page counts. Null: it stands in the settings file, or it is that of the list. */
    changed: z.object({ at: Time, by: ChangedBy }).nullable(),
  }).nullable(),
  /** What the list that comes with the program says, also where the settings have another price. */
  listed: Amounts.nullable(),
  /** The most tokens that it reads and writes at once. Null: neither the settings nor the list say it. `listed`: what the list that comes with the program says. */
  limits: z.object({ reads: z.number().nullable(), writes: z.number().nullable(), listed: z.object({ reads: z.number().nullable(), writes: z.number().nullable() }).nullable() }),
  /** Who says what the list has, and when somebody read it. Null: the list that comes with the program, or it does not have the model. */
  source: Source,
  /** Its maker says that it is there for tries, and can go without a word. */
  onlyTries: z.boolean(),
  /** Whether agents show it pictures. `list`: the list that comes with the program says so. Null: nobody has said it, so they show it none. */
  sees: z.object({ pictures: z.boolean(), from: z.enum(['settings', 'list']) }).nullable(),
  /** The values that this model does not take: the call goes on without them. */
  doesNotTake: z.array(LeftOutValue),
  /**
   * Which model answers behind this name, as its maker calls it. `since` null: it was the first one that this area has heard of. `others`: they answer in turns with it, while the maker changes.
   * `before`: the one before it, and its last answer to the hour. Null: the maker says only the name itself, or nothing has asked this model yet.
   */
  version: z.object({ name: z.string(), since: Time.nullable(), others: z.array(z.string()), before: z.object({ name: z.string(), until: Time }).nullable() }).nullable(),
  /** Another model can come behind this name without a change here. `deployment`: that is a setting at its cloud. `stays`: the name that always means the model that answers now. Null: it cannot, or nobody knows it. */
  moves: z.object({ by: z.enum(['name', 'deployment']), stays: z.string().nullable() }).nullable(),
  /** Null: it has not been tested with these values yet. */
  test: Test.nullable(),
  isTesting: z.boolean(),
  /** It does not answer now, or an administrator has to repair something: it does not take the key, or its vendor does not have it any more. `nextTryAt` null: whoever needs it asks. */
  away: z.object({ reason: z.enum([...STEP_IN_REASONS, 'refused', 'gone']), since: Time, nextTryAt: Time.nullable(), message: z.string() }).nullable(),
  /** A person has stopped it, or its connection. */
  stopped: z.object({ by: z.string().nullable(), reason: z.string(), allowsReserve: z.boolean() }).nullable(),
  /** Why it steps in for nobody. Null: nothing speaks against it. Of the first one only `no_price`: then no agent works with it, because each one has a limit for its money. */
  staysOut: z.enum(['not_tested', 'test_failed', 'no_price']).nullable(),
  /** The rules of the whole organisation keep it from every agent (SAF-1). */
  notAllowed: NotAllowed.nullable(),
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
const LevelModel = RoleModel.pick({ connection: true, model: true, knownAs: true, price: true, listed: true, source: true, onlyTries: true, version: true, moves: true, test: true, isTesting: true, stopped: true, notFor: true, moreNotFor: true }).extend({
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
  /** The name that the cloud has for the Runtime. Null: it has none, or nobody has tested the connection yet. */
  signsInAs: z.string().nullable(),
  /** `missing`: an administrator has to give it, and calls do not leave. `elsewhere`: the settings file names its place. */
  key: z.enum(KEY_STATES),
  /** The parts of its sign-in that are kept here, such as `key`, or `certificate` and `password`. `named`: the secret of the area (`secrets.list`) that stands for it. Null: it has its own. */
  secrets: z.array(z.object({ part: z.string(), named: z.string().nullable() })),
  /** The models that were tested as the connection is now: first those with a problem. */
  tested: z.array(z.object({ model: z.string(), problem: z.object({ code: z.string(), message: z.string() }).nullable(), at: Time, ms: z.number(), /** What each question of it brought. */ lines: z.array(ModelLine) })),
  /** How many of them were good. */
  good: z.number(),
  /** Its newest change on a page. */
  change: z.object({ number: z.number(), by: ChangedBy, at: Time, reason: z.string() }).nullable(),
  /** A change that waits for another administrator. */
  waits: z.object({ by: ChangedBy, at: Time, reason: z.string() }).nullable(),
})

const LastTests = z.object({
  id: z.string(),
  /** `not_run`: `why` says why, and `message` in a sentence when there is one. */
  state: z.enum(['waiting', 'running', 'passed', 'failed', 'not_run']),
  by: ChangedBy,
  at: Time,
  endedAt: Time.nullable(),
  /** The area for tests. */
  place: z.string(),
  /** The version that ran: the newest one of the project in Studio. Null: none did. */
  version: z.string().nullable(),
  /** It has the very files of the release that is active here. */
  sameFiles: z.boolean().nullable(),
  /** It is a version before the one that is active here, so its report says nothing about that one. */
  older: z.boolean().nullable(),
  /** They ran with the model and the values that this role has now. */
  asNow: z.boolean().nullable(),
  /** The name of the model was the same, and another one answered behind it than the one that answers here now: what its maker calls that one. Null: no other one, or nobody knows it. */
  ranAs: z.string().nullable(),
  tests: z.number().nullable(),
  right: z.number().nullable(),
  why: z.string().nullable(),
  message: z.string().nullable(),
})
/** An active release whose agents or steps ask this role. */
const UsedBy = z.object({
  package: z.string(),
  title: z.string(),
  version: z.string(),
  /** Up to 50. Empty: steps of its workflows ask the model by themselves. */
  agents: z.array(z.object({ id: z.string(), title: z.string() })),
  moreAgents: z.boolean(),
  /** Null: this area is one for tests, and its releases need no test report. */
  tests: z
    .object({
      /** When the tests of its report ran. Null: it has none that can be read. */
      at: Time.nullable(),
      /** Why they have to run again. Null: they say what they said. `was`: the model with which they ran. `other_version`: another one answers behind the same name now, and `was` is what its maker calls the one of the tests. */
      again: z.object({ why: z.enum(['no_report', 'other_model', 'other_values', 'other_version', 'levels', 'other']), was: z.string().nullable(), message: z.string().nullable() }).nullable(),
      /** The last ones that somebody started from here. */
      last: LastTests.nullable(),
    })
    .nullable(),
})

const Role = z.object({
  role: z.string(),
  /** It writes texts, so it can have a list, and temperature and top-p. The one that makes vectors for the search cannot. */
  writes: z.boolean(),
  /** This model makes pictures for agents: what one costs at most in US dollars, how it is made, and how many an agent can ask for at once. Null: it does something else. */
  pictures: z.object({ price: z.string(), quality: z.enum(PICTURE_QUALITIES).nullable(), mostAtOnce: z.int() }).nullable(),
  /** The agents of the active releases that work with this role, and their packages. */
  agents: z.number(),
  /** Their ids, up to 200. Two packages can have one of the same name. */
  agentIds: z.array(z.string()),
  packages: z.array(z.string()),
  usedBy: z.array(UsedBy),
  /** What these agents ask for together: the first model needs all of them. */
  labels: z.array(z.string()),
  thinking: z.enum(['off', 'low', 'medium', 'high']),
  /** What the models of this role think before they answer is kept with the run, as personal data of its case. */
  keepsThinking: z.boolean(),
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

const Price = RoleModel.shape.price
const NumbersOfTests = Numbers.extend({ /** Null: nobody has said how many. */ runs: z.number().nullable() })
/** `test`: the last test of this model by this area. `settings`: the area has written it down. `list`: the list that comes with the program. Null: nobody knows it. */
const Known = z.object({ yes: z.boolean(), from: z.enum(['test', 'settings', 'list']) }).nullable()
const ModelToShow = z.object({
  connection: z.string(),
  /** The name that is sent to the vendor. */
  model: z.string(),
  /** The vendor's own name of the model, when `model` is a name that the customer has given to a deployment. */
  knownAs: z.string().nullable(),
  /** For people. Null: the list that comes with the program does not have it. */
  title: z.string().nullable(),
  /** Whether it writes texts, makes vectors for a search, sorts what a search has found, or makes pictures for agents. */
  writes: z.enum(['writes', 'vectors', 'sorts', 'pictures']),
  /** What it costs in a role that says no price of its own. The page of the costs computes with the same one. */
  price: Price,
  /** What one picture costs at most in US dollars. Null: it makes none. */
  perPicture: z.string().nullable(),
  listed: z.object({ input: z.string(), output: z.string() }).nullable(),
  /** Who says what the list has, and when somebody read it. Null: the list that comes with the program, or it does not have the model. */
  source: Source,
  /** Its maker says that it is there for tries, and can go without a word. */
  onlyTries: z.boolean(),
  /** The most tokens that it reads and answers at once. */
  reads: z.number().nullable(),
  answers: z.number().nullable(),
  tools: Known,
  /** Its maker holds an answer to a JSON Schema, or an answer of the test has fitted one. */
  shape: Known,
  pictures: Known,
  /** Its answer comes piece by piece. */
  streams: Known,
  /** The part of the world in which Amazon Bedrock may answer, such as `eu` or `global`. Null: the place of the connection says it. */
  profile: z.string().nullable(),
  /** `isFixed`: false when the vendor only promises it until then. `state`: `soon` in the last 90 days, by the clock of the area. */
  ends: z.object({ day: z.string(), isFixed: z.boolean(), instead: z.string().nullable(), from: z.enum(['settings', 'list']), state: z.enum(['over', 'soon', 'later']) }).nullable(),
  /** The roles that can reach it now. `next`: it steps in. */
  usedIn: z.array(z.object({ role: z.string(), as: z.enum(['first', 'next', 'easy', 'hard', 'decides']), price: Price })),
  before: z.object({ roles: z.array(z.string()), said: z.unknown() }).nullable(),
  /** The rules of the whole organisation keep it from every agent. */
  notAllowed: NotAllowed.nullable(),
  /** The labels that the area asks of every model and that the connection does not have. */
  lacks: z.array(z.string()),
  /** What the area has written down about it, for a change with `PUT …/settings/modelFacts.<key>`. */
  facts: z
    .object({ key: z.string(), value: z.unknown(), isOfFile: z.boolean(), isLocked: z.boolean(), change: z.number().nullable(), waits: z.object({ at: Time, by: ChangedBy }).nullable() })
    .nullable(),
  /** The newest tests of each package together. Null: no test of this area has worked with it. `isPart`: it answered only the easy or the hard requests of them. */
  headline: z.object({ tests: z.number(), right: z.number(), packages: z.number(), isPart: z.boolean() }).nullable(),
  /** What the test reports of the area say about it, the newest first. They name the model, and not its connection. */
  results: z.array(
    z.object({
      package: z.string(),
      title: z.string(),
      /** Null: tests that somebody started from the page, of a version that no release here has. */
      release: z.string().nullable(),
      releaseVersion: z.string(),
      isActive: z.boolean(),
      /** The version that the vendor named. */
      version: z.string().nullable(),
      role: z.string(),
      /** `reserve`: it stepped in for the model of the role. `easy`, `hard`: only such requests went to it. */
      as: z.enum(['role', 'reserve', 'easy', 'hard']),
      at: Time,
      numbers: NumbersOfTests,
      agents: z.array(z.object({ id: z.string(), title: z.string(), numbers: NumbersOfTests })),
    }),
  ),
})

function shownLast({ askedBy, askedAt, testedVersion, testedDigest: _, testsRight, version: __, ...last }: LastTestsOfRole, names: ReadonlyMap<string, string>): z.input<typeof LastTests> {
  return { ...last, by: { id: askedBy, name: names.get(askedBy) ?? null }, at: askedAt, version: testedVersion, right: testsRight }
}

/** What the test asks is the same for all: only what says which model it is, and how it works. */
const Tested = modelChoice.pick({ connection: true, model: true, knownAs: true, prices: true, contextTokens: true, maxOutputTokens: true, thinking: true, temperature: true, topP: true, sees: true })

const TestAnswer = z.object({
  /** `running`: it is not over yet. The list says how it ended. */
  state: z.enum(['over', 'running']),
  test: Test.nullable(),
})
/** Why tests were not started, for people. */
const NOT_STARTED: Record<string, string> = {
  none: 'The settings of this Runtime name no Studio. Run the tests with "nexgile-agents test", and put the report into a release.',
  not_taken: 'The settings of this Runtime take no tests from Studio. Its administrator can add "tests" to "studio.orders".',
  not_connected: 'This Runtime is not connected with Studio. Its administrator pairs it.',
  tests_running: 'The tests of this package run already.',
  package_unknown: 'No project in Studio has this package.',
  no_place: 'The tests cannot run in this area for tests.',
  studio_too_old: 'This Studio cannot start tests for a Runtime yet.',
  studio_off: 'Studio does not start tests for a Runtime now.',
  studio_away: 'Studio did not answer. Try again in a moment.',
}
/** A model on this machine is read from its files first. */
const LONGEST_SEARCH_MS = 120_000
const LONGEST_PICTURE_MS = 240_000
/** What a model of a search says when it is only away for now. */
const AWAY: ReadonlySet<string> = new Set<VectorProblemCode>(['away', 'too_many', 'stopped'])

const shownTest = ({ problem, at, ms, version, costUsd, byId, lines }: ModelTestRow, names: ReadonlyMap<string, string>): z.input<typeof Test> => ({
  problem, at, ms, version, costUsd, by: byId === null ? null : { id: byId, name: names.get(byId) ?? null }, lines: shownLines(lines),
})
const shownLines = (lines: ModelTestRow['lines']): Array<z.input<typeof ModelLine>> =>
  MODEL_QUESTIONS.flatMap((question) => (Object.hasOwn(lines, question) ? [{ question, ...lines[question]!, at: new Date(lines[question]!.at) }] : []))

function rulesHere({ organizationRules }: Runtime) {
  const { labels = [], notFrom = [], notIn = [] } = organizationRules.held?.models ?? {}
  return labels.length + notFrom.length + notIn.length === 0 ? null : { labels, notFrom, notIn }
}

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
      /** What the rules of the organisation ask of every connection (BLD-1): a label that the settings file gives it, and to whom and to where no text goes. Null: they say nothing about that. */
      rules: z.object({ labels: z.array(z.string()), notFrom: z.array(z.enum(MAKERS_OF_RULES)), notIn: z.array(z.enum(DATA_PLACES)) }).nullable(),
      roles: z.array(Role),
      /** The list of prices that comes with this version of the program: the day on which it was published. */
      priceList: z.object({ version: z.string(), day: z.string() }),
      /** Whether tests can be started from here (`models.run_tests`), and in which areas for tests by this person. `none`: the settings name no Studio. `not_taken`: they take no tests from it. */
      tests: z.object({ studio: z.enum(['on', 'none', 'not_taken', 'not_connected']), places: z.array(z.object({ id: z.string(), name: z.string() })) }),
    }),
    async handle({ runtime, area, caller }) {
      // another copy of the Runtime may have made a change a moment ago
      await Promise.all([runtime.organizationRules.look(), runtime.areaSettings.look()])
      const [{ roles, connections, newOnes, ...found }, studio] = [await rolesOfArea(runtime, area), await studioForTests(runtime)]
      const names = await namesIn(runtime, area, [...new Set([...newOnes.map(({ by }) => by), ...connections.flatMap(({ change, waits }) => [change?.by ?? [], waits?.by ?? []].flat()), ...roles.flatMap(({ models, levels, setting, usedBy }) => [...usedBy.flatMap(({ tests }) => tests?.last?.askedBy ?? []), ...[...models, ...(levels ? [levels.easy, levels.hard, levels.decides] : [])].flatMap((one) => [one?.test?.byId ?? [], one?.price?.changed?.by ?? []].flat()), setting?.change?.by ?? [], setting?.waits?.by ?? []].flat())])])
      const said = <T extends { by: string }>(one: T | null | undefined) => (one ? { ...one, by: { id: one.by, name: names.get(one.by) ?? null } } : null)
      const shownModel = <T extends Pick<ModelOfRole, 'test' | 'price' | 'notFor'>>({ test, price, notFor, ...model }: T) => ({ ...model, price: price && { ...price, changed: said(price.changed) }, test: test && shownTest(test, names), notFor: notFor.slice(0, MOST_NOT_FOR), moreNotFor: notFor.length > MOST_NOT_FOR })
      return {
        ...found,
        connections: connections.map(({ change, waits, tested, ...one }) => ({ ...one, tested: tested.map((test) => ({ ...test, lines: shownLines(test.lines) })), change: said(change), waits: said(waits) })),
        newOnes: newOnes.map((one) => said(one)!),
        rules: rulesHere(runtime),
        tests: { studio, places: placesFor(runtime, caller) },
        priceList: PRICE_LIST,
        roles: roles.map(({ models, levels, setting, usedBy, ...role }) => ({
          ...role,
          usedBy: usedBy.map(({ agents, tests, ...one }) => ({ ...one, agents: agents.slice(0, MOST_NOT_FOR), moreAgents: agents.length > MOST_NOT_FOR, tests: tests && { ...tests, last: tests.last && shownLast(tests.last, names) } })),
          setting: setting && { ...setting, change: said(setting.change), waits: said(setting.waits) },
          models: models.map(shownModel),
          levels: levels && { ...levels, easy: shownModel(levels.easy), hard: levels.hard && shownModel(levels.hard), decides: levels.decides && shownModel(levels.decides) },
        })),
      }
    },
  }),
  route({
    id: 'models.places_to_try',
    method: 'GET',
    path: '/api/v1/areas/:area/models/try',
    feature: 'models',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'Where somebody can talk in Studio with an agent through other models: the areas for tests in which they have a role, with the models that have a role there. `whyNot`: the Runtime has no Studio, takes no tries from it, or is not connected.',
    answer: z.object({
      studio: z.object({ address: z.string(), /** What Studio calls this Runtime. */ runtime: z.string() }).nullable(),
      whyNot: z.enum(['none', 'not_taken', 'not_connected']).nullable(),
      areas: z.array(z.object({
        id: z.string(), name: z.string(), canAdd: z.boolean(), connections: z.array(z.string()),
        /** The first model of each role. */
        models: z.array(z.object({ role: z.string(), connection: z.string(), model: z.string() })),
      })),
    }),
    handle: ({ runtime, caller }) => placesToTry(runtime, caller),
  }),
  route({
    id: 'models.catalogue',
    method: 'GET',
    path: '/api/v1/areas/:area/models/catalogue',
    feature: 'models',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'Every model that the connections of the area lead to, for whoever chooses one: its price, its sizes, what it can, when it ends, which roles have it, and what the test reports of the area say about it. Those in use come first. Never a key.',
    answer: z.object({
      timeZone: z.string(),
      /** Today in the area. */
      today: z.string(),
      /** The settings file lets this area write down what it knows about a model. */
      canChange: z.boolean(),
      connections: z.array(z.object({ name: z.string(), kind: z.string(), labels: z.array(z.string()), /** The host, or the region at a cloud. Null: it runs on this machine. */ at: z.string().nullable() })),
      /** The agents of the active releases, and what the model of each one has to have. */
      agents: z.array(z.object({ package: z.string(), packageTitle: z.string(), id: z.string(), title: z.string(), role: z.string(), labels: z.array(z.string()), tools: z.boolean(), talks: z.boolean() })),
      /** How many releases of the area have a test report that was read for this. */
      reports: z.number(),
      models: z.array(ModelToShow),
      /** So many more there are than `models` has. */
      more: z.number(),
      /** The days on which the list of the models was made, and on which somebody read when they end. */
      list: z.object({ version: z.string(), day: z.string(), endsRead: z.string() }),
    }),
    async handle({ runtime, area }) {
      // another copy of the Runtime may have made a change a moment ago
      await Promise.all([runtime.organizationRules.look(), runtime.areaSettings.look()])
      const { models, ...found } = await catalogueOf(runtime, area)
      const names = await namesIn(runtime, area, models.flatMap(({ price, usedIn, facts }) => [price?.changed?.by ?? [], ...usedIn.map((one) => one.price?.changed?.by ?? []), facts?.waits?.by ?? []].flat()))
      const by = (id: string) => ({ id, name: names.get(id) ?? null })
      const priced = (price: PriceNow | null) => price && { ...price, changed: price.changed && { at: price.changed.at, by: by(price.changed.by) } }
      const shown = ({ price, usedIn, facts, results, ...model }: ModelToChoose): z.input<typeof ModelToShow> => ({
        ...model, price: priced(price), usedIn: usedIn.map((one) => ({ ...one, price: priced(one.price) })),
        facts: facts && { ...facts, waits: facts.waits && { at: facts.waits.at, by: by(facts.waits.by) } },
        results: results.map((one) => ({ ...one, at: new Date(one.at) })),
      })
      return { ...found, models: models.map(shown), list: { ...PRICE_LIST, endsRead: END_OF_LIFE.day } }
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
    id: 'models.run_tests',
    method: 'POST',
    path: '/api/v1/areas/:area/models/release-tests',
    feature: 'models',
    who: { kind: 'roles', roles: ['operator', 'administrator'] },
    summary: 'Starts the tests of a package again, with the models that this area has now: Studio orders them for the newest version of its project, they run in the area for tests `place` of this Runtime, and the report goes to Studio. Nothing here changes by itself: a release with the new report does.',
    body: z.strictObject({
      package: z.string().min(1).max(100),
      /** An area for tests in which the person is an operator or an administrator. */
      place: z.string().min(1).max(100),
    }),
    status: 201,
    errors: ['conflict'],
    answer: LastTests.pick({ id: true, state: true, by: true, at: true, place: true }),
    async handle({ runtime, area, caller, body }) {
      const { id: by, kind } = actorOf(caller)
      const active = (await runtime.releases.activeReleases(area)).find(({ pkg }) => pkg.manifest.name === body.package)
      if (!active) throw new HttpError('not_found', 'No release of this package is active in this area.')
      if (runtime.settings.areas.find(({ id }) => id === area)?.forTests) throw new HttpError('conflict', 'This is an area for tests. Its releases need no test report.', { reason: 'for_tests' })
      if (!placesFor(runtime, caller).some(({ id }) => id === body.place)) {
        throw new HttpError('bad_request', 'The tests cannot run there.', { fields: [{ field: 'place', message: 'is no area for tests in which you are an operator or an administrator' }] })
      }
      const studio = await studioForTests(runtime)
      const { name, version } = active.pkg.manifest
      const asked = studio === 'on' ? await runtime.wantedTests.ask(area, { release: { package: name, version, digest: active.digest }, place: body.place, by }) : { kind: 'refused' as const, why: studio, message: null }
      if (asked.kind === 'refused') {
        const { why, message } = asked
        runtime.log.info('tests_not_started', { area, package: name, why })
        // also when Studio is away: a page that hears `unavailable` believes that this Runtime is
        throw new HttpError('conflict', message ?? (Object.hasOwn(NOT_STARTED, why) ? NOT_STARTED[why]! : `Studio did not start the tests: ${why}.`), { reason: why })
      }
      runtime.log.info('tests_asked', { area, package: name, tests: asked.asked.id, place: body.place, by, kind })
      const { id, state, askedAt, place } = asked.asked
      return { id, state, at: askedAt, place, by: { id: by, name: (await namesIn(runtime, area, [by])).get(by) ?? null } }
    },
  }),
  route({
    id: 'models.test_search',
    method: 'POST',
    path: '/api/v1/areas/:area/models/roles/:role/test',
    feature: 'models',
    who: { kind: 'roles', roles: ['operator', 'administrator'] },
    summary: 'Tests the model of a search as the settings of the area name it: the one that makes vectors with a question and its answer in another language, the one that sorts with this answer and a text about something else. The one that makes pictures for agents is asked for one of a parcel, which costs as much as every other. No word of a document is in it.',
    params: z.object({ role: z.enum([EMBEDDING_ROLE, SORTING_ROLE, PICTURE_ROLE]) }),
    answer: TestAnswer,
    async handle({ runtime, area, caller, params: { role } }) {
      await runtime.areaSettings.look()
      const chosen = runtime.areaSettings.of(area, 'models')[role]
      if (!chosen) throw new HttpError('not_found', `The settings of this area name no model for the role "${role}".`)
      const { id } = actorOf(caller)
      runtime.log.info('model_test_asked', { area, connection: chosen.connection, model: chosen.model, by: id })
      const { models } = runtime.search
      const as = testedAs(role, chosen)
      if (as === 'writes') throw new HttpError('bad_request', `The model of the role "${role}" writes texts here, because it has no "pictures" in the settings. Test it as one of those.`)
      return endOf(runtime, area, chosen, as, () =>
        runtime.modelTests.testWith(area, chosen, { by: id, as }, async () => {
          if (as === 'pictures') {
            const { problem, line, costUsd } = await tryPictures(runtime.pictureModels, { areaId: area, releaseDigest: '' }, AbortSignal.timeout(LONGEST_PICTURE_MS))
            return { problem: problem && { code: problem.code, message: problem.message }, passes: problem?.passes === true, ms: line.ms ?? 0, version: null, leftOut: [], costUsd, lines: { [as]: line } }
          }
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
    runtime.log.warn('model_not_tested', { area, connection: chosen.connection, model: chosen.model, ...errorWords(error) })
    throw new HttpError('unavailable', 'The test could not be done now. Try again in a moment.', { reason: 'not_now' })
  })
  const { promise: isLong, resolve } = Promise.withResolvers<'running'>()
  const timer = setTimeout(() => resolve('running'), WAITS_MS)
  const test = await Promise.race([work, isLong]).finally(() => clearTimeout(timer))
  if (test === 'running' || test === null) return { state: 'running', test: null }
  return { state: 'over', test: shownTest(test, await namesIn(runtime, area, test.byId === null ? [] : [test.byId])) }
}
