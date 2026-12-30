/**
 * Many people have pages of one project open at the same time, and each page hears of each change. A page then reads again what
 * it shows, which is 2 to 28 questions to the server. With fifty pages one approval was 1,250 questions within a quarter of
 * a second: everybody waited for four seconds (measured on four cores, 29 December 2026), and with three people typing the fifty
 * of an office asked more than the edge takes from one address in a minute (`infra/cloudflare/staging/app/wrangler.jsonc`), so
 * all of them read "Too many requests".
 *
 * So the server says with an event how many pages hear it (`pages`; left out while they are few, and for a change of the
 * person's own), and a page of a crowd
 *
 * - tells its subscribers a moment later, each page at another one (`CROWD_SPREAD_MS`),
 * - puts together what comes soon after that, longer the more pages there are: all pages of a project together then ask
 *   about as often, whether twenty or fifty are open. Text that somebody types waits longest: it changes every ten seconds for as long
 *   as they type, and whoever is in the same document has it from the editor.
 *
 * Nothing is lost by it: what waits is told, only later, and the same change of the same thing once. A subscriber that shows just
 * the thing that changed and asks little hears of it at once (`atOnce` of `subscribeProjectEvents`).
 */
import type { ProjectEvent } from './events.ts'

/** For each page that hears a change: how much later the last of them tells it. */
export const CROWD_SPREAD_MS = 80
export const CROWD_SPREAD_MAX_MS = 5_000
/**
 * For each page: how long a page that has told something keeps the next. Fifty people of whom five type and one does something
 * every three seconds then ask some 3,700 times a minute; it was 15,000, and each question waited 4.7 seconds.
 */
export const CROWD_GAP_MS = 150
export const CROWD_GAP_MAX_MS = 10_000
/** The same for text that is typed. */
export const CROWD_TYPING_GAP_MS = 450
export const CROWD_TYPING_GAP_MAX_MS = 30_000

/** The verb of a document's new text, which comes again and again while somebody types. */
const TYPED = 'specs.document.changed'

/** What waits to be told: an event, or null for "something that agents do changed". */
export type Heard = ProjectEvent | null

export interface CrowdClock {
  now(): number
  after(ms: number, run: () => void): () => void
  random(): number
}

const CLOCK: CrowdClock = {
  now: () => Date.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
  random: Math.random,
}

export interface CrowdPace {
  /** `pages`: how many hear it; undefined when they are few, and then it is told at once, with all that waits. */
  hear(what: Heard, pages: number | undefined): void
  close(): void
}

/** Two events about the same change of the same thing: the later one says all that the earlier one said. */
const sameChange = (what: Heard): string => (what === null ? '' : [what.type, what.verb, what.objectId, what.documentId ?? ''].join(' '))

export function crowdPace(tell: (what: Heard) => void, clock: CrowdClock = CLOCK): CrowdPace {
  const waiting = new Map<string, Heard>()
  let toldAt = Number.NEGATIVE_INFINITY
  let due: { at: number; stop: () => void } | null = null

  const tellAll = () => {
    due?.stop()
    due = null
    toldAt = clock.now()
    const all = [...waiting.values()]
    waiting.clear()
    for (const what of all) tell(what)
  }

  return {
    hear(what, pages) {
      const key = sameChange(what)
      waiting.delete(key)
      waiting.set(key, what)
      if (pages === undefined) return tellAll()
      const now = clock.now()
      const gap = what?.verb === TYPED ? Math.min(pages * CROWD_TYPING_GAP_MS, CROWD_TYPING_GAP_MAX_MS) : Math.min(pages * CROWD_GAP_MS, CROWD_GAP_MAX_MS)
      const at = Math.max(now + clock.random() * Math.min(pages * CROWD_SPREAD_MS, CROWD_SPREAD_MAX_MS), toldAt + gap)
      if (due && due.at <= at) return
      due?.stop()
      due = { at, stop: clock.after(at - now, tellAll) }
    },
    close() {
      due?.stop()
      due = null
      waiting.clear()
    },
  }
}
