/**
 * How often the model may still be asked in this run (a sub-task's `maxTurns`, `nexgile -p --max-steps`). The host counts the
 * same turns and stops the run at the first one too many, but the agent loop sends that request at once, before the host's stop
 * arrives, and it would be paid for. So the request past the limit waits here until the stop is there; one that the host lets go
 * after all is sent when the wait ends, as with the error limit (mistake-limit-gate.ts).
 */
export interface StepLimitGate {
  /** A new prompt, with the steps that it may take; undefined: no limit. */
  begin(steps: number | undefined): void
  /** The agent loop begins a turn: one request to the model and its tool calls. */
  note(): void
  /** Resolves when the next request may go out, or the run was stopped. */
  wait(): Promise<void>
  /** The host stopped the run: nothing waits any more. */
  letGo(): void
}

export function createStepLimitGate(holdMs = 5_000): StepLimitGate {
  let left = Infinity
  let release: (() => void) | undefined
  const letGo = (): void => { release?.() }
  return {
    begin(steps) {
      letGo()
      left = steps ?? Infinity
    },
    note() {
      left -= 1
    },
    async wait() {
      if (left >= 0) return
      left = Infinity
      const { promise, resolve } = Promise.withResolvers<void>()
      const timer = setTimeout(resolve, holdMs)
      release = resolve
      await promise
      clearTimeout(timer)
      release = undefined
    },
    letGo,
  }
}
