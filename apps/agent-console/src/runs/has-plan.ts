/** Apart from `plan.ts`, which is loaded with the page about a plan. */
import type { RunEventView } from './types.ts'

/** Whether a run has such a page at all. */
export const hasPlan = (steps: Readonly<Record<string, { kind: string }>>, events: readonly RunEventView[]): boolean =>
  Object.values(steps).some(({ kind }) => kind === 'plan') || events.some(({ event }) => event.type === 'plan.made')
