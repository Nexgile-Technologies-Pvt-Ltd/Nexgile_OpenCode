/** The time. A part that needs it takes a `Clock`, so that a test decides what time it is (`ManualClock`). */
export interface Clock {
  /**
   * The time of this moment. It can go backwards, when the clock of the machine is corrected: no order may rest on it.
   *
   * - Repeat: each call may give another time.
   * - Restart: nothing is kept. Inside of a run, take `DurableContext.now`, which gives the same time again.
   * - Cancel: does not concern it.
   */
  now(): Date

  /**
   * Resolves once `now()` is `time` or later, at once when it is already.
   *
   * - Repeat: each call waits for itself.
   * - Restart: a wait is lost with the process. Inside of a run, take `DurableContext.sleepUntil`.
   * - Cancel: when `signal` is aborted, it rejects with the reason of the signal, and holds no timer any more.
   */
  waitUntil(time: Date, signal?: AbortSignal): Promise<void>
}
