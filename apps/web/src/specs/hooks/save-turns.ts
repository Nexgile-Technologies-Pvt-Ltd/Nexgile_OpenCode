import { useState } from 'react'

/**
 * The saves of a page whose fields save one by one, one after the other. A field stays usable while another one is on
 * its way: turned off for that moment, it lost the focus (or swallowed the click), and what the person typed next went
 * nowhere, without a word.
 *
 * - Each save starts when those before it are answered.
 * - A save names the version that its field began from. The versions that the page's own saves made since then are no
 *   conflict; one that somebody else made in between still is.
 * - A save that fails is not forgotten when one behind it succeeds: `failed` stays true until all of them are answered.
 */
export class SaveTurns {
  private last: Promise<unknown> = Promise.resolve()
  private waiting = 0
  private hasFailed = false
  private readonly made = new Map<number, number>()

  /** A save is on its way, or waits for its turn. */
  get busy(): boolean {
    return this.waiting > 0
  }

  /** One of the saves that belong together (each began before the one before it was answered) was not stored. */
  get failed(): boolean {
    return this.hasFailed
  }

  /** Runs `save` when it is its turn. It answers whether it was stored. */
  async take(save: () => Promise<boolean>): Promise<boolean> {
    if (!this.busy) this.hasFailed = false
    this.waiting += 1
    const turn = this.last.then(save)
    this.last = turn.catch(() => undefined)
    let isStored = false
    try {
      isStored = await turn
      return isStored
    } finally {
      this.waiting -= 1
      if (!isStored) this.hasFailed = true
    }
  }

  /** The version to name for a field that began from `seen`. */
  version(seen: number): number {
    let version = seen
    for (let next = this.made.get(version); next !== undefined; next = this.made.get(version)) version = next
    return version
  }

  /** A save that named `named` is stored as `stored`. More than one step means that somebody else was there too. */
  stored(named: number, stored: number): void {
    if (stored === named + 1) this.made.set(named, stored)
  }
}

export function useSaveTurns(): SaveTurns {
  const [turns] = useState(() => new SaveTurns())
  return turns
}
