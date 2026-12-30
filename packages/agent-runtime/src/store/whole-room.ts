/**
 * The storage of a whole Runtime, when somebody runs it for others and it has a limit (RDY-8, docs/agents/hosted-runtime.md#limits). What is at work goes on without asking, with everything that it makes. Only what
 * would begin asks: a run, a message to an agent, a file that somebody hands in.
 */
export interface WholeRoom {
  /** Whether so many bytes more have room. Without a number: whether anything has. */
  hasRoom(bytes?: number): boolean
}

/** The word is part of the API, so it never changes. */
export const RUNTIME_FULL = {
  kind: 'refused',
  reason: 'runtime_full',
  message: 'The storage of this Runtime is full, so nothing new begins. What is at work goes on. Whoever looks after the Runtime can delete old runs and files, or order more room.',
} as const
