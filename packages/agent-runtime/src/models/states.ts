/**
 * What all copies of the program know together of the models of an area (MDL-2): which ones do not answer now, when somebody may ask them again,
 * and how the last test of each one ended. A model that is away gets one call after each pause, and the pauses grow.
 */
import { answeredAgain, claimModelTry, failedAgain, modelFacts, type ModelStateRow, type Store } from '../store/index.ts'
import type { StepInReason } from './settings.ts'

export interface ModelPlace {
  connection: string
  model: string
}

export type ModelState = ModelStateRow

export interface NoAnswer {
  reason: StepInReason
  /** For operators: without a word of a case. */
  message: string
  /** When the call that failed began, and when it was over. */
  begun: Date
  at: Date
  /** What the vendor asks to wait, or null. */
  retryAfterMs: number | null
  /** It was the one call after a pause (`claim`). */
  isTry: boolean
}

export interface ModelStates {
  /** `tested`: the last test of a model was good, by the digest of `digestOfTest`. */
  of(areaId: string): Promise<{ away: ReadonlyMap<string, ModelState>; tested(digest: string): boolean }>
  /** True for the one who may ask a model again whose pause is over. For everybody else it is away until `until`, or until that one says what came. */
  claim(areaId: string, place: ModelPlace, at: Date, until: Date): Promise<boolean>
  /** `isNew`: it was not away before. */
  failed(areaId: string, place: ModelPlace, what: NoAnswer): Promise<{ state: ModelState; isNew: boolean }>
  answered(areaId: string, place: ModelPlace): Promise<void>
}

const SECOND = 1000
/** The pauses after the first failure, after the second one, and so on. The last one counts for all after it. */
const PAUSES_MS: Record<StepInReason, readonly number[]> = {
  away: [1, 5, 15, 60, 120, 300].map((seconds) => seconds * SECOND),
  limit: [1, 5, 15, 60, 120, 300].map((seconds) => seconds * SECOND),
  // each look at a slow model costs somebody the time until it counts as slow, and may cost money
  slow: [60, 120, 300].map((seconds) => seconds * SECOND),
}
/** A vendor that asks for more gets this. */
const LONGEST_PAUSE_MS = 60 * 60 * SECOND
/** Nobody has asked for so long: whether it was away all the time, nobody knows. */
const FORGOTTEN_MS = 60 * 60 * SECOND

export const pauseMs = (reason: StepInReason, failures: number, retryAfterMs: number | null): number =>
  Math.min(Math.max(PAUSES_MS[reason][Math.min(failures, PAUSES_MS[reason].length) - 1]!, retryAfterMs ?? 0), LONGEST_PAUSE_MS)

/** What is known of a model after it has given no answer once more. `before`: what was known until then. */
export function afterFailure(place: ModelPlace, before: ModelState | null, { reason, message, begun, at, retryAfterMs, isTry }: NoAnswer): ModelState {
  if (before && !isTry) {
    // it was asked before anybody knew that it is away. It says nothing new, but the vendor can want a longer pause
    const asked = at.getTime() + pauseMs(reason, 1, retryAfterMs)
    return retryAfterMs !== null && asked > before.nextTryAt.getTime() ? { ...before, nextTryAt: new Date(asked) } : before
  }
  const isKnown = before !== null && begun.getTime() - before.triedAt.getTime() < FORGOTTEN_MS
  const failures = isKnown ? before.failures + 1 : 1
  return { ...place, reason, message, since: isKnown ? before.since : begun, failures, triedAt: at, nextTryAt: new Date(at.getTime() + pauseMs(reason, failures, retryAfterMs)) }
}

export const nameOfPlace = ({ connection, model }: ModelPlace): string => JSON.stringify([connection, model])

/** For one program alone: for tests, for a program without a database, and while the database is away. */
export function statesInMemory(tested: (areaId: string, digest: string) => boolean = () => false): ModelStates {
  const areas = new Map<string, Map<string, ModelState>>()
  const ofArea = (areaId: string): Map<string, ModelState> => {
    const known = areas.get(areaId) ?? new Map<string, ModelState>()
    areas.set(areaId, known)
    return known
  }
  return {
    of: async (areaId) => ({ away: new Map(ofArea(areaId)), tested: (digest) => tested(areaId, digest) }),
    async claim(areaId, place, at, until) {
      const state = ofArea(areaId).get(nameOfPlace(place))
      if (!state || state.nextTryAt > at) return false
      ofArea(areaId).set(nameOfPlace(place), { ...state, nextTryAt: until })
      return true
    },
    async failed(areaId, place, what) {
      const before = ofArea(areaId).get(nameOfPlace(place)) ?? null
      const state = afterFailure(place, before, what)
      ofArea(areaId).set(nameOfPlace(place), state)
      return { state, isNew: before === null }
    },
    answered: async (areaId, place) => void ofArea(areaId).delete(nameOfPlace(place)),
  }
}

/** In the database, for all copies of the program. While it is away, each one remembers for itself: a model that answers must not wait for it. */
export function statesInStore({ store, say }: { store: Pick<Store, 'inArea'>; say?: (error: unknown) => void }): ModelStates {
  const lastGood = new Map<string, ReadonlySet<string>>()
  const own = statesInMemory((areaId, digest) => lastGood.get(areaId)?.has(digest) ?? false)
  const orOwn = async <T>(work: () => Promise<T>, instead: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      say?.(error)
      return instead()
    }
  }
  return {
    of: (areaId) =>
      orOwn(
        async () => {
          const { states, good } = await store.inArea(areaId, modelFacts, 'models.of')
          lastGood.set(areaId, good)
          return { away: new Map(states.map((state) => [nameOfPlace(state), state])), tested: (digest: string) => good.has(digest) }
        },
        () => own.of(areaId),
      ),
    claim: (areaId, place, at, until) => orOwn(() => store.inArea(areaId, (tx) => claimModelTry(tx, place, at, until), 'models.claim'), () => own.claim(areaId, place, at, until)),
    failed: (areaId, place, what) => orOwn(() => store.inArea(areaId, (tx) => failedAgain(tx, place, (before) => afterFailure(place, before, what)), 'models.failed'), () => own.failed(areaId, place, what)),
    answered: (areaId, place) => orOwn(() => store.inArea(areaId, (tx) => answeredAgain(tx, place), 'models.answered'), () => own.answered(areaId, place)),
  }
}
