/**
 * The profile's error limit (PRV-04, `consecutiveMistakeLimit`) on the Pi side. The host counts
 * failed tool calls and stops the turn at the limit, but the agent loop sends its next request as
 * soon as a tool result is in, before the host's stop arrives. Once the subprocess has seen the limit
 * of failed calls in a row, the next request waits a moment (the host stops the turn meanwhile,
 * aborting it); a request the host lets go after all is sent when the wait ends.
 */

export interface MistakeLimitGate {
  /** A main-agent tool call finished. */
  note(isError: boolean): void
  /** A new prompt starts counting again. */
  reset(): void
  /** Resolves when the next request may go out. */
  wait(): Promise<void>
}

export function createMistakeLimitGate(limit: () => number | undefined, holdMs = 5_000): MistakeLimitGate {
  let failedInARow = 0
  return {
    note(isError) {
      failedInARow = isError ? failedInARow + 1 : 0
    },
    reset() {
      failedInARow = 0
    },
    async wait() {
      const max = limit()
      if (!max || max <= 0 || failedInARow < max) return
      failedInARow = 0
      await new Promise(resolve => setTimeout(resolve, holdMs))
    },
  }
}
