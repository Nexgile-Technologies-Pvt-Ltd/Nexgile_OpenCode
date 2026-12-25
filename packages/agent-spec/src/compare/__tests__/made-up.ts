/** Made-up versions with a known truth: for each case the chance with which a version solves it. */
import { type CaseRuns, compareVersions, type CompareOptions, type RunResult, type Verdict } from '../index.ts'
import { type Random, randomFrom } from '../random.ts'

export const run = (result: RunResult['result'], costUsd: string | null = '0.01', ms = 1000): RunResult => ({ result, costUsd, ms })
/** `runsOf(2, 1)`: two runs that passed and one that failed. */
export const runsOf = (passed: number, failed = 0, couldNotRun = 0): RunResult[] => [
  ...Array.from({ length: passed }, () => run('passed')),
  ...Array.from({ length: failed }, () => run('failed')),
  ...Array.from({ length: couldNotRun }, () => run('could_not_run', null, 0)),
]
/** Cases `c-0`, `c-1`, ... */
export const casesOf = (lists: ReadonlyArray<RunResult[]>): CaseRuns[] => lists.map((runs, i) => ({ caseId: `c-${i}`, runs }))

export interface World {
  cases: number
  /** Runs of each case, in the old and in the new version. */
  runs: [before: number, after: number]
  /** The chances of one case. `draw` gives a number from 0 to 1. */
  chances(draw: () => number): [before: number, after: number]
}

function versions(world: World, random: Random): [CaseRuns[], CaseRuns[]] {
  const draw = random.share
  const [before, after]: [CaseRuns[], CaseRuns[]] = [[], []]
  for (let i = 0; i < world.cases; i++) {
    const [old, now] = world.chances(draw)
    const play = (chance: number, runs: number) => Array.from({ length: runs }, () => run(draw() < chance ? 'passed' : 'failed'))
    before.push({ caseId: `c-${i}`, runs: play(old, world.runs[0]) })
    after.push({ caseId: `c-${i}`, runs: play(now, world.runs[1]) })
  }
  return [before, after]
}

/** How often each answer comes in `comparisons` comparisons of one world, as shares. */
export function answersIn(world: World, comparisons: number, seed: number, options: CompareOptions = {}): Record<Verdict, number> {
  const random = randomFrom(seed)
  const count: Record<Verdict, number> = { better: 0, worse: 0, no_clear_difference: 0, too_few_cases: 0 }
  for (let i = 0; i < comparisons; i++) {
    const [before, after] = versions(world, random)
    count[compareVersions(before, after, { ...options, seed: i }).verdict] += 1 / comparisons
  }
  return count
}

/** Cases from easy to hard, as they are in real work: most are nearly always solved or nearly never. */
const mixed = (draw: () => number) => Math.min(1, Math.max(0, draw() < 0.5 ? 0.85 + 0.15 * draw() : draw()))

export const SAME_WORLDS: Record<string, World> = {
  '100 cases, 1 run, all as hard as a coin': { cases: 100, runs: [1, 1], chances: () => [0.5, 0.5] },
  '100 cases, 1 run, easy and hard ones': { cases: 100, runs: [1, 1], chances: (draw) => { const p = mixed(draw); return [p, p] } },
  '100 cases, 3 runs, easy and hard ones': { cases: 100, runs: [3, 3], chances: (draw) => { const p = mixed(draw); return [p, p] } },
  '100 cases, 3 runs against 5': { cases: 100, runs: [3, 5], chances: (draw) => { const p = mixed(draw); return [p, p] } },
  '100 cases, 1 run against 5': { cases: 100, runs: [1, 5], chances: (draw) => { const p = mixed(draw); return [p, p] } },
  '100 cases, 5 runs, nearly always solved': { cases: 100, runs: [5, 5], chances: () => [0.98, 0.98] },
  '100 cases, 2 runs against 6, nearly always solved': { cases: 100, runs: [2, 6], chances: () => [0.98, 0.98] },
  '20 cases, 3 runs, easy and hard ones': { cases: 20, runs: [3, 3], chances: (draw) => { const p = mixed(draw); return [p, p] } },
  '10 cases, 1 run': { cases: 10, runs: [1, 1], chances: () => [0.7, 0.7] },
  '10 cases, 3 runs against 5': { cases: 10, runs: [3, 5], chances: () => [0.9, 0.9] },
}

/** The new version solves 20 points more of the work. */
export const BETTER_WORLDS: Record<string, World> = {
  '1 run, 60% to 80%': { cases: 100, runs: [1, 1], chances: () => [0.6, 0.8] },
  '1 run, 75% to 95%': { cases: 100, runs: [1, 1], chances: () => [0.75, 0.95] },
  '1 run, one case in five is solved now that never was': { cases: 100, runs: [1, 1], chances: (draw) => { const p = mixed(draw); return draw() < 0.2 / 0.7 ? [0, 0.7] : [p, p] } },
  '3 runs, 60% to 80%': { cases: 100, runs: [3, 3], chances: () => [0.6, 0.8] },
  '3 runs against 5, 60% to 80%': { cases: 100, runs: [3, 5], chances: () => [0.6, 0.8] },
  '3 runs, 50% to 70%': { cases: 100, runs: [3, 3], chances: () => [0.5, 0.7] },
}
/** The hardest one for a single run: all cases are like the throw of a coin. */
export const COIN_WORLD: World = { cases: 100, runs: [1, 1], chances: () => [0.4, 0.6] }
