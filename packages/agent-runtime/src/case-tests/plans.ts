/** How the runs of a set are drawn out of all that somebody has found (EVA-6). The lot is the digest of the number of a run, so it says nothing about what came of it, and draws the same each time. */

/**
 * `lot`: as many as fit, by lot. `results`: as many of each result. `reasons`: as many for each reason for which judges gave low marks. `kinds`: one of each kind of case. `marked`: only those about
 * which a person has said that they are good or not. `corrected`: only those in which a person has put something right.
 */
export const SET_PLANS = ['lot', 'results', 'reasons', 'kinds', 'marked', 'corrected'] as const
export type SetPlan = (typeof SET_PLANS)[number]

/** A run of which a test can be made. */
export interface Candidate {
  id: string
  workflow: string
  /** Of the step with which it ended, or how it stands when there is none. */
  result: string
  /** The agents and tools that it used. */
  uses: readonly string[]
  isMarked: boolean
  isCorrected: boolean
}

/** One of each group after the other, so that a small one is not lost beside a large one. */
function evenly<T>(all: readonly T[], keyOf: (one: T) => string): T[] {
  const groups = [...Map.groupBy(all, keyOf).values()]
  const most = Math.max(0, ...groups.map(({ length }) => length))
  return Array.from({ length: most }, (_, at) => groups.flatMap((group) => (at < group.length ? [group[at]!] : []))).flat()
}

/** All that this plan would take, in the order in which it takes them. `candidates`: in the order of the lot. `reasons`: for each run the first reason for which it got a low mark. */
export function drawn(plan: SetPlan, candidates: readonly Candidate[], reasons: ReadonlyMap<string, string> = new Map()): string[] {
  const ids = (all: readonly Candidate[]): string[] => all.map(({ id }) => id)
  switch (plan) {
    case 'lot': return ids(candidates)
    case 'results': return ids(evenly(candidates, ({ workflow, result }) => JSON.stringify([workflow, result])))
    case 'reasons': return ids(evenly(candidates, ({ id }) => reasons.get(id) ?? ''))
    case 'kinds': return ids([...Map.groupBy(candidates, ({ workflow, result, uses }) => JSON.stringify([workflow, result, [...uses].sort()])).values()].map(([first]) => first!))
    case 'marked': return ids(candidates.filter(({ isMarked }) => isMarked))
    case 'corrected': return ids(candidates.filter(({ isCorrected }) => isCorrected))
  }
}
