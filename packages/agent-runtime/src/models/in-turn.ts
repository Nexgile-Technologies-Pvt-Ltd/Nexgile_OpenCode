/**
 * Asks the models of a role in their order until one answers (MDL-2). The next one steps in when those before it do not answer, their first word
 * takes too long, or their vendor takes no more requests, and never because an answer is bad.
 *
 * Whoever reads the words when they come (CHT-2) has read what a model wrote before it broke off. Nobody begins that answer anew behind their back:
 * it is a failure, and the next call begins with another model.
 *
 * A model that has given no answer is left alone for a while, by everybody (`states.ts`): then one call tries it again, and all others go on at once
 * to the next one. Which model answered, and why the ones before it did not, stands in the answer.
 */
import { pause } from '../clock/index.ts'
import type { Clock, LeftCall, ModelAnswer, ModelFailure, ModelRequest, ModelTry, PassedOver, PassedOverReason, Stops } from '../contracts/index.ts'
import { type Chosen, type NextChosen, placeOf } from './chosen.ts'
import { sum } from './decimal.ts'
import type { MyTurn, Turn } from './pace.ts'
import { nameOfPlace, type ModelState, type ModelStates, type Refusal } from './states.ts'
import type { StepInReason } from './settings.ts'

type Failed = Extract<ModelAnswer, { kind: 'failed' }>

/** What `ask` tells beside its answer. */
export interface AboutCall {
  /** Nothing at all came until its time was over. */
  isSilent: boolean
  /** That time was the one after which a model is too slow, and not the one of its connection. */
  isSlow: boolean
  /** What the operators may read of a failure. Its message is for the record of the run, and can repeat what stands in the case. */
  forOperators: string
  /** What the vendor said, without what it repeats of the question. */
  said: string
  /** Somebody has got the first words of the answer. */
  isHeard: boolean
  /** It was not sent: while it was on its way out, the maker has refused another question, and this one has to ask for its turn again. */
  isLate: boolean
  /** Nobody can say here whether its maker counts it. */
  mayBeBilled: boolean
}
export const aboutCall = (): AboutCall => ({ isSilent: false, isSlow: false, forOperators: '', said: '', isHeard: false, isLate: false, mayBeBilled: false })

/** A model of the list that has not answered for a while, for the operators. */
export interface AwayOfList {
  place: { connection: string; model: string }
  state: Pick<ModelState, 'reason' | 'since' | 'message'>
}

export interface InTurnParts {
  clock: Clock
  stops: Stops
  states: ModelStates
  /** One request to one vendor. After `slowAfter` seconds without a first piece, it is given up. */
  ask(chosen: Chosen, tries: ModelTry[], about: AboutCall, slowAfter: number | undefined, mine: MyTurn): Promise<ModelAnswer>
  /** Waits for its turn where the vendor takes only so many questions in a minute. `hasOther`: another model can answer at once, so it waits for none. */
  turn(chosen: Chosen, hasOther: boolean): Promise<Turn>
  /** The vendor takes the questions of others. */
  takesSome(chosen: Chosen): boolean
  /** The failure, when it takes nothing now. */
  takesNothing(chosen: Chosen, turn: Extract<Turn, { kind: 'shut' }>, tries: ModelTry[]): Failed
  /** What whoever asks hears when it has to come back for its turn. */
  inLine(chosen: Chosen, ms: number, tries: ModelTry[]): Promise<Failed>
  failed(code: ModelFailure, chosen: Chosen, said: string, tries: ModelTry[]): Failed
  /** The answer when nobody wants one any more. */
  endedEarly(chosen: Chosen, tries: ModelTry[]): ModelAnswer
  /** Why this model may not step in for this request, or null. */
  whyNot(chosen: NextChosen, isTested: (digest: string) => boolean): Promise<PassedOverReason | null>
  /** The models that have not answered for a while, and the one that answered in their place. */
  tellAway(away: readonly AwayOfList[], instead: Chosen | null): Promise<void>
  tellNotTested(chosen: NextChosen): Promise<void>
  /** What a call says about its model that `states` does not know yet: it answers after all, or somebody has to repair something. */
  note(chosen: Chosen, answer: ModelAnswer, begun: Date, about: AboutCall): Promise<void>
}

/** Beyond this, whoever asked first does not wait to ask the same model once more. */
const LONGEST_SECOND_LOOK_MS = 1_500
/** A call that tries a model again has so long beyond the time for its first word, before another one may try it too. */
const TRY_ENDS_MS = 5_000

/** One question that is refused so often, while its vendor takes those of others, is too much for the account by itself. */
const MOST_REFUSED = 6

/** What a stand-in says no with, that asking the next one can still help. The first model has to be repaired for these: its agent was built for it. */
const NOT_THIS_ONE: ReadonlySet<ModelFailure> = new Set<ModelFailure>(['not_allowed', 'model_gone', 'not_set_up', 'bad_request', 'too_long'])

export const reasonOf = (code: ModelFailure, { isSlow }: Pick<AboutCall, 'isSlow'>): StepInReason | null => {
  if (isSlow) return 'slow'
  if (code === 'rate_limited') return 'limit'
  // an answer that breaks off is no bad answer: there is none
  return code === 'no_connection' || code === 'server_error' || code === 'broken_answer' ? 'away' : null
}
/** Who had enough before the first word does not know whether the model answers. */
export const saysNothing = (answer: ModelAnswer): boolean => answer.kind === 'answer' && answer.ended === 'enough' && answer.message.text === ''

/** What an administrator has to repair before the model does its work again. */
export const refusalOf = (answer: ModelAnswer): Refusal['reason'] | null => (answer.kind !== 'failed' ? null : answer.code === 'not_allowed' ? 'refused' : answer.code === 'model_gone' ? 'gone' : null)

const CODE_OF: Record<StepInReason, ModelFailure> = { away: 'server_error', slow: 'server_error', limit: 'rate_limited' }

export async function askInTurn(parts: InTurnParts, request: ModelRequest, first: Chosen, next: readonly NextChosen[], slowAfter: number, signal?: AbortSignal, enough?: AbortSignal): Promise<ModelAnswer> {
  const { clock, states } = parts
  const { areaId } = request
  const known = await states.of(areaId)
  const tries: ModelTry[] = []
  const passedOver: PassedOver[] = []
  const failures: Failed[] = []
  const reasons = new Set<StepInReason>()
  const away: AwayOfList[] = []
  let left: Omit<LeftCall, 'restUsd'> | undefined
  let nextTryAt: Date | null = null

  const no = new Map<NextChosen, PassedOverReason | null>()
  for (const one of next) no.set(one, await parts.whyNot(one, known.tested))
  const passOver = (chosen: Chosen, reason: PassedOverReason, since: Date | null = null) => void passedOver.push({ ...placeOf(chosen), reason, since: since && since.toISOString() })
  const isAway = (chosen: Chosen, state: ModelState) => {
    reasons.add(state.reason)
    away.push({ place: placeOf(chosen), state })
    passOver(chosen, state.reason, state.since)
    if (nextTryAt === null || state.nextTryAt < nextTryAt) nextTryAt = state.nextTryAt
  }
  const isReady = (one: NextChosen): boolean => no.get(one) === null && !((known.away.get(nameOfPlace(placeOf(one)))?.nextTryAt ?? new Date(0)) > clock.now())
  const withBefore = (answer: ModelAnswer): ModelAnswer => ({ ...withLeft(answer, left), ...(passedOver.length > 0 && { passedOver }) })
  /** Nobody steps in after this one, or all have been asked. */
  const end = async (answer: ModelAnswer, chosen: Chosen | null): Promise<ModelAnswer> => {
    await parts.tellAway(away, chosen)
    return withBefore(answer)
  }
  /** Nobody waits for the answer any more, and that says nothing about the models. */
  const isCut = () => signal?.aborted === true && request.tellsWhenCut === true

  for (const [index, chosen] of [first, ...next].entries()) {
    const place = placeOf(chosen)
    if (index > 0) {
      const one = chosen as NextChosen
      if (!one.when.some((reason) => reasons.has(reason))) continue
      const why = no.get(one)!
      if (why !== null) {
        if (why === 'not_tested') await parts.tellNotTested(one)
        passOver(one, why)
        continue
      }
    }
    let stop
    try {
      stop = await parts.stops.covering({ areaId, ...place })
    } catch {
      return end(parts.failed('stopped', chosen, 'Nobody can say now whether it is allowed, so nothing was sent.', tries), null)
    }
    if (stop) {
      failures.push(parts.failed('stopped', chosen, `${stop.by} wrote: ${stop.reason}`, tries))
      passOver(chosen, 'stopped')
      // a person who stops a model says whether others may do its work
      if (!stop.allowsReserve) break
      reasons.add('away')
      continue
    }
    const state = known.away.get(nameOfPlace(place)) ?? null
    const after = next.slice(index)
    // to give up a slow model helps only when another one can answer at once. And what it did may cost something: once in a call, when there is money for it
    const canLeave = left === undefined && request.onePaid !== true
    const isGivenUp = canLeave && after.some((one) => one.when.includes('slow') && isReady(one))
    const longest = Math.min(chosen.connection.firstAnswerWithin, isGivenUp ? slowAfter : Infinity)
    const claim = async (): Promise<boolean> => states.claim(areaId, place, clock.now(), new Date(clock.now().getTime() + longest * 1000 + TRY_ENDS_MS))
    let isTry = false
    if (state !== null && !(state.nextTryAt <= clock.now() && (isTry = await claim()))) {
      failures.push({ ...parts.failed(CODE_OF[state.reason], chosen, '', tries), message: state.message })
      isAway(chosen, state)
      continue
    }

    let isSecondLook = false
    let refused = 0
    for (;;) {
      if (isCut()) return withBefore(parts.failed('canceled', chosen, '', tries))
      if (enough?.aborted) return end(parts.endedEarly(chosen, tries), null)
      const hasOther = after.some((one) => one.when.includes('limit') && isReady(one))
      const turn = await parts.turn(chosen, hasOther && !isTry)
      if (turn.kind === 'left') {
        if (!isCut() && !enough?.aborted) signal?.throwIfAborted()
        continue
      }
      if (turn.kind !== 'goes') {
        // as many as it takes, it gets. The next one of the list has the rest
        failures.push(turn.kind === 'waits' ? await parts.inLine(chosen, turn.ms, tries) : parts.takesNothing(chosen, turn, tries))
        reasons.add('limit')
        passOver(chosen, 'limit')
        const at = new Date(clock.now().getTime() + turn.ms)
        if (nextTryAt === null || at < nextTryAt) nextTryAt = at
        break
      }
      const about = aboutCall()
      const begun = clock.now()
      const answer = await parts.ask(chosen, tries, about, longest < chosen.connection.firstAnswerWithin ? longest : undefined, turn.mine)
      if (about.isLate) continue
      if (answer.kind === 'failed' && answer.code === 'canceled') return withBefore(answer)
      const reason = answer.kind === 'failed' ? reasonOf(answer.code, about) : null
      // it takes the questions of others: nothing is wrong with it. The next round finds out whether the turn of this one comes soon, or whether another model answers
      if (reason === 'limit' && !isTry && parts.takesSome(chosen) && ++refused < MOST_REFUSED) continue
      if (answer.kind === 'answer' || reason === null) {
        // it was asked to find this out, so all others hear of it at once
        if (isTry && !saysNothing(answer) && refusalOf(answer) === null) await states.answered(areaId, place)
        await parts.note(chosen, answer, begun, about)
        if (answer.kind === 'answer' || index === 0 || !NOT_THIS_ONE.has(answer.code)) return end(answer, chosen)
        failures.push(answer)
        passOver(chosen, answer.code as PassedOverReason)
        break
      }
      const known = await states.failed(areaId, place, { reason, message: about.forOperators, begun, at: clock.now(), retryAfterMs: answer.retryAfterMs, isTry })
      const { usage } = answer
      if (usage !== null) {
        // somebody has read its beginning, it is paid once already, or there is no money for another one: the next call begins with those that answer
        if (about.isHeard || !canLeave || after.length === 0) {
          isAway(chosen, known.state)
          return end(answer, null)
        }
        left = { model: answer.model!, failure: answer.code, usage, costUsd: answer.costUsd, ...(answer.measured && { measured: answer.measured }) }
      }
      // most troubles are over in a second. Whoever saw this one first looks once more, and nobody else waits
      const wait = known.state.nextTryAt.getTime() - clock.now().getTime()
      if (known.isNew && usage === null && !isSecondLook && wait <= LONGEST_SECOND_LOOK_MS) {
        isSecondLook = true
        await pause(clock, wait, enough ? AbortSignal.any([enough, ...(signal ? [signal] : [])]) : signal).catch((error: unknown) => {
          if (!isCut() && (signal?.aborted || !enough?.aborted)) throw error
        })
        if (isCut() || enough?.aborted || (isTry = await claim())) continue
      }
      failures.push(answer)
      isAway(chosen, known.state)
      break
    }
  }

  // Nobody answers. What waits for a person comes last: a model that is away may be back before a stopped one is allowed again
  const answer = failures.find(({ inLine }) => inLine) ?? failures.find(({ code }) => code !== 'stopped') ?? failures[0]!
  const retryAfterMs = nextTryAt === null ? answer.retryAfterMs : Math.max(1_000, (nextTryAt as Date).getTime() - clock.now().getTime())
  const others = passedOver.length - 1
  const message = others <= 0 ? answer.message : `${answer.message} ${others === 1 ? 'The other model of the list does' : `The ${others} other models of the list do`} not answer in its place.`
  return end({ ...answer, message, retryAfterMs, tries }, null)
}

/** What was paid for a model that was left is a part of what the call cost. */
function withLeft(answer: ModelAnswer, left: Omit<LeftCall, 'restUsd'> | undefined): ModelAnswer {
  if (!left) return answer
  const { costUsd: restUsd } = answer
  return { ...answer, costUsd: restUsd === null || left.costUsd === null ? null : sum([restUsd, left.costUsd]), left: { ...left, restUsd } }
}
