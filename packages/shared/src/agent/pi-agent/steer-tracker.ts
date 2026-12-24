/**
 * Which messages steered into a running Pi turn the model has not read yet.
 *
 * A message sent while a Pi turn runs goes to the subprocess as a steer, where the Pi SDK keeps it
 * in its steering queue until the agent loop reads it (after the current reply or tool calls). The
 * SDK reports that queue with `queue_update` events: on queueing, when the loop takes a message,
 * and when the queue is cleared. A steer seen in the queue and gone from it later was delivered;
 * one still there, or not seen yet, was not. A Stop hands the undelivered ones back to the host,
 * which returns them to the person's message box, and the end of the turn does too (chat.ts), after
 * which the host starts a turn with them, as the Claude backend's PendingSteers does.
 */

import type { PendingSteer } from '../backend/types.ts'

interface TrackedSteer extends PendingSteer {
  /** The exact text sent to the subprocess, as its steering queue holds it */
  text: string
  /** Seen in the SDK's steering queue at least once */
  queued: boolean
}

export class PiSteerTracker {
  private steers: TrackedSteer[] = []

  /** A steer was sent to the subprocess. */
  sent(steer: PendingSteer & { text: string }): void {
    this.steers.push({ ...steer, queued: false })
  }

  /**
   * The SDK's steering queue as it is now. Each tracked steer found there is queued; a queued one
   * no longer there was read by the model. One not seen yet is still on its way.
   */
  queueUpdate(steering: unknown): void {
    if (!Array.isArray(steering)) return
    const left = new Map<string, number>()
    for (const text of steering) {
      if (typeof text === 'string') left.set(text, (left.get(text) ?? 0) + 1)
    }
    this.steers = this.steers.filter(steer => {
      const count = left.get(steer.text) ?? 0
      if (count > 0) {
        left.set(steer.text, count - 1)
        steer.queued = true
        return true
      }
      return !steer.queued
    })
  }

  /** The steers the model has not read, oldest first; tracking starts again empty. */
  take(): Array<PendingSteer & { text: string }> {
    const taken = this.steers.map(({ queued: _queued, ...steer }) => steer)
    this.steers = []
    return taken
  }

  /** A new turn: nothing from an earlier one is pending. */
  reset(): void {
    this.steers = []
  }

  get size(): number {
    return this.steers.length
  }
}
