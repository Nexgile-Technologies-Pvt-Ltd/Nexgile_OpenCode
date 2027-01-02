/**
 * Calls the models of the customer's own connections (RTM-5). One call is one answer: which connection and model it is
 * stands in the settings of the area, the key is read for each call, and the cost is counted from what the vendor says.
 *
 * What may pass (no connection, 429, 5xx) is repeated a few times within seconds. After that the reserve model answers,
 * if the release has passed its tests with it. A role with a list of models does not wait so long: the next one steps in
 * (`in-turn.ts`). A longer wait is not done here: the step that asked is durable and can wait for hours, this process cannot.
 */
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import type { ReportValues } from '@nexgile/agent-spec/test-report'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import type { ClassDesk } from '../classes/index.ts'
import { AtOnce, pause } from '../clock/index.ts'
import type { Clock, Decimal, LeftOutValue, ModelAnswer, ModelClient, ModelFailure, ModelRequest, ModelTry, ModelUsage, ModelWatch, OfTexts, PassedOverReason, Stops, TellsOfLine } from '../contracts/index.ts'
import { asSentence, whyBroken } from '../http/broken.ts'
import type { Network } from '../http/index.ts'
import { numberThere, saidNumberThere } from '../http/number-there.ts'
import { azureTokens, type AzureTokens } from './azure.ts'
import { alwaysThinks } from './by-maker.ts'
import { chancesOf } from './chances.ts'
import { type Chosen, nameOf, type NextChosen, placeOf, seesPictures } from './chosen.ts'
import { compare, highest, sum } from './decimal.ts'
import { billedOf, isCutPaid, mayBeBilled } from './billed.ts'
import type { CountsCalls } from './by-account.ts'
import { failureOf, MAY_PASS, retryAfterIn, retryAfterOf, sentenceFor, withAnswer } from './failures.ts'
import { googleAccess, GoogleAccessProblem, type GoogleAccess } from './google-access.ts'
import { beginningOf, leastInputTokens, mostInputTokens, mostOutputTokens, pictureTokensOf } from './highest-use.ts'
import { type AboutCall, aboutCall, askInTurn, type AwayOfList, reasonOf, refusalOf, saysNothing } from './in-turn.ts'
import { KeyProblem, vendorCall, type VendorCall } from './kinds.ts'
import { takesBreakpoints, withMarks } from './kept.ts'
import { fromPi, sentPictures, toPi } from './messages.ts'
import { listedModel, type ListedModel } from './price-list.ts'
import { CallWatch, RequestWatch } from './measure.ts'
import { costOf, costOfMore, highestCostOf, inProportion, type ModelPrices, savedOf, thinkingCostOf } from './prices.ts'
import { leadsElsewhere } from './repair.ts'
import { type MyTurn, Pace, type Turn } from './pace.ts'
import { withoutPictures, withoutQuestion } from './repeated.ts'
import { SecretMissing, type SecretSource } from '../secrets/local.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import { withoutMasked, withoutSecrets } from '../secrets/without.ts'
import { type ConnectionSettings, labelsInWords, lacksLabels, makerFor, newWay, ownPrices, type ModelChoice, type ModelSettings, reportValuesOf, SLOW_AFTER_SECONDS } from './settings.ts'
import { digestOfTest } from './test-of.ts'
import { knownLeftOut, leftOutOf, type ModelValues, refusedValue, valuesOf, without } from './values.ts'
import { type ModelStates, statesInMemory } from './states.ts'
import type { ModelVersions } from './versions.ts'

/** Something that a person has to repair. The same one is told at most once an hour. */
export interface ModelNotice {
  areaId: string
  code: 'model_gone' | 'not_allowed' | 'not_set_up' | 'no_price' | 'away' | 'takes_turns' | 'not_tested' | 'not_for_agent' | 'no_pictures'
  /** The connection and the model, or the role that has none. */
  about: { connection: string; model: string } | { role: string }
  message: string
}

/** Whether a release has passed its tests with a model that is to do the work of a role. */
export interface ReserveQuestion {
  areaId: string
  releaseDigest: string
  role: string
  connection: string
  model: string
  values: ReportValues
  /** It stands in the list of the role, and has passed a test of its own. */
  isInList: boolean
}

/** Whether a release has shown with its tests that a role with levels answers as well as its model alone. */
export interface LevelsQuestion {
  areaId: string
  releaseDigest: string
  role: string
  /** What the area has for the role now, with the levels. */
  choice: ModelChoice
}

export interface ModelClientParts {
  /** Read for each call, so that changed settings hold for the next one, or for the next run: `request` says for which one it is. */
  settings(request: Pick<ModelRequest, 'areaId' | 'runId'>): ModelSettings | Promise<ModelSettings>
  secrets: SecretSource
  network: Network
  /** As in `ModelClient`. Without it, a run always has what `settings` say now. */
  takeRepair?: ModelClient['takeRepair']
  /** Why this release may not use this model, whatever the settings say, or null. `names`: what the settings call it, and the model that it is. */
  refuses?(request: Pick<ModelRequest, 'areaId' | 'releaseDigest'>, names: readonly string[]): Promise<string | null>
  /** Has this release passed its tests with this model in the place of the one that the role has (EVL-3)? */
  reserveTested(question: ReserveQuestion): Promise<boolean>
  /** Has this release proved that its answers stay as good when its requests go to the models of the levels of this role (MDL-3)? Without it: no. */
  levelsTested?(question: LevelsQuestion): Promise<boolean>
  /** Why nothing may be sent to this model at all, whatever the area says: the rules of the organisation (SAF-1). Null: they allow it. */
  whyNot?(names: { model: string; knownAs?: string | undefined }, connection: ConnectionSettings, at: { areaId: string; name: string }): string | null
  /** What a class of information, such as PROTECTED, says about the model that may read a text of it (GRD-3). Without it, no text has a class. */
  classes?: Pick<ClassDesk, 'isOn' | 'whyNoModel'>
  /** What all copies of the program know of the models that do not answer. Without it, no model of a list has a test, and so none steps in. */
  states?: ModelStates
  /** Hears of each answer which model the maker says has given it. Without it, nobody notices that another one stands behind the same name. */
  versions?: ModelVersions
  stops: Stops
  tell(notice: ModelNotice): Promise<void>
  /** This model answers in this role: what the operators were told of it by these codes is over. */
  isOver?(areaId: string, notices: ReadonlyArray<Pick<ModelNotice, 'code' | 'about'>>): Promise<void>
  clock: Clock
  google?: GoogleAccess
  azure?: AzureTokens
  /** Whether the area has the part `models`, with which some ways to a model came. Without it, every area has it. */
  hasNewWays?(areaId: string): boolean
  /** Whether each call of this area says how long it took and what the model thought (SEE-1). Without it: no. */
  measures?(areaId: string): boolean
  /** An administrator has saved this connection on a page, where its address was looked at. So it leads there alone, and to no other one that a server names. */
  staysAtItsAddress?(areaId: string, connection: string): boolean
  /** Each question that its maker counts, for whoever compares the two (`by-account.ts`). */
  counts?: CountsCalls
  /** The check of a connection listens to each question that goes out, to hold what the vendor says of it beside what is made of it here. */
  hears?(): HeardAnswer
  /** So long a question stands in the line of its maker at the most. */
  inLineMs?: number
  /** Between 0 and 1. Only a test gives another one. */
  random?(): number
}
/** Of one question: each piece as the vendor sent it, and then its status. A question that was broken off has none. */
export interface HeardAnswer {
  piece(piece: unknown): void
  ends(status: number | null): void
}

/**
 * Bun has at most so many requests on their way at once, in the whole program (256, and 2,048 in the image of the Runtime), and the others wait in one line without a word. A flood of questions to a slow model would hold up everything that
 * the program asks outside: the systems of every area, its storage and its sign-in. So some are left for those, and the questions wait here, where each of those for whom they are has its turns. A tenth is for whoever has hardly any on its way.
 */
const MOST_REQUESTS = Number(process.env.BUN_CONFIG_MAX_HTTP_REQUESTS) || 256
/** More at once would not be quicker: one program reads the answers of all of them. */
export const MOST_QUESTIONS = Math.min(400, Math.max(1, MOST_REQUESTS - 56))
const FOR_A_FEW = Math.floor(MOST_QUESTIONS / 10)
const onTheirWay = new AtOnce(MOST_QUESTIONS - FOR_A_FEW, { most: FOR_A_FEW, each: 5 })

const MOST_TRIES = 3
/** The wait before the second and the third try, when the vendor does not say how long. */
const WAITS_MS = [1_000, 4_000]
/** A vendor that asks for a longer wait is not asked again here. */
const LONGEST_WAIT_MS = 20_000
/** So long a question stands in the line here at the most, until the maker takes it. Who would wait longer comes back later. */
const IN_LINE_MS = 20_000
/** So long for the test of a model: somebody looks at it, and a question that gets no turn says nothing about the model. */
export const IN_LINE_OF_A_TEST_MS = 6_000
/** So long for the check of a connection: it asks until the maker takes no more, and then finds out whether each question has its answer in the end, as at work. */
export const IN_LINE_OF_A_CHECK_MS = 120_000
/** So long, where another model can answer. */
const IN_LINE_BEFORE_ANOTHER_MS = 5_000
/** One question that is refused so often, while the maker takes those of others, is too much for the account by itself. */
const MOST_REFUSED = 6
const SAME_NOTICE_MS = 60 * 60_000
/** A model that answers is said so once in this time, because another copy of the program can have found it away. */
const SAID_WELL_MS = 60_000
/** So long a model gets no pictures after its vendor has refused a request with some and taken it without them. */
const BLIND_MS = 60 * 60_000
/** So often a vendor may fall over the question how likely the words of its model were. Then the question is left out until the program begins again. */
const ASKED_FOR_CHANCES = 3
/** A model that has not answered for so long is told. A shorter time passes by itself before anybody has read of it. */
const AWAY_MS = 5 * 60_000
/** Of an answer, at least so much is read, and more for a model that may write more: a vendor sends some hundred bytes around each token. */
const LEAST_ANSWER_BYTES = 10_000_000
const BYTES_FOR_A_TOKEN = 1_000
/** Of the words themselves: real texts have three to four, also in Arabic and Chinese. */
const BYTES_OF_A_TOKEN = 3

/** No model reads or writes so many tokens in one call. A vendor, or a program in front of it, that says so has not counted. */
const MOST_COUNTED = 100_000_000
const isCount = (tokens: unknown): boolean => Number.isInteger(tokens) && (tokens as number) >= 0 && (tokens as number) <= MOST_COUNTED

/** Pi writes the piece of an answer that it could not read behind its sentence. Those are words of the model, and so of the case. */
const withoutPiece = (message: string): string => message.replace(/^(Could not parse Anthropic SSE event .*?); data=.*$/s, '$1')

const NOTHING_USED: ModelUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }

type Failed = Extract<ModelAnswer, { kind: 'failed' }>

/** Waits for a turn at one model, for `mostMs` at the most. */
type Line = (pace: Pace, mostMs: number) => Promise<Turn>

interface Asking {
  signal?: AbortSignal | undefined
  /** Somebody who reads the words when they come. */
  reader?: ModelWatch | undefined
  /** In seconds: a model that has not begun by then is given up. */
  slowAfter?: number | undefined
  /** Its turn at a maker that takes only so many questions in a minute. */
  mine?: MyTurn
  /** It gets the texts alone. */
  isBlind?: boolean
  /** Its vendor is asked how likely each word of `ModelRequest.chances` was. */
  withChances?: boolean
}

/** The model of a level, with the values of the role. Nothing steps in for it: when it does not answer, whoever asked goes back to the role itself. */
export function ofLevel({ thinking, temperature, topP, keepsThinking, agentsMaySet, levels }: ModelChoice, level: NonNullable<ModelRequest['level']>): ModelChoice | null {
  const one = level === 'decides' ? (levels?.decides ?? levels?.easy) : levels?.[level]
  return one ? { ...one, thinking, temperature, topP, keepsThinking, agentsMaySet } : null
}
const withoutLevel = ({ level: _, ...request }: ModelRequest): ModelRequest => request

/** What a model costs: what the settings say, and else the list that comes with the program. */
export async function pricesFor(connection: ConnectionSettings, choice: ModelChoice): Promise<{ listed: ListedModel | null; prices: ModelPrices | null }> {
  // the model on this machine writes nothing, and nobody sends a bill for it
  if (connection.kind === 'on-this-machine') return { listed: null, prices: null }
  const listed = await listedModel(connection, choice.knownAs ?? choice.model, choice.model)
  return { listed, prices: ownPrices(choice) ?? listed?.prices ?? null }
}

export function createModelClient(parts: ModelClientParts): ModelClient {
  const google = parts.google ?? googleAccess({ fetch: parts.network.fetch, clock: parts.clock })
  const azure = parts.azure ?? azureTokens({ fetch: parts.network.fetch, own: parts.secrets, now: () => parts.clock.now() })
  const random = parts.random ?? Math.random
  const general = new Map<string, number>()
  /** What each account takes of each model in a minute, as far as somebody had to find out. */
  const paces = new Map<string, Pace>()
  /** The models whose last calls all failed with something that may pass: since when, and who heard of it. */
  const away = new Map<string, { since: Date; told: Map<string, number> }>()
  const lastAnswers = new Map<string, Date>()
  const states = parts.states ?? statesInMemory()
  /** When a good answer of a model was last said to `states`, for each area. */
  const saidWell = new Map<string, number>()
  /** The values that a vendor has said its model does not take, until the program begins again. */
  const refused = new Map<string, ReadonlySet<LeftOutValue>>()
  /** How often a vendor did not say how likely the words of its model were, and answered without that. */
  const noChances = new Map<string, number>()
  /** The models whose vendor has refused pictures, and when. */
  const blind = new Map<string, Date>()
  /** The requests that went out with their pictures. */
  const shown = new WeakSet<ModelRequest>()

  return { highestCost, takesPictures, call, hasModel, levelsFor, comesBackIn, ...(parts.takeRepair && { takeRepair: parts.takeRepair }) }

  async function hasModel(about: Parameters<NonNullable<ModelClient['hasModel']>>[0]): Promise<boolean> {
    return (await chosenFor({ ...about, releaseDigest: '', instructions: '', messages: [], tools: [], maxOutputTokens: 1 }, about.role)) !== null
  }

  async function levelsFor({ agentId, ...about }: Parameters<NonNullable<ModelClient['levelsFor']>>[0]): Promise<{ hasHard: boolean; sureFrom: number } | null> {
    const request: ModelRequest = { ...about, instructions: '', messages: [], tools: [], maxOutputTokens: 1 }
    const main = await chosenFor(request, request.role)
    const levels = main?.choice.levels
    if (!main || !levels?.on || levels.notFor?.includes(agentId)) return null
    for (const level of ['easy', 'hard', 'decides'] as const) {
      if (level === 'hard' && !levels.hard) continue
      const one = await chosenFor({ ...request, level }, request.role)
      // without a price of both, nobody can say what the other one saves
      if (!one || !one.prices || !main.prices || (await whyNotFor(request, one)) !== null) return null
    }
    const isTested = (await parts.levelsTested?.({ areaId: request.areaId, releaseDigest: request.releaseDigest, role: request.role, choice: main.choice })) ?? false
    return isTested ? { hasHard: levels.hard !== undefined, sureFrom: levels.sureFrom } : null
  }

  /** Why this model gets no word of this request, or null. */
  function whyNever({ connectionId, connection, choice }: Chosen, { areaId, labels }: Pick<ModelRequest, 'areaId' | 'labels'>): string | null {
    const lacks = lacksLabels(connection, labels)
    if (lacks.length > 0) return `It lacks ${labelsInWords(lacks)}, which the agent asks for. Give this agent a role of its own, whose models have all of its labels.`
    const why = parts.whyNot?.(choice, connection, { areaId, name: connectionId }) ?? null
    return why === null ? null : `${why} Choose another model for this area. What waits goes on with it.`
  }

  function sees(chosen: Chosen): boolean {
    const since = blind.get(keyOf(chosen))
    return seesPictures(chosen.choice, chosen.listed) && (since === undefined || parts.clock.now().getTime() - since.getTime() >= BLIND_MS)
  }

  async function takesPictures(about: Pick<ModelRequest, 'areaId' | 'runId' | 'textsOf' | 'ofClass' | 'role' | 'labels'>): Promise<number | null> {
    const request: ModelRequest = { ...about, releaseDigest: '', instructions: '', messages: [], tools: [], maxOutputTokens: 1 }
    const main = await chosenFor(request, request.role)
    if (!main) return null
    const others = main.choice.next ? await nextOf(request, main) : request.role === 'main' ? [await chosenFor(request, 'reserve')] : []
    const seeing: Chosen[] = []
    for (const one of [main, ...others]) if (one !== null && sees(one) && whyNever(one, request) === null && (await whyNoClass(request, one)) === null) seeing.push(one)
    return seeing.length === 0 ? null : Math.max(...seeing.map(({ choice }) => pictureTokensOf(choice)))
  }

  async function highestCost(request: ModelRequest): ReturnType<ModelClient['highestCost']> {
    const main = await chosenFor(request, request.role)
    if (!main || (await whyNotFor(request, main)) !== null) return { kind: 'cost', usd: '0' }
    const model = nameOf(main, null)
    if (!main.prices) {
      const about = placeOf(main)
      // each agent has a limit for its money, so none can ask this model
      await tell({ areaId: request.areaId, code: 'no_price', about, message: `The settings name no price for the model "${about.model}" of the connection "${about.connection}", so no agent with a limit for its money may ask it. For a model that costs nothing it is "0".` })
      return { kind: 'price_unknown', model }
    }
    const next = await nextOf(request, main)
    if (next.length > 0) {
      const known = await states.of(request.areaId)
      const may: NextChosen[] = []
      for (const one of next) if ((await whyNot(request, main, one, known.tested)) === null) may.push(one)
      // the one that costs the most, and beside it the most that one can cost that was left after it began to work
      const [most, second] = [main, ...may].map(one => highestCostOf(one.prices!, mostOf(request, one))).toSorted((a, b) => compare(b, a))
      return { kind: 'cost', usd: most!, model, ...(second !== undefined && { usdOfTwo: sum([most!, second]) }) }
    }
    const reserve = await reserveFor(request, main)
    const costs = [main, ...(reserve ? [reserve] : [])].map(one => highestCostOf(one.prices!, mostOf(request, one)))
    return { kind: 'cost', usd: highest(costs), model }
  }

  async function call(request: ModelRequest, signal?: AbortSignal, reader?: ModelWatch, inLine?: TellsOfLine): Promise<ModelAnswer> {
    const watch = parts.measures?.(request.areaId) ? new CallWatch(parts.clock.now()) : null
    const answer = await answerTo(request, signal, reader, inLine)
    const measured = watch?.ends(answer.measured, answer.tries)
    const normalUsd = request.level === undefined ? undefined : await normalCostOf(request, answer)
    return { ...answer, ...(measured && { measured }), ...(normalUsd !== undefined && { normalUsd }), ...(shown.has(request) && { hadPictures: true as const }) }
  }

  /** What the model of the role takes for the tokens that the one of a level has used. */
  async function normalCostOf(request: ModelRequest, { usage, costUsd }: ModelAnswer): Promise<Decimal | null> {
    if (request.level === 'decides' || usage === null) return '0'
    const prices = costUsd === null ? null : ((await chosenFor(withoutLevel(request), request.role))?.prices ?? null)
    return prices && costOf(prices, usage, parts.clock.now())
  }

  async function answerTo(request: ModelRequest, signal?: AbortSignal, reader?: ModelWatch, inLine?: TellsOfLine): Promise<ModelAnswer> {
    if (!request.tellsWhenCut) signal?.throwIfAborted()
    const main = await chosenFor(request, request.role)
    if (!main) {
      const message = await whyNone(request)
      await tell({ areaId: request.areaId, code: 'not_set_up', about: { role: request.role }, message })
      return { kind: 'failed', code: 'not_set_up', message, retryAfterMs: null, model: null, usage: null, costUsd: '0', tries: [] }
    }
    if (signal?.aborted) return failed('canceled', main, '', [])
    const never = await whyNotFor(request, main)
    if (never !== null) {
      const answer = failed('not_for_agent', main, never, [])
      await tell({ areaId: request.areaId, code: 'not_for_agent', about: placeOf(main), message: answer.message })
      return answer
    }
    const next = await nextOf(request, main)
    const line = lineFor(request, signal, reader, inLine)
    if (next.length > 0) return inTurn(request, main, next, line, signal, reader)
    const tries: ModelTry[] = []
    const first = await withRepeats(request, main, tries, line, signal, reader)
    if (!first.goesOn) return first.answer
    const reserve = await reserveFor(request, main)
    if (!reserve) return first.answer
    const second = await withRepeats(request, reserve, tries, line, signal, reader)
    // Neither answers now: the first one says when to come back, because the next call begins with it again
    return second.goesOn || second.isStopped ? { ...first.answer, tries } : second.answer
  }

  /** The models that step in for `main`, in their order. The values of the role are theirs too. */
  async function nextOf(request: ModelRequest, main: Chosen): Promise<NextChosen[]> {
    const { next = [], thinking, temperature, topP, keepsThinking, agentsMaySet } = main.choice
    if (next.length === 0) return []
    const { connections } = await parts.settings(request)
    const all = await Promise.all(next.map(async ({ when, ...one }) => ({ chosen: await whole(connections, { ...one, thinking, temperature, topP, keepsThinking, agentsMaySet }, request), when })))
    // a run goes on with the models that it began with, and an administrator can have taken a connection away since
    return all.flatMap(({ chosen, when }) => (chosen ? [{ ...chosen, when }] : []))
  }

  /** Why `one` cannot step in for `main` now, or null. Nothing here asks a vendor. */
  async function whyNot(request: ModelRequest, main: Chosen, one: NextChosen, isTested: (digest: string) => boolean): Promise<PassedOverReason | null> {
    if ((await whyNotFor(request, one)) !== null) return 'not_for_agent'
    // An agent with a limit of money has checked a price: a model without one must not answer in its place
    if (main.prices && !one.prices) return 'price_unknown'
    const room = one.choice.contextTokens ?? one.listed?.contextTokens ?? null
    if (room !== null && leastInputTokens(request) > room) return 'too_long'
    if (!isTested(digestOfTest(one.connection, one.choice))) return 'not_tested'
    // what no release asks for, such as a judgement, needs no more than the test of the model itself
    if (request.releaseDigest === '') return null
    return (await isReserveTested(request, one, true)) ? null : 'not_tested'
  }

  function inTurn(request: ModelRequest, main: Chosen, next: readonly NextChosen[], line: Line, signal?: AbortSignal, reader?: ModelWatch): Promise<ModelAnswer> {
    const { areaId, role } = request
    return askInTurn(
      {
        clock: parts.clock,
        stops: parts.stops,
        states,
        ask: (chosen, tries, about, slowAfter, mine) => ask(request, chosen, tries, about, { signal, reader, slowAfter, mine }).finally(mine.ends),
        turn: (chosen, hasOther) => line(paceOf(chosen), hasOther ? 0 : IN_LINE_MS),
        takesSome: (chosen) => paceOf(chosen).takesSome,
        takesNothing,
        inLine: (chosen, ms, tries) => inLine(request, chosen, paceOf(chosen), ms, tries),
        failed,
        endedEarly,
        whyNot: (one, isTested) => whyNot(request, main, one, isTested),
        tellAway: (away, instead) => tellAwayOfList(areaId, away, instead),
        note: (chosen, answer, begun, about) => note(request, chosen, answer, begun, about.forOperators),
        tellNotTested: one => {
          const about = placeOf(one)
          return tell({
            areaId, code: 'not_tested', about,
            message: `The model "${about.model}" of the connection "${about.connection}" stands in the list of the role "${role}" and could have stepped in, but its last test or the tests of a release with it are missing or were not good. Another one was asked. Test it on the page "Models", and run the tests of the package with it.`,
          })
        },
      },
      request, main, next, main.choice.slowAfter ?? SLOW_AFTER_SECONDS, signal, reader?.enough,
    )
  }

  async function tellAwayOfList(areaId: string, away: readonly AwayOfList[], instead: Chosen | null): Promise<void> {
    for (const { place, state } of away) {
      if (parts.clock.now().getTime() - state.since.getTime() < AWAY_MS) continue
      const since = `${state.since.toISOString().slice(0, 16).replace('T', ' ')} UTC`
      const what = { away: 'has not answered', slow: 'has been too slow', limit: 'has taken no more requests' }[state.reason]
      const goesOn = instead && `The model "${placeOf(instead).model}" of the connection "${placeOf(instead).connection}" answers in its place.`
      const message = `The model "${place.model}" of the connection "${place.connection}" ${what} since ${since}. ${goesOn ?? 'What waits for it goes on by itself when it answers again.'} ${state.message}`
      await tell({ areaId, code: 'away', about: place, message }, general, state.since.toISOString())
    }
  }

  function paceOf(chosen: Chosen): Pace {
    // two connections of two areas can have the same name, and their accounts are two
    const key = JSON.stringify([chosen.connectionId, chosen.choice.model, chosen.connection])
    const known = paces.get(key)
    if (known) return known
    const pace = new Pace(parts.clock, random)
    paces.set(key, pace)
    return pace
  }

  /** The turns of one question. However often it asks for one, all of its time in the line together is no longer than `mostMs`. */
  function lineFor(request: ModelRequest, signal?: AbortSignal, reader?: ModelWatch, tells?: TellsOfLine): Line {
    let waited = 0
    return async (pace, mostMs) => {
      const since = parts.clock.now().getTime()
      const isWaiting = pace.hasLine
      if (isWaiting) tells?.(true)
      try {
        return await pace.turn(asksOf(request, reader, Math.max(0, mostMs - waited)), oneOf([signal, reader?.enough]))
      } finally {
        if (isWaiting) tells?.(false)
        waited += Math.max(0, parts.clock.now().getTime() - since)
      }
    }
  }

  /** Another question was refused just now, and this one was not sent: its answer would be the same. */
  function takesNothing(chosen: Chosen, { ms, said }: Extract<Turn, { kind: 'shut' }>, tries: ModelTry[]): Failed {
    return { ...failed('rate_limited', chosen, '', tries, null, ms), ...(said.message !== '' && { message: said.message }) }
  }

  /** The maker takes the questions of others meanwhile. */
  async function inLine({ areaId }: ModelRequest, chosen: Chosen, pace: Pace, ms: number, tries: ModelTry[]): Promise<Failed> {
    await tellOfLine(areaId, chosen, pace)
    return { ...failed('rate_limited', chosen, '', tries, null, ms), inLine: true }
  }

  async function tellOfLine(areaId: string, chosen: Chosen, pace: Pace): Promise<void> {
    const state = pace.state()
    if (state === null || parts.clock.now().getTime() - state.since.getTime() < AWAY_MS) return
    const { connection, model } = placeOf(chosen)
    await tell({
      areaId, code: 'takes_turns', about: placeOf(chosen),
      message: `The account of the connection "${connection}" takes about ${state.perMinute} questions in a minute to the model "${model}", and more come. Since ${state.since.toISOString().slice(0, 16).replace('T', ' ')} UTC they wait for their turn, and about ${state.waiting} wait now. Somebody in front of a screen goes first. Nothing is lost, and each one goes on by itself. Ask the vendor for a higher limit when this takes too long.`,
    })
  }

  async function comesBackIn(request: ModelRequest): Promise<number | null> {
    if (paces.size === 0) return null
    const main = await chosenFor(request, request.role)
    if (!main || !paceOf(main).hasLine) return null
    const pace = paceOf(main)
    const ms = pace.comesBackIn(asksOf(request, undefined))
    if (ms === null) return null
    // another model may answer now, and the call finds it out
    if ((await nextOf(request, main)).some(({ when }) => when.includes('limit')) || (await reserveFor(request, main)) !== null) return null
    await tellOfLine(request.areaId, main, pace)
    return ms
  }

  /** `goesOn`: the reserve model may answer in its place. */
  async function withRepeats(request: ModelRequest, chosen: Chosen, tries: ModelTry[], line: Line, signal?: AbortSignal, reader?: ModelWatch): Promise<{ answer: ModelAnswer; goesOn: boolean; isStopped?: true }> {
    const begun = parts.clock.now()
    const isAwayNow = async (answer: Failed, words: string) => {
      await noteAway(request, chosen, begun, words)
      await note(request, chosen, answer, begun, words)
      return { answer, goesOn: true }
    }
    const isCut = () => signal?.aborted === true && request.tellsWhenCut === true
    const pace = paceOf(chosen)
    let refused = 0
    for (let count = 1; ; count++) {
      if (isCut()) return { answer: failed('canceled', chosen, '', tries), goesOn: false }
      if (reader?.enough.aborted) return { answer: endedEarly(chosen, tries), goesOn: false }
      // the reserve model answers sooner than a long line
      const hasReserve = pace.hasLine && request.role === 'main' && (await reserveFor(request, chosen)) !== null
      const turn = await line(pace, hasReserve ? IN_LINE_BEFORE_ANOTHER_MS : (parts.inLineMs ?? IN_LINE_MS))
      if (turn.kind === 'left') {
        if (!isCut()) signal?.throwIfAborted()
        continue
      }
      if (turn.kind === 'waits') return { answer: await inLine(request, chosen, pace, turn.ms, tries), goesOn: true }
      if (turn.kind === 'shut') return isAwayNow(takesNothing(chosen, turn, tries), turn.said.forOperators)
      const { mine } = turn
      try {
        const stop = await parts.stops.covering({ areaId: request.areaId, connection: chosen.connectionId, model: chosen.choice.model })
        // A person who stops a model can say that the reserve goes on
        if (stop) {
          mine.ends()
          return { answer: failed('stopped', chosen, `${stop.by} wrote: ${stop.reason}`, tries), goesOn: stop.allowsReserve, isStopped: true }
        }
      } catch {
        mine.ends()
        return { answer: failed('stopped', chosen, 'Nobody can say now whether it is allowed, so nothing was sent.', tries), goesOn: false, isStopped: true }
      }
      const about = aboutCall()
      const answer = await ask(request, chosen, tries, about, { signal, reader, mine }).finally(mine.ends)
      if (about.isLate) continue
      // that nobody waits any more says nothing about the model
      if (answer.kind === 'failed' && answer.code === 'canceled') return { answer, goesOn: false }
      if (answer.kind === 'answer' || !MAY_PASS.has(answer.code)) {
        away.delete(keyOf(chosen))
        lastAnswers.set(keyOf(chosen), parts.clock.now())
        await note(request, chosen, answer, begun, about.forOperators)
        return { answer, goesOn: false }
      }
      if (answer.code === 'rate_limited') {
        // the next time stands in the line, for all that ask. As long as the maker takes what others ask, this one has its turn too
        if (++refused < (pace.takesSome ? MOST_REFUSED : MOST_TRIES)) continue
        return isAwayNow(answer, about.forOperators)
      }
      // A vendor that takes a question and says nothing costs minutes of the step. Whoever waits longer than here may ask it again
      if (about.isSilent || count >= MOST_TRIES) return isAwayNow(answer, about.forOperators)
      const wait = answer.retryAfterMs ?? WAITS_MS[count - 1]! * (0.75 + random() * 0.5)
      if (wait > LONGEST_WAIT_MS) return isAwayNow(answer, about.forOperators)
      try {
        await pause(parts.clock, wait, reader ? AbortSignal.any([reader.enough, ...(signal ? [signal] : [])]) : signal)
      } catch (error) {
        if (!isCut() && (signal?.aborted || !reader?.enough.aborted)) throw error
      }
    }
  }

  /** One question to one vendor. A value that its model does not take is left out, and the question is asked at once without it. */
  async function ask(request: ModelRequest, chosen: Chosen, tries: ModelTry[], about: AboutCall, asking: Asking): Promise<ModelAnswer> {
    const known = [...knownLeftOut(chosen.connection, chosen.choice, chosen.listed), ...(refused.get(keyOf(chosen)) ?? [])]
    const learned: LeftOutValue[] = []
    const hasPictures = sees(chosen) && request.messages.some(message => sentPictures(message).length > 0)
    let isBlind = !hasPictures
    // a model that thinks has chosen before it writes the word
    let withChances = request.chances !== undefined && !thinks(chosen) && (noChances.get(keyOf(chosen)) ?? 0) < ASKED_FOR_CHANCES
    let refusedChances = 0
    let why = ''
    let { mine } = asking
    for (;;) {
      const leftOut = [...known, ...learned]
      const values = without(chosen.values, leftOut)
      // its time begins with its turn: a question that still stands in the line here says nothing about the vendor
      const end = await onTheirWay.turn(AbortSignal.any([asking.signal, asking.reader?.enough].filter((one) => one !== undefined)))
      // while it stood there, the maker has refused another one
      if (mine?.sends() === false) {
        end()
        about.isLate = true
        return failed('rate_limited', chosen, '', tries)
      }
      const answer = await once(request, chosen, values, tries, about, { ...asking, mine, isBlind, withChances }).finally(end)
      mine = undefined
      if (answer.kind === 'failed' && answer.code === 'rate_limited') asking.mine?.refused(answer.retryAfterMs, { message: answer.message, forOperators: about.forOperators })
      const isRefused = answer.kind === 'failed' && answer.code === 'bad_request'
      const value = isRefused ? refusedValue(about.said, values) : null
      if (value !== null) {
        learned.push(value)
        continue
      }
      // vendors refuse this question with several codes, and some fall over it. The answer matters more
      if (withChances && answer.kind === 'failed' && !about.isSilent && (isRefused || answer.code === 'not_allowed' || answer.code === 'server_error')) {
        withChances = false
        // whoever says no says it again, and whoever falls over it may only have a bad day
        refusedChances = answer.code === 'server_error' ? 1 : ASKED_FOR_CHANCES
        continue
      }
      if (answer.kind === 'answer' && withChances) noChances.delete(keyOf(chosen))
      if (answer.kind === 'answer' && refusedChances > 0) noChances.set(keyOf(chosen), (noChances.get(keyOf(chosen)) ?? 0) + refusedChances)
      // the text of the pages is there too, so the work can go on without the pictures
      if (!isBlind && (isRefused || (answer.kind === 'failed' && answer.code === 'too_long'))) {
        isBlind = true
        // a request that is too long says nothing about the next one
        if (isRefused) why = about.forOperators
        continue
      }
      if (why !== '' && answer.kind === 'answer') {
        blind.set(keyOf(chosen), parts.clock.now())
        const place = placeOf(chosen)
        await tell({ areaId: request.areaId, code: 'no_pictures', about: place, message: `The model "${place.model}" of the connection "${place.connection}" did not take a request with pictures, and took it without them. For an hour it gets the texts alone. When it cannot see, write "sees: false" beside it in the settings. ${why}` })
      }
      // when it says no without the value too, the value was not what it did not like
      if (learned.length > 0 && !isRefused && !(answer.kind === 'failed' && answer.code === 'canceled')) refused.set(keyOf(chosen), new Set([...(refused.get(keyOf(chosen)) ?? []), ...learned]))
      const missing = leftOutOf(chosen.values, leftOut)
      return answer.kind === 'answer' && missing.length > 0 ? { ...answer, leftOut: missing } : answer
    }
  }

  /** One request to one vendor, and how long it took. */
  async function once(request: ModelRequest, chosen: Chosen, values: ModelValues, tries: ModelTry[], about: AboutCall, asking: Asking): Promise<ModelAnswer> {
    const begun = parts.clock.now()
    const watch = parts.measures?.(request.areaId) ? new RequestWatch(begun) : null
    const before = tries.length
    const sent = await send(request, chosen, values, tries, about, asking, begun, watch)
    const { usage, costUsd } = sent
    const { prices } = chosen
    count(request, chosen, begun, usage, costUsd, about.mayBeBilled)
    /** The vendor can have charged less than its list says, and then a part of it was less too. */
    const partOf = (part: Decimal): Decimal => {
      const counted = costOf(prices!, usage!, begun)
      return costUsd === null || costUsd === counted ? part : inProportion(part, counted, costUsd)
    }
    const answer = request.shorterBy === undefined || usage === null ? sent : { ...sent, shorterUsd: prices && partOf(costOfMore(prices, usage, request.shorterBy, begun)) }
    if (watch === null) return answer
    const measured = watch.ends({
      text: answer.kind === 'answer' ? answer.message.text : '',
      thinkingUsd: tokens => (prices && usage ? partOf(thinkingCostOf(prices, usage, tokens, begun)) : null),
      // what was written into a cache costs more, also when the vendor does not say what came out of it
      savedUsd: isTold => (prices && usage && (isTold || usage.cacheRead > 0 || usage.cacheWrite > 0) ? partOf(savedOf(prices, usage, begun)) : null),
      tries: tries.slice(before),
    })
    return { ...answer, measured, ...(chosen.choice.keepsThinking && answer.kind === 'answer' && { keepsThinking: true as const }) }
  }

  function count({ areaId }: ModelRequest, { connectionId, connection, choice: { model } }: Chosen, at: Date, usage: ModelUsage | null, costUsd: Decimal | null, isUnsure = false): void {
    parts.counts?.({ areaId, connection: connectionId, kind: connection.kind, model, at, usage, costUsd, isUnsure })
  }

  async function send(request: ModelRequest, chosen: Chosen, values: ModelValues, tries: ModelTry[], about: AboutCall, { signal, reader, slowAfter, mine, isBlind, withChances }: Asking, begun: Date, watch: RequestWatch | null): Promise<ModelAnswer> {
    const ended = new AbortController()
    const both = AbortSignal.any([ended.signal, ...(signal ? [signal] : []), ...(reader ? [reader.enough] : [])])
    const seen: { status: number | null; retryAfterMs: number | null; /** The call got no answer at all, and why. */ noAnswer: { error: unknown } | null; tooLarge: string | null; /** What the vendor calls this request: its people ask for it. */ number: string | null } = { status: null, retryAfterMs: null, noAnswer: null, tooLarge: null, number: null }
    /** `why`: a sentence that says more than the usual one for this code. */
    const fail = async (code: ModelFailure, said: string, usage: ModelUsage | null = null, repeatsQuestion = false, why: string | null = null): Promise<Failed> => {
      const number = saidNumberThere(seen.number, said)
      const answer = { ...failed(code, chosen, said, tries, usage, seen.retryAfterMs), costUsd: usage === null ? '0' : costNow(usage) }
      answer.message = `${why === null ? answer.message : withAnswer(why, said)}${number}`
      about.forOperators = repeatsQuestion ? `${why ?? sentenceFor(code, placeOf(chosen), '')} Its answer repeats a part of the question, so it is not shown here.${number}` : answer.message
      // a vendor that does not allow this question may allow the next one, without it
      if (code === 'model_gone' || (code === 'not_allowed' && !withChances) || code === 'not_set_up') {
        await tell({ areaId: request.areaId, code, about: placeOf(chosen), message: about.forOperators })
      }
      return answer
    }
    /** What the vendor says that it has charged, and else what its prices make of the tokens. The customer's own price comes before both. */
    const costNow = (usage: ModelUsage): Decimal | null => (billed !== null && chosen.prices?.from !== 'settings' ? billed : chosen.prices ? costOf(chosen.prices, usage, begun) : null)
    let billed: Decimal | null = null
    /** The thinking that its vendor charges beside the output that it names. */
    let beside = 0
    /** Why its maker did not answer, as far as that says whether the question is on the bill. */
    let refusedFor: string | null | undefined
    let isBlocked = false
    const record = (failure: ModelFailure | null) => tries.push({ connection: chosen.connectionId, model: chosen.choice.model, failure })

    const way = parts.hasNewWays?.(request.areaId) === false ? newWay(chosen.connection, chosen.choice.model) : null
    if (way !== null) return fail('not_set_up', `It ${way}, a new part of the models that is off in this area. ${howToTurnOn(['models'])}`)

    let vendor: VendorCall
    try {
      vendor = await vendorCall(chosen.connectionId, chosen.connection, chosen.choice, chosen.listed, {
        secrets: parts.secrets,
        google,
        azure,
        signal: both,
        fetch: async (input, init) => {
          try {
            const stays = parts.staysAtItsAddress?.(request.areaId, chosen.connectionId) === true
            const response = await parts.network.fetch(input, stays ? { ...init, redirect: 'manual' } : init)
            seen.status = response.status
            if (response.ok) mine?.taken()
            seen.retryAfterMs = retryAfterOf(response.headers, parts.clock.now())
            const number = numberThere(response.headers)
            // a server can send back what it got, such as the key
            seen.number = number !== null && [...new Headers(init?.headers).values()].some((sent) => sent.includes(number)) ? null : number
            const most = LEAST_ANSWER_BYTES + mostOf(request, chosen).outputTokens * BYTES_FOR_A_TOKEN
            return cutAfter(response, most, () => (seen.tooLarge = `It has more than ${Math.floor(most / 1_000_000)} MB.`))
          } catch (error) {
            seen.noAnswer = { error }
            throw error
          }
        },
      }, values)
    } catch (error) {
      // nothing was sent
      if (signal?.aborted && request.tellsWhenCut) return failed('canceled', chosen, '', tries)
      signal?.throwIfAborted()
      if (reader?.enough.aborted) return endedEarly(chosen, tries)
      if (error instanceof SecretMissing) return fail('not_set_up', error.message)
      if (error instanceof KeyProblem) return fail('not_allowed', error.message)
      if (error instanceof GoogleAccessProblem) {
        const code = failureOf({ status: error.status, code: null, text: error.status === null ? 'fetch failed' : '', stopReason: null, begun: false })
        record(code)
        return fail(code, error.message)
      }
      if (error instanceof SecretUnreadable) {
        // whoever gives the tokens is away: that passes, as when the vendor itself is
        const isAway = error.code === 'away'
        const code = isAway ? 'server_error' : 'not_allowed'
        const { connection, model } = placeOf(chosen)
        record(code)
        return fail(code, '', null, false, `The model "${model}" of the connection "${connection}" cannot be asked${isAway ? ' now' : ''}: ${error.message}`)
      }
      throw error
    }

    const chances = withChances && request.chances && !vendor.hasNoChances ? chancesOf(request.chances, vendor.model.api, vendor.options) : null
    const counted = { usage: 'none' as 'none' | 'input' | 'all', version: null as string | null }
    let pieces = 0
    let late: 'first' | 'next' | null = null
    let isSent = false
    const heard = parts.hears?.()
    const firstWithin = slowAfter ?? chosen.connection.firstAnswerWithin
    let timer = endAfter('first', firstWithin)
    let answer: AssistantMessage
    try {
      const context = normalizeContext(toPi(request, { ...placeOf(chosen), api: vendor.model.api, provider: vendor.model.provider, sees: !isBlind }))
      if (!isBlind) shown.add(request)
      const options = chances?.options ?? vendor.options
      const stream = vendor.stream(context, {
        ...options,
        // the last thing before the request goes out. The library of a vendor is loaded with its first call, and that is no time of the model
        onPayload: async (payload, model) => {
          const changed = await options.onPayload?.(payload, model)
          // a request whose signal has ended does not go out
          isSent = signal?.aborted !== true
          watch?.sends()
          return withMarks(changed ?? payload, { shared: request.instructions.slice(0, request.shared), breakpoints: takesBreakpoints(chosen.connection, chosen.choice) })
        },
        // Amazon Bedrock has no word for it, and Pi would leave the tools out, which it refuses when the messages speak of them
        ...(request.mayCall === false && request.tools.length > 0 && vendor.model.api !== 'bedrock-converse-stream' && { toolChoice: 'none' as const }),
        maxTokens: tokensToWrite(request, chosen, vendor),
        onResponse: response => {
          seen.status = response.status
          if (response.status >= 200 && response.status < 300) mine?.taken()
        },
        onProviderStreamEvent: piece => {
          pieces++
          vendor.reads?.(piece)
          heard?.piece(piece)
          clearTimeout(timer)
          timer = endAfter('next', chosen.connection.nextPieceWithin)
          chances?.take(piece)
          const facts = vendor.factsOf(piece)
          if (facts.usage !== 'none') counted.usage = facts.usage
          counted.version ??= facts.version
          billed = facts.billed ?? billed
          if (facts.isThinkingApart) beside = facts.thinking!
          if ('refusedFor' in facts) refusedFor = facts.refusedFor
          isBlocked ||= facts.isBlocked === true
          watch?.piece(facts)
        },
      })
      let hasText = false
      if (reader || watch) {
        for await (const piece of stream) {
          if (piece.type !== 'text_delta' || typeof piece.delta !== 'string' || piece.delta === '') continue
          watch?.word(piece.delta)
          if (!reader) continue
          hasText = true
          about.isHeard = true
          reader.text(piece.delta)
        }
      }
      answer = await stream.result()
      watch?.stops(answer.rawStopReason)
      // an area without the part gets the numbers that it always got, but for the makers that are new with it
      if (beside > 0 && (watch !== null || makerFor(chosen.connection) !== null)) answer = { ...answer, usage: { ...answer.usage, output: answer.usage.output + beside } }
      // a server that writes no pieces sends all of it at the end
      if (reader && !hasText && answer.stopReason !== 'aborted' && answer.stopReason !== 'error') for (const part of answer.content) if (part.type === 'text' && typeof part.text === 'string') reader.text(part.text)
    } finally {
      clearTimeout(timer)
    }
    const wentOut = isSent || seen.status !== null || pieces > 0
    /** What its maker has done until it was broken off from here. */
    const untilCut = (): ModelUsage | null => (wentOut && isCutPaid(chosen.connection.kind, { status: seen.status, pieces }) ? usageSoFar(answer, counted.usage, request, chosen) : null)
    if (signal?.aborted && !request.tellsWhenCut) {
      // whoever asked hears nothing of it, and it is on the bill all the same
      const usage = untilCut()
      count(request, chosen, begun, usage, usage === null ? '0' : costNow(usage))
      signal.throwIfAborted()
    }

    if (signal?.aborted && (answer.stopReason === 'aborted' || answer.stopReason === 'error')) {
      if (!wentOut) return failed('canceled', chosen, '', tries)
      record('canceled')
      const usage = untilCut()
      return { ...failed('canceled', chosen, '', tries, usage), costUsd: usage === null ? '0' : costNow(usage), model: nameOf(chosen, counted.version) }
    }

    if (reader?.enough.aborted && (answer.stopReason === 'aborted' || answer.stopReason === 'error')) {
      record(null)
      const usage = untilCut() ?? NOTHING_USED
      const message = fromPi({ ...answer, content: answer.content.filter(({ type }) => type === 'text') }, { ...placeOf(chosen), api: vendor.model.api, tokens: null, countedFor: '' })
      return { kind: 'answer', message, ended: 'enough', model: nameOf(chosen, counted.version), usage, costUsd: costNow(usage), tries }
    }

    const usage = usageOf(answer, counted.usage, request, chosen)
    if (answer.stopReason === 'stop' || answer.stopReason === 'toolUse' || answer.stopReason === 'length') {
      record(null)
      heard?.ends(seen.status)
      const tokens = usage.estimated ? null : usage.input + usage.cacheRead + usage.cacheWrite + usage.output
      const message = fromPi(answer, { ...placeOf(chosen), api: vendor.model.api, tokens, countedFor: beginningOf(request) })
      if (counted.version !== null) await parts.versions?.answered(request.areaId, placeOf(chosen), counted.version)
      const likely = chances?.result()
      return {
        kind: 'answer',
        message,
        ended: answer.stopReason === 'length' ? 'length' : message.toolCalls.length > 0 ? 'tool_calls' : 'finished',
        model: nameOf(chosen, counted.version),
        usage,
        costUsd: costNow(usage),
        tries,
        ...(likely && { chances: likely }),
      }
    }

    const said = seen.tooLarge ?? [withoutPiece(answer.errorMessage ?? ''), seen.noAnswer ? textOf(seen.noAnswer.error) : ''].filter(one => one !== '').join(' ')
    // one more can have come on the way
    const secrets = [...vendor.secrets, ...parts.network.secrets]
    const text = withoutMasked(withoutSecrets(isBlind ? said : withoutPictures(said), secrets), secrets)
    // A word of a customer, such as "expired", does not say why the vendor said no
    const own = withoutQuestion(text, request)
    const bedrock = answer.diagnostics?.find(one => one.type === 'bedrock_response_failure')?.details
    if (typeof bedrock?.status === 'number' && pieces === 0) seen.status = bedrock.status
    // the library of Amazon reads its headers itself
    if (typeof bedrock?.requestId === 'string') seen.number ??= numberThere(new Headers({ 'x-amzn-requestid': bedrock.requestId }))
    heard?.ends(seen.status)
    const code: ModelFailure =
      seen.tooLarge !== null || late === 'next' || (late === 'first' && seen.status !== null)
        ? 'broken_answer'
        : late === 'first'
          ? 'server_error'
          : failureOf({
              status: seen.status,
              code: typeof bedrock?.errorCode === 'string' ? bedrock.errorCode : null,
              text: own.words,
              stopReason: answer.rawStopReason ?? null,
              begun: pieces > 0 && !isBlocked && (answer.content.length > 0 || counted.usage !== 'none'),
            })
    const repair = pieces === 0 && late === null ? (leadsElsewhere(chosen.connectionId, chosen.choice.model, seen.status) ?? vendor.repair?.(seen.status, own.words) ?? null) : null
    record(repair?.code ?? code)
    if (code === 'rate_limited') seen.retryAfterMs ??= retryAfterIn(said)
    about.isSilent = late === 'first'
    about.isSlow = late === 'first' && slowAfter !== undefined
    about.mayBeBilled = mayBeBilled(chosen.connection.kind, { status: seen.status, isSilent: about.isSilent })
    about.said = own.words
    if (repair) return fail(repair.code, repair.isLikely ? text : '', null, repair.isLikely && own.repeats, repair.message)
    const within = late === 'first' ? firstWithin : chosen.connection.nextPieceWithin
    // the vendor did work as soon as it sent a piece of an answer, and it may count that work
    const paid = billedOf(usage, { kind: chosen.connection.kind, code, status: seen.status, pieces, hasWords: answer.content.length > 0, stopReason: answer.rawStopReason ?? null, refusedFor, isBlocked })
    // what the library of the vendor makes of it names neither the proxy nor the setting that somebody has to change
    if (seen.noAnswer && code === 'no_connection') return fail(code, '', null, false, whyNoAnswer(seen.noAnswer.error, placeOf(chosen)))
    return late ? fail(code, `Nothing came for ${within} seconds.`, paid) : fail(code, text, paid, own.repeats)

    function endAfter(which: 'first' | 'next', seconds: number): ReturnType<typeof setTimeout> {
      return setTimeout(() => {
        late = which
        ended.abort(new Error('too late'))
      }, seconds * 1000)
    }
  }

  /** The numbers of the vendor. What it did not count is the most that is possible, and says so. */
  function usageOf(answer: AssistantMessage, counted: 'none' | 'input' | 'all', request: ModelRequest, chosen: Chosen): ModelUsage {
    const { input, output, cacheRead, cacheWrite } = answer.usage
    const wrote = answer.content.length > 0
    const inputKnown = counted !== 'none' && [input, cacheRead, cacheWrite].every(isCount) && input + cacheRead + cacheWrite > 0
    const outputKnown = counted === 'all' && isCount(output) && (output > 0 || !wrote)
    if (inputKnown && outputKnown) return { input, output, cacheRead, cacheWrite, estimated: false }
    const most = mostOf(request, chosen)
    return {
      ...(inputKnown ? { input, cacheRead, cacheWrite } : { input: most.inputTokens, cacheRead: 0, cacheWrite: 0 }),
      output: outputKnown ? output : most.outputTokens,
      estimated: true,
    }
  }

  /** Of an answer that was broken off from here: a vendor counts the words at the end, so those that came are counted by their length. */
  function usageSoFar(answer: AssistantMessage, counted: 'none' | 'input' | 'all', request: ModelRequest, chosen: Chosen): ModelUsage {
    const usage = usageOf(answer, counted, request, chosen)
    return usage.estimated ? { ...usage, output: answer.content.length === 0 ? 0 : Math.min(usage.output, Math.ceil(Buffer.byteLength(JSON.stringify(answer.content), 'utf8') / BYTES_OF_A_TOKEN)) } : usage
  }

  /** The reader wanted no more before anything was sent. */
  function endedEarly(chosen: Chosen, tries: ModelTry[]): ModelAnswer {
    return { kind: 'answer', message: { role: 'assistant', text: '', toolCalls: [], vendor: null }, ended: 'enough', model: nameOf(chosen, null), usage: NOTHING_USED, costUsd: '0', tries }
  }

  function failed(
    code: ModelFailure,
    chosen: Chosen,
    said: string,
    tries: ModelTry[],
    usage: ModelUsage | null = null,
    retryAfterMs: number | null = null,
  ): Failed {
    return {
      kind: 'failed',
      code,
      message: sentenceFor(code, placeOf(chosen), said),
      retryAfterMs: MAY_PASS.has(code) ? retryAfterMs : null,
      model: nameOf(chosen, null),
      usage,
      costUsd: usage === null ? '0' : chosen.prices ? costOf(chosen.prices, usage) : null,
      tries,
    }
  }

  /** What the settings name for a role. */
  async function chosenOf(request: ModelRequest, role: string): Promise<Chosen | null> {
    const { areaId } = request
    const settings = await parts.settings(request)
    const area = Object.hasOwn(settings.areas, areaId) ? settings.areas[areaId]! : null
    const found = area && Object.hasOwn(area, role) ? area[role]! : null
    const said = found && request.level !== undefined ? ofLevel(found, request.level) : found
    return said ? whole(settings.connections, request.thinks === false ? { ...said, thinking: 'off' as const } : said, request) : null
  }

  async function whyNone(request: ModelRequest): Promise<string> {
    const { areas, connections } = await parts.settings(request)
    const choice = areas[request.areaId]?.[request.role]
    if (choice && !Object.hasOwn(connections, choice.connection)) return `The model of the role "${request.role}" has the connection "${choice.connection}", which somebody has taken away since this run began. A new run works with the model that the area has now.`
    if (choice && choice.pictures !== undefined) return `The model of the role "${request.role}" makes pictures, and an agent or a step asks it for words. Give them another role.`
    return `The settings of the area "${request.areaId}" name no model for the role "${request.role}".`
  }

  async function whole(connections: ModelSettings['connections'], choice: ModelChoice, request: ModelRequest): Promise<Chosen | null> {
    const connection = Object.hasOwn(connections, choice.connection) ? connections[choice.connection]! : null
    // it makes vectors or pictures and writes nothing; the settings refuse it for any other role
    if (connection === null || connection.kind === 'on-this-machine' || choice.pictures !== undefined) return null
    const { listed, prices } = await pricesFor(connection, choice)
    return { connectionId: choice.connection, connection, choice, listed, prices, values: valuesOf(choice, connection, request) }
  }

  /** Why this release gets no answer of this model, or null. The rules above the release count beside those that hold for every request. */
  async function whyNotFor(request: ModelRequest, chosen: Chosen): Promise<string | null> {
    const never = whyNever(chosen, request)
    if (never !== null) return never
    const ofClass = await whyNoClass(request, chosen)
    if (ofClass !== null) return ofClass
    const { areaId, releaseDigest } = request
    const { model, knownAs } = chosen.choice
    const refused = (await parts.refuses?.({ areaId, releaseDigest }, knownAs === undefined ? [model] : [model, knownAs])) ?? null
    return refused && `${refused} Give this agent another model, or ask in Studio.`
  }

  /** Why this model may not read these texts because of their class, or null. Asked anew before each request: a class can go up while a run works. */
  async function whyNoClass({ areaId, runId, textsOf, ofClass }: Pick<ModelRequest, 'areaId'> & OfTexts, { connectionId, connection }: Chosen): Promise<string | null> {
    return (await parts.classes?.whyNoModel(areaId, { ...(runId !== undefined && { runId }), ...(textsOf && { textsOf }), ...(ofClass && { ofClass }) }, { name: connectionId, labels: connection.labels })) ?? null
  }

  /**
   * The model of a role. When it may not read texts of this class, the first one that may: of the list of the role, and then the reserve. They need the same tests
   * as when the model of the role is away. When none may, it is the model of the role, and `whyNotFor` says why it gets nothing.
   */
  async function chosenFor(request: ModelRequest, role: string): Promise<Chosen | null> {
    const main = await chosenOf(request, role)
    // nothing steps in for the model of a level, and whoever asked it goes back to the role
    if (!main || role === 'reserve' || request.level !== undefined || !parts.classes?.isOn(request.areaId) || (await whyNoClass(request, main)) === null) return main
    const next = await nextOf(request, main)
    const known = next.length > 0 ? await states.of(request.areaId) : null
    for (const [at, { when: _, ...one }] of next.entries()) {
      if ((await whyNot(request, main, next[at]!, known!.tested)) === null) return { ...one, choice: { ...one.choice, next: main.choice.next!.slice(main.choice.next!.findIndex((other) => other.connection === one.connectionId && other.model === one.choice.model) + 1) } }
    }
    return (next.length === 0 && (await reserveFor(request, main))) || main
  }

  /** The reserve model of the area, when this release may use it in place of `main`. The reserve has no levels, so nothing steps in for a model of a level. */
  async function reserveFor(request: ModelRequest, main: Chosen): Promise<Chosen | null> {
    if (request.role !== 'main') return null
    const reserve = await chosenFor(request, 'reserve')
    // it is asked already where the model of the role may not read a text of this class
    if (!reserve || keyOf(reserve) === keyOf(main)) return null
    // An agent with a limit of money has checked a price: a model without one must not answer in its place
    if (main.prices && !reserve.prices) return null
    if ((await whyNotFor(request, reserve)) !== null) return null
    return (await isReserveTested(request, reserve, false)) ? reserve : null
  }

  function isReserveTested({ areaId, releaseDigest, role }: ModelRequest, one: Chosen, isInList: boolean): Promise<boolean> {
    return parts.reserveTested({ areaId, releaseDigest, role, ...placeOf(one), values: reportValuesOf(one.choice), isInList })
  }

  /** Nobody has to do anything for the cases that wait, but somebody can ask the vendor. So it is told also while the reserve does the work. */
  async function noteAway({ areaId, awaySince }: ModelRequest, chosen: Chosen, begun: Date, words: string): Promise<void> {
    const key = keyOf(chosen)
    const known = away.get(key) ?? { since: begun, told: new Map<string, number>() }
    away.set(key, known)
    // A step that waits knows more than a program that has begun after it. But what was answered to others in the meantime, only the program knows
    if (awaySince && awaySince < known.since && !(lastAnswers.get(key)! > awaySince)) known.since = awaySince
    if (parts.clock.now().getTime() - known.since.getTime() < AWAY_MS) return
    const { connection, model } = placeOf(chosen)
    const since = `${known.since.toISOString().slice(0, 16).replace('T', ' ')} UTC`
    const message = `The model "${model}" of the connection "${connection}" has not answered since ${since}. What waits for it goes on by itself when it answers again. ${words}`
    await tell({ areaId, code: 'away', about: { connection, model }, message }, known.told)
  }

  /**
   * What a call says about its model, for whoever looks at the area later: an alert, a page, another copy of the program. The list of a role knows for
   * itself what it needs of this (`in-turn.ts`), and a role with a single model asks it again whatever stands there.
   */
  async function note({ areaId, role }: ModelRequest, chosen: Chosen, answer: ModelAnswer, begun: Date, message: string): Promise<void> {
    const place = placeOf(chosen)
    const key = JSON.stringify([areaId, place])
    const at = parts.clock.now()
    const code = answer.kind === 'failed' ? answer.code : null
    const [reason, refusal] = [code && reasonOf(code, { isSlow: false }), refusalOf(answer)]
    if (reason !== null) {
      saidWell.delete(key)
      await states.failed(areaId, place, { reason, message, begun, at, retryAfterMs: answer.kind === 'failed' ? answer.retryAfterMs : null, isTry: true })
    } else if (refusal !== null) {
      saidWell.delete(key)
      await states.refused(areaId, place, { reason: refusal, message, begun, at })
    } else if ((code === null || SAYS_IT_WORKS.has(code)) && !saysNothing(answer) && at.getTime() - (saidWell.get(key) ?? -Infinity) >= SAID_WELL_MS) {
      saidWell.set(key, at.getTime())
      await states.answered(areaId, place, begun)
      await isOver(areaId, [...WHILE_IT_IS_SO.map((code) => ({ code, about: place })), { code: 'not_set_up', about: { role } }, ...(chosen.prices ? [{ code: 'no_price' as const, about: place }] : []), ...(paceOf(chosen).state() === null ? [{ code: 'takes_turns' as const, about: place }] : [])])
    }
  }

  async function isOver(areaId: string, notices: ReadonlyArray<Pick<ModelNotice, 'code' | 'about'>>): Promise<void> {
    if (!parts.isOver) return
    try {
      await parts.isOver(areaId, notices)
      // when it happens again within the hour, it is told again
      const keys = new Set(notices.map(({ code, about }) => JSON.stringify([areaId, code, about, ''])))
      for (const key of keys) general.delete(key)
    } catch {
      // The entry stays in their list for a minute more
      for (const { about } of notices) saidWell.delete(JSON.stringify([areaId, about]))
    }
  }

  /** `of`: what makes it another one, such as the hour in which it began. */
  async function tell(notice: ModelNotice, told: Map<string, number> = general, of = ''): Promise<void> {
    // Without the message, which holds words of the vendor that are never the same twice
    const key = JSON.stringify([notice.areaId, notice.code, notice.about, of])
    const now = parts.clock.now().getTime()
    const last = told.get(key)
    if (last !== undefined && now - last < SAME_NOTICE_MS) return
    told.set(key, now)
    try {
      await parts.tell(notice)
    } catch {
      // The answer of the call counts more than the notice about it. The next failure tells it again
      told.delete(key)
    }
  }
}

/** What the operators read of a model until it answers. Of the others, its answer says nothing: another agent may still not ask it. */
const WHILE_IT_IS_SO = ['away', 'model_gone', 'not_allowed', 'not_set_up'] as const

/** The model or its vendor has read the request. */
const SAYS_IT_WORKS: ReadonlySet<ModelFailure> = new Set<ModelFailure>(['bad_request', 'too_long', 'filtered'])

const asksOf = ({ runId, isWatched }: ModelRequest, reader: ModelWatch | undefined, patienceMs = IN_LINE_MS) => ({ run: runId ?? null, isWatched: isWatched === true || reader !== undefined, patienceMs })
const oneOf = (signals: Array<AbortSignal | undefined>): AbortSignal => AbortSignal.any(signals.filter((one) => one !== undefined))

const keyOf = (chosen: Chosen): string => JSON.stringify(placeOf(chosen))

/** What a model may write at most, with its thinking. A vendor refuses a request for more than its model can: so what we know of it is the end, and what we only suppose is not. */
function tokensToWrite({ maxOutputTokens: asked }: ModelRequest, { choice, listed }: Chosen, { roomToThink, model }: VendorCall): number {
  const known = choice.maxOutputTokens ?? listed?.maxOutputTokens ?? null
  return known === null ? Math.max(asked, Math.min(asked + roomToThink, model.maxTokens)) : Math.min(asked + roomToThink, known)
}
const thinks = ({ choice, connection, listed }: Chosen): boolean => choice.thinking !== 'off' || alwaysThinks(connection, listed)
const mostOf = (request: ModelRequest, chosen: Chosen): { inputTokens: number; outputTokens: number } => ({
  inputTokens: mostInputTokens(request, placeOf(chosen), chosen.choice.contextTokens ?? chosen.listed?.contextTokens ?? null, seesPictures(chosen.choice, chosen.listed) ? pictureTokensOf(chosen.choice) : 0),
  outputTokens: mostOutputTokens(request, thinks(chosen)),
})

/** The same answer, whose body ends with an error after so many bytes. The libraries of the vendors keep a piece until it ends, and one may never end. */
function cutAfter(response: Response, most: number, onCut: () => void): Response {
  if (response.body === null) return response
  let bytes = 0
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(piece, to) {
        bytes += piece.length
        if (bytes <= most) return to.enqueue(piece)
        onCut()
        to.error(new Error('The answer is too large.'))
      },
    }),
  )
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

const whyNoAnswer = (error: unknown, { connection, model }: { connection: string; model: string }): string => asSentence(whyBroken(error, `the model "${model}" of the connection "${connection}"`).message)

/** Only the kind of the error and its code. The rest can hold the address with a login in it. */
function textOf(error: unknown): string {
  if (!(error instanceof Error)) return 'fetch failed'
  const code = (error as { code?: unknown }).code
  return `fetch failed (${typeof code === 'string' ? code : error.name})`
}
