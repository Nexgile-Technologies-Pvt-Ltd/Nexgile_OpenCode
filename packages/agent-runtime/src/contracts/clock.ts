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
   * The time of this machine, where `now()` may be another one: somebody has set the clock of the tests of a package forward. What another
   * system compares with a clock of its own takes this time: a signature, a token. Without it, `now()` is that time (`machineNow` of `../clock`).
   *
   * - Repeat: each call may give another time.
   * - Restart: nothing is kept.
   * - Cancel: does not concern it.
   */
  machineNow?(): Date

  /**
   * Resolves once `now()` is `time` or later, at once when it is already. It is for a time that means something, such as a deadline. Whoever
   * does something every few minutes takes `pause(clock, ms)` of `../clock`: when the clock was a day ahead and is put right, this waits a day.
   * A limit for work that goes on at the same time takes `timeLimit` of `../engine`: the clock of a package test goes forward while a step only waits.
   *
   * - Repeat: each call waits for itself.
   * - Restart: a wait is lost with the process. Inside of a run, take `DurableContext.sleepUntil`.
   * - Cancel: when `signal` is aborted, it rejects with the reason of the signal, and holds no timer any more.
   */
  waitUntil(time: Date, signal?: AbortSignal): Promise<void>
}
