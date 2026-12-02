/**
 * Dropping steered messages the host took back (a Stop before the model read them).
 *
 * The host returns those messages to the person's message box, so they must leave the Pi SDK's
 * steering queue: `abort()` keeps the queue, and the SDK would deliver them with the next prompt.
 * The SDK clears its queue only whole (`clearQueue()`, "useful for restoring to editor when user
 * aborts"), so every other queued message is put back in its order: steers the host did not take,
 * and follow-ups (a prompt sent while the SDK was still streaming).
 */

/** The parts of the Pi SDK's AgentSession this needs. */
export interface SteerQueueSession {
  getSteeringMessages(): readonly string[]
  clearQueue(): { steering: string[]; followUp: string[] }
  steer(text: string): Promise<unknown>
  followUp(text: string): Promise<unknown>
}

/**
 * Remove each given text once from the session's steering queue, keeping everything else.
 * Returns how many were removed (0 when none of them is queued: nothing is touched).
 */
export async function dropSteers(session: SteerQueueSession, texts: readonly string[]): Promise<number> {
  const queued = session.getSteeringMessages()
  const toDrop = new Map<string, number>()
  for (const text of texts) {
    if (queued.includes(text)) toDrop.set(text, (toDrop.get(text) ?? 0) + 1)
  }
  if (toDrop.size === 0) return 0
  const { steering, followUp } = session.clearQueue()
  let removed = 0
  const keep: string[] = []
  for (const text of steering) {
    const count = toDrop.get(text) ?? 0
    if (count > 0) {
      toDrop.set(text, count - 1)
      removed++
    } else {
      keep.push(text)
    }
  }
  for (const text of keep) await session.steer(text)
  for (const text of followUp) await session.followUp(text)
  return removed
}

/**
 * Steers that reach the server while no Pi session will run the coming prompt: the subprocess is still
 * starting (a person writing to a thread in its first seconds), or the session is being made again
 * for new tools. They used to be dropped ("Steer ignored") while the host counted them as delivered.
 * They wait here and go to the session the next prompt runs on, before that prompt starts, so the SDK
 * reads them at the start of its loop, right after the prompt. A take-back (`drop_steers`) drops them
 * here as it does from a session's queue.
 */
export class WaitingSteers {
  private texts: string[] = []

  get size(): number {
    return this.texts.length
  }

  add(text: string): void {
    this.texts.push(text)
  }

  /** What a session about to be disposed still has queued, kept for the next one. */
  keepFrom(session: Pick<SteerQueueSession, 'getSteeringMessages'>): void {
    this.texts.push(...session.getSteeringMessages())
  }

  /** Removes each given text once; returns the texts that were not waiting here. */
  drop(texts: readonly string[]): string[] {
    const rest: string[] = []
    for (const text of texts) {
      const at = this.texts.indexOf(text)
      if (at >= 0) this.texts.splice(at, 1)
      else rest.push(text)
    }
    return rest
  }

  /** Hands every waiting steer to `session`, in the order they came. Returns how many. */
  async deliverTo(session: Pick<SteerQueueSession, 'steer'>): Promise<number> {
    const texts = this.texts
    this.texts = []
    for (const text of texts) await session.steer(text)
    return texts.length
  }
}
