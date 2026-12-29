/** Apart from `ComputerView.tsx`, which is loaded with the page about a computer. */
import type { RunEventView } from './types.ts'

/** Whether a run has such a page at all. */
export const hasComputer = (steps: Readonly<Record<string, { kind: string }>>, events: readonly RunEventView[]): boolean =>
  Object.values(steps).some(({ kind }) => kind === 'computer') || events.some(({ event }) => event.type === 'computer.opened')
