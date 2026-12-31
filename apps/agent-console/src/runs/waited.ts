/** A run that a budget held back, or that stood in line, begins later than somebody started it. */
import type { RunEventView } from './types.ts'

/** The way through the queue takes a moment, also where nothing is held back. */
const AT_ONCE_MS = 5_000

/** When a run began that had to wait first. Null: it began at once, it has not begun yet, or its events do not say it any more. */
export function beganAfterWait(createdAt: string, events: ReadonlyArray<{ at: string; event: Pick<RunEventView['event'], 'type'> }>): string | null {
  const began = events.find(({ event }) => event.type === 'run.started')?.at
  return began !== undefined && Date.parse(began) - Date.parse(createdAt) > AT_ONCE_MS ? began : null
}
