/** What the program ends with. Scripts depend on them: a number keeps its meaning (docs/terminal/README.md). */
export const EXIT = {
  done: 0,
  /** The model, the engine or a command of the program failed */
  failed: 1,
  /** The program was called in a way that it does not know */
  usage: 2,
  /** A limit of steps or of cost was reached before the work was done */
  limit: 3,
  /** The work ended, and something in it was not allowed because nobody was there to be asked */
  refused: 4,
  /** No model can be used: no key is set up */
  noModel: 5,
  /** Ctrl+C, or a signal */
  interrupted: 130,
} as const

export type ExitCode = (typeof EXIT)[keyof typeof EXIT]

/** The work itself failed; the message says why, and nothing more is known. */
export class FailedError extends Error {}
