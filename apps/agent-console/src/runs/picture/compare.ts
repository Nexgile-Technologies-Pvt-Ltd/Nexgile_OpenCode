/**
 * What is different between two runs (#2048), found by code from their records alone. Steps are the same when they have the same id, also in
 * two releases, and rounds of a loop when they have the same number. It names the first difference in the order of the workflow, and the first
 * step at which the runs go different ways.
 */
import type { Picture, PictureStep, RunOnPicture, Standing } from '@nexgile/agent-picture'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { isWork, type RunSoFar, type RunTime } from './run-times.ts'

/**
 * `only_here`, `only_there`: the workflow of the other release has no such step. `way`: only one of the runs came to it. `asked`: a person was
 * asked in one of them. `state`: it ended in another way. `tries`: how often it was tried. `model`: which model answered. `values`: what came out.
 */
export type Difference = 'only_here' | 'only_there' | 'way' | 'asked' | 'state' | 'tries' | 'model' | 'values'
const PARTS: ReadonlySet<Difference> = new Set(['only_here', 'only_there', 'way', 'asked', 'state'])

export interface ComparedRun {
  on: RunOnPicture<RunTime>
  run: RunSoFar
}

export interface ComparedStep {
  id: string
  title: string
  /** In the picture of each run. Null: it has no such step. */
  steps: readonly [PictureStep | null, PictureStep | null]
  standings: readonly [Standing<RunTime> | null, Standing<RunTime> | null]
  /** The most important one first. */
  differences: readonly Difference[]
  /** The first round in which something is different, for a step in a loop. */
  rounds: readonly number[]
  /** How it was done there, in each run. Without a difference: null. */
  times: readonly [RunTime | null, RunTime | null]
}

export interface Comparison {
  /** Of both, in the order of the workflow. */
  steps: readonly ComparedStep[]
  /** The fields with which they began differently. */
  start: readonly string[]
  /** Null: every step went the same way, with the same values. The time and the cost do not count. */
  first: ComparedStep | null
  /** The first step at which they go different ways. */
  parts: ComparedStep | null
  /** The step that took the most of the difference in time, without those that wait for people or for the time. `ms`: how much longer the first run took, less than 0 when it was the other one. */
  time: { step: ComparedStep; ms: number } | null
  /** How many more calls of models the first run has. */
  calls: number
}

export const sameJson = (one: Json, other: Json): boolean => {
  if (one === other) return true
  if (typeof one !== 'object' || typeof other !== 'object' || one === null || other === null || Array.isArray(one) !== Array.isArray(other)) return false
  const [a, b] = [Object.entries(one), other as Record<string, Json>]
  return a.length === Object.keys(b).length && a.every(([key, value]) => Object.hasOwn(b, key) && sameJson(value as Json, b[key]!))
}

const wasReached = (time: RunTime | undefined): boolean => time !== undefined && time.state !== 'skipped'
/** A run that repeats another one has done well what it took over, and says nothing more about it. */
const endOf = ({ state }: RunTime): RunTime['state'] => (state === 'taken' ? 'done' : state)

/** What is different between two times of the same step. Nobody can compare values that are not shown. */
function differencesOf(one: RunTime | undefined, other: RunTime | undefined): Difference[] {
  if (wasReached(one) !== wasReached(other)) return ['way']
  if (!one || !other) return []
  if (one.isTaken || other.isTaken) return endOf(one) === endOf(other) ? [] : ['state']
  const areShown = one.outputValues === 'shown' && other.outputValues === 'shown'
  return [
    ...(one.asksPerson !== other.asksPerson ? ['asked' as const] : []),
    // whoever is asked for a yes is waited for: that is the same difference
    ...(one.state !== other.state && !(one.asksPerson !== other.asksPerson && (one.asksPerson ? one : other).state === 'waiting') ? ['state' as const] : []),
    ...(one.failures.length !== other.failures.length ? ['tries' as const] : []),
    ...(one.models.join() !== other.models.join() ? ['model' as const] : []),
    ...(areShown && !sameJson(one.output, other.output) ? ['values' as const] : []),
  ]
}

/** The steps of both pictures: those of the first, and between them those that only the other has, each behind the one that it follows there. */
function pairsOf(one: Picture, other: Picture): Array<readonly [PictureStep | null, PictureStep | null]> {
  const there = new Map(other.steps.map((step) => [step.id, step]))
  const here = new Set(one.steps.map(({ id }) => id))
  const added = new Map<string | null, PictureStep[]>()
  let before: string | null = null
  for (const step of other.steps) {
    if (here.has(step.id)) before = step.id
    else added.set(before, [...(added.get(before) ?? []), step])
  }
  const alone = (after: string | null) => (added.get(after) ?? []).map((step) => [null, step] as const)
  return [...alone(null), ...one.steps.flatMap((step) => [[step, there.get(step.id) ?? null] as const, ...alone(step.id)])]
}

export function compareRuns(one: ComparedRun, other: ComparedRun): Comparison {
  const runs = [one.on, other.on] as const
  const steps = pairsOf(one.on.picture, other.on.picture).map((pair): ComparedStep => {
    const known = (pair[0] ?? pair[1])!
    const standings = pair.map((step, side) => step && runs[side]!.standing(step)) as [Standing<RunTime> | null, Standing<RunTime> | null]
    const about = { id: known.id, title: known.title, steps: pair, standings }
    if (!pair[0] || !pair[1]) return { ...about, differences: [pair[0] ? 'only_here' : 'only_there'], rounds: [], times: [standings[0]?.times[0] ?? null, standings[1]?.times[0] ?? null] }
    // nothing is known of the rounds in a loop that one of them has taken over: the loop itself says how it ended
    if (standings.some((standing) => standing!.state === 'taken' && standing!.times.length === 0)) return { ...about, differences: [], rounds: [], times: [null, null] }
    const rounds = new Map<string, [RunTime | undefined, RunTime | undefined]>()
    for (const side of [0, 1] as const) for (const time of standings[side]!.times) {
      const key = time.rounds.join('/')
      const both = rounds.get(key) ?? [undefined, undefined]
      both[side] = time
      rounds.set(key, both)
    }
    const isInLoop = runs[0].loopsOf(pair[0]).length > 0
    const inOrder = [...rounds.values()].sort(([a, b], [c, d]) => byRounds((a ?? b)!.rounds, (c ?? d)!.rounds))
    for (const [a, b] of inOrder) {
      const differences = differencesOf(a, b)
      if (differences.length > 0) return { ...about, differences, rounds: isInLoop ? (a ?? b)!.rounds : [], times: [a ?? null, b ?? null] }
    }
    return { ...about, differences: [], rounds: [], times: [null, null] }
  })
  // of a step in a loop, the loop itself says already that a round is missing: the step inside is where it happened
  const differing = steps.filter(({ differences, standings }) => differences.length > 0 && (differences[0] !== 'only_here' || standings[0]!.state !== 'not_reached') && (differences[0] !== 'only_there' || standings[1]!.state !== 'not_reached'))
  const isAround = ({ steps: pair }: ComparedStep): boolean => pair.some((step) => step !== null && step.lanes.length > 0)
  const first = firstOf(differing, isAround)
  const parts = firstOf(differing.filter(({ differences }) => differences.some((one) => PARTS.has(one))), isAround)
  const isTaken = ({ standings }: ComparedStep): boolean => standings.some((standing) => standing !== null && (standing.state === 'taken' || standing.times.some((time) => time.isTaken)))
  const longer = steps.filter((step) => !isAround(step) && !isTaken(step)).map((step) => ({ step, ms: atWork(step, 0) - atWork(step, 1) }))
  const whole = longer.reduce((sum, { ms }) => sum + ms, 0)
  // a step in which the quicker run was the slower one explains nothing
  const longest = longer.filter(({ ms }) => ms !== 0 && (whole === 0 || ms > 0 === whole > 0)).sort((a, b) => Math.abs(b.ms) - Math.abs(a.ms))[0]
  const calls = (run: RunSoFar) => run.times.reduce((sum, time) => sum + time.calls, 0)
  return { steps, start: fieldsThatDiffer(one.run.input, other.run.input), first, parts, time: longest ?? null, calls: calls(one.run) - calls(other.run) }
}

const atWork = ({ steps, standings }: ComparedStep, side: 0 | 1): number => {
  const [step, standing] = [steps[side], standings[side]]
  return step && standing && isWork(step, standing) ? (standing.tookMs ?? 0) : 0
}

/** A `choose` or a loop differs because of a step in it. That step is named, and the one around it only when none in it says more. */
function firstOf(differing: readonly ComparedStep[], isAround: (step: ComparedStep) => boolean): ComparedStep | null {
  const first = differing[0]
  if (!first || !isAround(first)) return first ?? null
  const key = first.steps[0]?.key ?? null
  const inside = key === null ? undefined : differing.find((step) => step !== first && !isAround(step) && step.steps[0]?.key.startsWith(`${key}.`))
  return inside ?? first
}

function byRounds(one: readonly number[], other: readonly number[]): number {
  for (let at = 0; at < Math.max(one.length, other.length); at++) if (one[at] !== other[at]) return (one[at] ?? 0) - (other[at] ?? 0)
  return 0
}

function fieldsThatDiffer(one: Json, other: Json): string[] {
  if (one === null || other === null || typeof one !== 'object' || typeof other !== 'object' || Array.isArray(one) || Array.isArray(other)) return []
  return [...new Set([...Object.keys(one), ...Object.keys(other)])].filter((name) => !sameJson(one[name] ?? null, other[name] ?? null))
}

/** The rounds that are chosen by the ids of their loops, by the keys of the loops in one of the pictures. */
export const roundsOn = ({ picture }: { picture: Picture }, rounds: ReadonlyMap<string, number>): ReadonlyMap<string, number> =>
  new Map(picture.steps.flatMap(({ key, id }) => (rounds.has(id) ? [[key, rounds.get(id)!] as const] : [])))
