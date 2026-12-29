/**
 * What is different between the runs of two times (OBS-6): the program adds up which tool, model, error, workflow or start makes how much of the change,
 * and whether the change came with a release. The model gets this list, the largest part first, and only puts it into words.
 *
 * The parts are of the average, because averages can be added up: when a call of a tool takes 10 seconds longer and each run makes one, the average of the
 * runs is 10 seconds longer. Beside each part stand the numbers that people know from the page.
 */
import type { RunGroup, RunGroupBy, UsedInRuns } from '../store/run-compare.ts'

export const COMPARED = ['time', 'errors', 'cost', 'count'] as const
export type Compared = (typeof COMPARED)[number]

/** The runs of one of the two times. */
export interface OneTime {
  days: number
  groups: Record<Exclude<RunGroupBy, 'agent' | 'state'>, RunGroup[]>
  uses: UsedInRuns[]
}
export interface Used {
  package: string
  kind: UsedInRuns['kind']
  name: string
}
export interface InGroup {
  package: string
  name: string
}
/** `part`: so much of the whole change it makes, 1 for all of it. Below 0: it went the other way. */
export type Reason =
  /** A call of it takes longer or shorter, or costs more or less. */
  | { why: 'each_call'; use: Used; part: number; before: number; after: number; now: UsedInRuns; was: UsedInRuns }
  /** A run calls it more or less often. `before` 0: it is new. `after` 0: nobody uses it any more. */
  | { why: 'how_often'; use: Used; part: number; before: number; after: number }
  /** Another mix of runs: more or fewer of this workflow. `before` and `after`: its share of all runs. */
  | { why: 'mix'; workflow: InGroup; part: number; before: number; after: number }
  /** Runs with this error. `before` and `after`: their share of all runs. */
  | { why: 'error'; error: InGroup; part: number; before: number; after: number; runs: number }
  /** Calls of it fail. `before` and `after`: their share of its calls. */
  | { why: 'calls_fail'; use: Used; before: number; after: number; calls: number }
  /** More or fewer runs of this workflow, or begun like this. `before` and `after`: of a day. */
  | { why: 'more_runs'; of: 'workflow' | 'start'; group: InGroup; part: number; before: number; after: number }
export interface ReleaseReason {
  release: RunGroup
  /**
   * `alone`: in the same time the runs of other releases are as before, so it came with the release. `with_all`: they changed too, so the release is not the reason.
   * `only`: no other release has runs since.
   */
  is: 'alone' | 'with_all' | 'only'
  /** The runs of the other releases of the package since, when there are any. */
  others: RunGroup[]
}
export interface Compares {
  /** Of a run on average: milliseconds, US dollars, or the share with an error. For `count`: runs of a day. */
  before: number
  after: number
  reasons: Reason[]
  releases: ReleaseReason[]
}

/** Fewer say nothing about a release. */
const ENOUGH = 3
const MOST = 5
/** Smaller parts are noise. */
const LEAST_PART = 0.1

const total = (groups: readonly RunGroup[], of: (group: RunGroup) => number): number => groups.reduce((sum, group) => sum + of(group), 0)
const per = (sum: number, count: number): number => (count === 0 ? 0 : sum / count)
const keyOf = ({ package: of, kind, name }: Used): string => JSON.stringify([of, kind, name])
const same = (one: InGroup, other: InGroup): boolean => one.package === other.package && one.name === other.name

/** What is compared of a group of runs, as a sum that can be divided by the number of its runs. */
const MEASURE: Record<Exclude<Compared, 'count'>, { sum(group: RunGroup): number; of(group: RunGroup): number }> = {
  time: { sum: ({ workedMs }) => workedMs, of: ({ timed }) => timed },
  errors: { sum: ({ errors }) => errors, of: ({ runs }) => runs },
  cost: { sum: ({ costUsd }) => Number(costUsd), of: ({ runs }) => runs },
}

export function compareTimes(what: Compared, before: OneTime, after: OneTime): Compares {
  if (what === 'count') return compareCounts(before, after)
  const { sum, of } = MEASURE[what]
  const averageOf = (groups: readonly RunGroup[]): number => per(total(groups, sum), total(groups, of))
  const [was, is] = [averageOf(before.groups.workflow), averageOf(after.groups.workflow)]
  const change = is - was
  const known = { before: was, after: is, releases: releasesOf(before, after, averageOf, change) }
  if (change === 0) return { ...known, reasons: [] }
  const [runsBefore, runsAfter] = [total(before.groups.workflow, of), total(after.groups.workflow, of)]
  const mix = mixOf(before, after, { averageOf, of, was, is })
  const parts = what === 'errors' ? errorsOf(before, after) : usesIn(what, before, after, runsBefore, runsAfter)
  const reasons = [...(mix ? [mix] : []), ...parts]
    .map((reason) => ('part' in reason ? { ...reason, part: reason.part / change } : reason))
    .filter((reason) => !('part' in reason) || reason.part >= LEAST_PART)
    // more runs of a slow workflow are more calls of its tools: then the mix is the reason, and the calls are what follows from it
    .toSorted((a, b) => rank(b) - rank(a))
  return { ...known, reasons: reasons.slice(0, MOST) }
}
const rank = (reason: Reason): number => ('part' in reason ? reason.part + (reason.why === 'mix' && reason.part >= 0.5 ? 10 : 0) : 0)

/** Which workflow is in the runs more or less often than before, and makes the average of all of them another one by that alone. */
function mixOf(before: OneTime, after: OneTime, { averageOf, of, was, is }: { averageOf(groups: readonly RunGroup[]): number; of(group: RunGroup): number; was: number; is: number }): Extract<Reason, { why: 'mix' }> | null {
  const [allBefore, allAfter] = [total(before.groups.workflow, of), total(after.groups.workflow, of)]
  const every = [...before.groups.workflow, ...after.groups.workflow.filter((group) => !before.groups.workflow.some((other) => same(group, other)))]
  if (every.length < 2 || allBefore === 0 || allAfter === 0) return null
  const parts = every.map(({ package: name, name: workflow }) => {
    const here = (time: OneTime): RunGroup[] => time.groups.workflow.filter((group) => same(group, { package: name, name: workflow }))
    const [mine, now] = [here(before), here(after)]
    const [shareBefore, shareAfter] = [per(total(mine, of), allBefore), per(total(now, of), allAfter)]
    // one that has no runs in one of the times is taken as it is in the other one
    const [slow, fast] = [averageOf(mine.length > 0 && total(mine, of) > 0 ? mine : now), averageOf(now.length > 0 && total(now, of) > 0 ? now : mine)]
    return { workflow: { package: name, name: workflow }, before: shareBefore, after: shareAfter, part: (shareAfter - shareBefore) * ((slow + fast) / 2 - (was + is) / 2) }
  })
  const whole = parts.reduce((sum, { part }) => sum + part, 0)
  const largest = parts.toSorted((a, b) => b.part * Math.sign(whole) - a.part * Math.sign(whole))[0]!
  return { why: 'mix', ...largest, part: whole }
}

function usesIn(what: 'time' | 'cost', before: OneTime, after: OneTime, runsBefore: number, runsAfter: number): Reason[] {
  const size = (use: UsedInRuns): number => (what === 'time' ? use.tookMs : Number(use.costUsd))
  const was = new Map(before.uses.map((use) => [keyOf(use), use]))
  const is = new Map(after.uses.map((use) => [keyOf(use), use]))
  return [...new Set([...was.keys(), ...is.keys()])].flatMap((key): Reason[] => {
    const [old, now] = [was.get(key), is.get(key)]
    const { package: of, kind, name } = (now ?? old)!
    const use: Used = { package: of, kind, name }
    const [callsBefore, callsAfter] = [per(old?.times ?? 0, runsBefore), per(now?.times ?? 0, runsAfter)]
    if (!old || !now) return [{ why: 'how_often', use, before: callsBefore, after: callsAfter, part: per(now ? size(now) : 0, runsAfter) - per(old ? size(old) : 0, runsBefore) }]
    const [eachBefore, eachAfter] = [per(size(old), old.times), per(size(now), now.times)]
    return [
      { why: 'each_call', use, before: eachBefore, after: eachAfter, now, was: old, part: ((eachAfter - eachBefore) * (callsBefore + callsAfter)) / 2 },
      { why: 'how_often', use, before: callsBefore, after: callsAfter, part: ((callsAfter - callsBefore) * (eachBefore + eachAfter)) / 2 },
    ]
  })
}

function errorsOf(before: OneTime, after: OneTime): Reason[] {
  const [allBefore, allAfter] = [total(before.groups.workflow, ({ runs }) => runs), total(after.groups.workflow, ({ runs }) => runs)]
  const codes = [...after.groups.error, ...before.groups.error.filter((group) => !after.groups.error.some((other) => same(group, other)))]
  const errors = codes.map(({ package: of, name }): Reason => {
    const count = (time: OneTime): number => total(time.groups.error.filter((group) => same(group, { package: of, name })), ({ errors: bad }) => bad)
    const [shareBefore, shareAfter] = [per(count(before), allBefore), per(count(after), allAfter)]
    return { why: 'error', error: { package: of, name }, before: shareBefore, after: shareAfter, runs: count(after), part: shareAfter - shareBefore }
  })
  const fails = after.uses.flatMap((now): Reason[] => {
    const old = before.uses.find((use) => keyOf(use) === keyOf(now))
    const [shareBefore, shareAfter] = [per(old?.errors ?? 0, old?.times ?? 0), per(now.errors, now.times)]
    return now.errors > 0 && shareAfter > 2 * shareBefore ? [{ why: 'calls_fail', use: { package: now.package, kind: now.kind, name: now.name }, before: shareBefore, after: shareAfter, calls: now.errors }] : []
  })
  return [...errors, ...fails.toSorted((a, b) => (b.why === 'calls_fail' && a.why === 'calls_fail' ? b.calls - a.calls : 0)).slice(0, 2)]
}

/** The releases that have runs since and had almost none before, and whether the change is in them alone. */
function releasesOf(before: OneTime, after: OneTime, averageOf: (groups: readonly RunGroup[]) => number, change: number): ReleaseReason[] {
  const all = total(after.groups.release, ({ runs }) => runs)
  return after.groups.release.flatMap((release): ReleaseReason[] => {
    const earlier = before.groups.release.find((other) => same(release, other))
    if (release.runs < ENOUGH || release.runs < all / 20 || (earlier !== undefined && earlier.runs > release.runs / 4)) return []
    const ofPackage = (time: OneTime): RunGroup[] => time.groups.release.filter((other) => other.package === release.package && !same(release, other))
    const others = ofPackage(after)
    if (total(others, ({ runs }) => runs) < ENOUGH) return [{ release, is: 'only', others: [] }]
    const was = ofPackage(before)
    if (total(was, ({ runs }) => runs) === 0 || change === 0) return []
    const [old, theirs, mine] = [averageOf(was), averageOf(others), averageOf([release])]
    // in the direction in which all runs together went
    const [moved, movedToo] = [(mine - old) * Math.sign(change), (theirs - old) * Math.sign(change)]
    if (moved <= 0) return []
    return [{ release, is: movedToo < moved / 2 ? 'alone' : 'with_all', others }]
  }).toSorted((a, b) => b.release.runs - a.release.runs).slice(0, 3)
}

function compareCounts(before: OneTime, after: OneTime): Compares {
  const count = (time: OneTime, groups: readonly RunGroup[]): number => per(total(groups, ({ runs }) => runs), time.days)
  const [was, is] = [count(before, before.groups.workflow), count(after, after.groups.workflow)]
  const change = is - was
  const parts = (['workflow', 'start'] as const).flatMap((of) => {
    const every = [...after.groups[of], ...before.groups[of].filter((group) => !after.groups[of].some((other) => same(group, other)))]
    if (every.length < 2) return []
    return every.map(({ package: name, name: called }): Extract<Reason, { why: 'more_runs' }> => {
      const own = (time: OneTime): number => count(time, time.groups[of].filter((group) => same(group, { package: name, name: called })))
      const [old, now] = [own(before), own(after)]
      return { why: 'more_runs', of, group: { package: name, name: called }, before: old, after: now, part: now - old }
    })
  })
  const reasons = change === 0 ? [] : parts.map((reason) => ({ ...reason, part: reason.part / change })).filter(({ part }) => part >= LEAST_PART).toSorted((a, b) => b.part - a.part)
  return { before: was, after: is, reasons: reasons.slice(0, MOST), releases: [] }
}
