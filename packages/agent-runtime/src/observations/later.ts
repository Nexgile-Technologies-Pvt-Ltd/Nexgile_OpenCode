/**
 * Which of several answers takes the place of which. A later answer takes the place of an earlier one for whoever has seen both, and for
 * everybody when the runs that belong together have changed something themselves between the two: then nobody goes on with what was before.
 *
 * An action can rest on 100,000 answers, and the whole program waits while it is computed on which of them it does. So nobody compares each
 * answer with each other one: they are gone through once, the last one first, and what the later ones show is remembered.
 */
import type { Observation, SeenBy } from '../contracts/index.ts'

type Moment = Pick<Observation, 'observationId' | 'at'>

/** Who has seen what. `seenBy` as in `ActionRequest`. */
export class Eyes {
  private readonly own: readonly number[]

  /** `own`: when the runs that belong together have changed something themselves. */
  constructor(private readonly seenBy?: SeenBy, own: readonly Date[] = []) {
    this.own = own.map((at) => at.getTime()).sort((a, b) => a - b)
  }

  /** Undefined: whoever asks, who has seen all the others too. */
  of({ observationId }: Moment): string | undefined {
    return this.seenBy?.[observationId]
  }

  /** Whether one of the own changes was made then. Both ends count. */
  hasChanged(from: number, to: number): boolean {
    let [low, high] = [0, this.own.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.own[middle]! < from) low = middle + 1
      else high = middle
    }
    return low < this.own.length && this.own[low]! <= to
  }
}

/** What the answers show that came later. The answers are added from the last one to the first one. */
export class Later {
  /** By what they show; null: that there is one at all. */
  private readonly shown = new Map<string | null, { byWhoAsks: boolean; by: Set<string>; last: number }>()

  constructor(private readonly eyes: Eyes) {}

  /** Whether one of those that were added takes the place of this one, and shows it. Null: whatever it shows. */
  has(one: Moment, what: string | null): boolean {
    const known = this.shown.get(what)
    if (!known) return false
    const who = this.eyes.of(one)
    return known.byWhoAsks || (who !== undefined && known.by.has(who)) || this.eyes.hasChanged(Date.parse(one.at), known.last)
  }

  add(one: Moment, what: Iterable<string>): void {
    const [who, at] = [this.eyes.of(one), Date.parse(one.at)]
    for (const each of [null, ...what]) {
      const known = this.shown.get(each) ?? { byWhoAsks: false, by: new Set<string>(), last: at }
      this.shown.set(each, known)
      if (who === undefined) known.byWhoAsks = true
      else known.by.add(who)
      known.last = Math.max(known.last, at)
    }
  }
}
