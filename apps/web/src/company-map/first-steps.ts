/** The first steps of the company map (PRV-5), without React: which of the four is done, which one is next, and who can do it. */

export const FIRST_STEPS = ['sources', 'draft', 'decide', 'ask'] as const
export type FirstStepId = (typeof FIRST_STEPS)[number]

/** `next`: the first one that is not done. A later one can be done before it, and then it says so. */
export type FirstStepState = 'done' | 'next' | 'later'

export interface StepFacts {
  /** What this person sees of them. Null: nobody knows it, or it is not said to them. */
  sources: number | null
  entries: number | null
  waiting: number | null
  approved: number | null
  /** Questions that this person asked. */
  asked: number | null
}
export interface FirstStep { id: FirstStepId; state: FirstStepState }

/** With one source there is nothing to bring together: what the map is for begins with two. */
export const SOURCES_TO_BEGIN = 2

export function firstSteps({ sources, entries, approved, asked }: StepFacts): FirstStep[] {
  const isDone: Readonly<Record<FirstStepId, boolean>> = { sources: (sources ?? 0) >= SOURCES_TO_BEGIN, draft: (entries ?? 0) > 0, decide: (approved ?? 0) > 0, ask: (asked ?? 0) > 0 }
  const next = FIRST_STEPS.find((id) => !isDone[id])
  return FIRST_STEPS.map((id) => ({ id, state: isDone[id] ? 'done' : id === next ? 'next' : 'later' }))
}
