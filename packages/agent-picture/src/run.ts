/**
 * How a run went, on the picture of its workflow (#2048): which step was done how often, how each time went, and what one picture says about
 * all rounds of a loop or about one of them. It is computed from the times that steps were done, wherever they come from: the record of a run,
 * or a try in Studio. It knows no page, no language and no clock.
 */
import type { Picture, PictureLane, PictureStep } from './picture.ts'

/** `back`: the run went back from here to read again, so its end says nothing any more. `taken`: another run has done it well, and this one, which repeats that one, has only its result. */
export type TimeState = 'open' | 'waiting' | 'done' | 'failed' | 'skipped' | 'canceled' | 'back' | 'taken'

/** One time that a step was done. */
export interface StepTime {
  /** Its name in the record, such as `pay/2`, or `pay/2/back-1` when it was done once more. */
  key: string
  /** The id of the step in its workflow. */
  step: string
  /** Its round of each loop around it, from the outside inwards, from 1. */
  rounds: readonly number[]
  state: TimeState
  /** In milliseconds. */
  startedAt: number
  /** Null while it goes on, and when nobody knows because the run ended before it. */
  endedAt: number | null
}

/** By the key of a loop in the picture, the round that is shown. All rounds of a loop that is not here. */
export type ChosenRounds = ReadonlyMap<string, number>

export interface Standing<T extends StepTime> {
  /** The worst of all rounds that are shown. `not_reached`: it was not done in any of them. `taken` without a time: it stands in a loop that was taken over as a whole. */
  state: TimeState | 'not_reached'
  /** The last time in each round, in the order in which they began. */
  times: readonly T[]
  /** Those before them in the same round, because the run went back. */
  earlier: readonly T[]
  counts: Readonly<Partial<Record<TimeState, number>>>
  /** All of them together. Null when none has a length. */
  tookMs: number | null
}

export interface Round {
  number: number
  state: TimeState
  /** From its first step to the end of its last one. */
  tookMs: number | null
}

const WORST: readonly TimeState[] = ['failed', 'waiting', 'open', 'canceled', 'back', 'done', 'taken', 'skipped']
export const worstOf = (states: Iterable<TimeState>): TimeState | null => {
  const there = new Set(states)
  return WORST.find((state) => there.has(state)) ?? null
}
export const isLoop = ({ known }: Pick<PictureStep, 'known'>): boolean => known === 'each' || known === 'repeat'

/** For each step the loops around it, from the outside inwards. What is done after a loop failed stands in none of its rounds. */
export function loopsAround({ main, failure }: Pick<Picture, 'main' | 'failure'>): ReadonlyMap<string, readonly PictureStep[]> {
  const around = new Map<string, readonly PictureStep[]>()
  const walk = (lane: PictureLane, loops: readonly PictureStep[]): void => {
    for (const step of lane.steps) {
      around.set(step.key, loops)
      for (const inside of step.lanes) walk(inside, isLoop(step) ? [...loops, step] : loops)
      if (step.failure) walk(step.failure, loops)
    }
  }
  walk(main, [])
  if (failure) walk(failure, [])
  return around
}

/** `now`: until when a step that goes on is counted. Null when the run is over. */
export class RunOnPicture<T extends StepTime> {
  /** The times of steps that the picture does not have, because the record and the workflow do not fit together. */
  readonly elsewhere: readonly T[]
  private readonly byStep = new Map<string, T[]>()
  private readonly loops: ReadonlyMap<string, readonly PictureStep[]>

  constructor(readonly picture: Picture, times: readonly T[], private readonly now: number | null) {
    this.loops = loopsAround(picture)
    // two steps with one id are a mistake that no release has: the first one takes all
    const byId = new Map<string, PictureStep>()
    for (const step of picture.steps) if (step.id !== '' && !byId.has(step.id)) byId.set(step.id, step)
    const elsewhere: T[] = []
    for (const time of times) {
      const step = byId.get(time.step)
      if (!step) elsewhere.push(time)
      else if (this.byStep.has(step.key)) this.byStep.get(step.key)!.push(time)
      else this.byStep.set(step.key, [time])
    }
    this.elsewhere = elsewhere
  }

  loopsOf = (step: Pick<PictureStep, 'key'>): readonly PictureStep[] => this.loops.get(step.key) ?? []

  lengthOf = ({ startedAt, endedAt, state }: T): number | null => (endedAt !== null ? Math.max(0, endedAt - startedAt) : this.now !== null && (state === 'open' || state === 'waiting') ? Math.max(0, this.now - startedAt) : null)

  standing(step: Pick<PictureStep, 'key'>, chosen: ChosenRounds = new Map()): Standing<T> {
    const newest = new Map<string, T>()
    const earlier: T[] = []
    for (const time of this.timesOf(step, chosen)) {
      const round = time.rounds.join('/')
      const before = newest.get(round)
      if (before) earlier.push(before)
      // it stands where the round began first
      newest.set(round, time)
    }
    const times = [...newest.values()]
    const counts: Partial<Record<TimeState, number>> = {}
    for (const { state } of times) counts[state] = (counts[state] ?? 0) + 1
    const lengths = times.map(this.lengthOf).filter((length) => length !== null)
    return { state: worstOf(Object.keys(counts) as TimeState[]) ?? (this.isInTaken(step, chosen) ? 'taken' : 'not_reached'), times, earlier, counts, tookMs: lengths.length > 0 ? lengths.reduce((sum, length) => sum + length, 0) : null }
  }

  /** A loop around it that is through was taken over from the run before, where its rounds stand. */
  private isInTaken(step: Pick<PictureStep, 'key'>, chosen: ChosenRounds): boolean {
    return this.loopsOf(step).some((loop) => this.timesOf(loop, chosen).at(-1)?.state === 'taken')
  }

  /** The rounds of a loop that were begun, by their numbers. `chosen` says which round of the loops around it. */
  rounds(loop: PictureStep, chosen: ChosenRounds = new Map()): Round[] {
    const depth = this.loopsOf(loop).length
    const outer = new Map([...chosen].filter(([key]) => key !== loop.key))
    const rounds = new Map<number, { states: Set<TimeState>; from: number; until: number | null }>()
    for (const [key, around] of this.loops) {
      if (around[depth]?.key !== loop.key) continue
      // the steps right in it say how it went. One in another loop inside stands there with that loop
      const counts = around.length === depth + 1
      const { times } = counts ? this.standing({ key }, outer) : { times: this.timesOf({ key }, outer) }
      for (const time of times) {
        const number = time.rounds[depth]
        if (number === undefined) continue
        const length = this.lengthOf(time)
        const until = length === null ? null : time.startedAt + length
        const round = rounds.get(number)
        if (!round) rounds.set(number, { states: new Set(counts ? [time.state] : []), from: time.startedAt, until })
        else {
          if (counts) round.states.add(time.state)
          round.from = Math.min(round.from, time.startedAt)
          if (until !== null) round.until = Math.max(round.until ?? until, until)
        }
      }
    }
    return [...rounds].sort(([a], [b]) => a - b).map(([number, { states, from, until }]) => ({ number, state: worstOf(states) ?? 'open', tookMs: until === null ? null : until - from }))
  }

  private timesOf(step: Pick<PictureStep, 'key'>, chosen: ChosenRounds): readonly T[] {
    const all = this.byStep.get(step.key) ?? []
    const wanted = this.loopsOf(step).map(({ key }) => chosen.get(key))
    return wanted.every((round) => round === undefined) ? all : all.filter(({ rounds }) => wanted.every((round, at) => round === undefined || rounds[at] === round))
  }
}
