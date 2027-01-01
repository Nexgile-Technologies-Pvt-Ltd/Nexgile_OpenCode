/**
 * What this person has seen of the tour of Cowork (LST-6). Two parts of the page ask for it: the tour, in the shell, and the line in an empty chat, which the shared app draws in a root of
 * its own. So it is asked for once, and the line leaves as soon as the tour was taken or the line was closed.
 */
import type { CoworkTourName, StudioTourLeft, StudioToursSeen } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'

export interface CoworkToursSeen {
  subscribe(tell: () => void): () => void
  /** Whether the person knows of the tour. Null: that is not known, and then nobody is told anything. */
  knows(): boolean | null
  read(): Promise<StudioToursSeen>
  keep(tour: CoworkTourName, left: StudioTourLeft): Promise<void>
  /** Begins the tour, also when the part that walks it is still on its way. */
  ask(tour: CoworkTourName): void
  onAsked(take: (tour: CoworkTourName) => void): () => void
}

type Client = Pick<typeof platform, 'call'>

export function createToursSeen(client: Client, orgId: string): CoworkToursSeen {
  let knows: boolean | null = null
  let asked: CoworkTourName | null = null
  let taker: ((tour: CoworkTourName) => void) | null = null
  let reading: Promise<StudioToursSeen> | null = null
  /** What was kept since then: the page of a tour is left and opened again without asking twice. */
  const kept = new Map<string, StudioTourLeft>()
  const listeners = new Set<() => void>()
  const say = (next: boolean): void => {
    // what was pressed while the answer was on its way counts
    if (knows === true || knows === next) return
    knows = next
    for (const tell of [...listeners]) tell()
  }
  const read = (): Promise<StudioToursSeen> => {
    reading ??= client.call('coworkTours.list', { params: { orgId } }).then((seen) => {
      // whoever wants no tour to come by itself is not told of one either
      say(seen.quiet || seen.tours.length > 0)
      return seen
    }, (error: unknown) => {
      // asked again with the next page that needs it
      reading = null
      throw error
    })
    return reading.then(({ tours, quiet }) => ({
      tours: [...tours.filter(({ tour }) => !kept.has(tour)), ...[...kept].map(([tour, { step, address }]) => ({ tour, step, address }))],
      quiet: quiet || [...kept.values()].some((left) => left.quiet === true),
    }))
  }
  return {
    subscribe(tell) {
      listeners.add(tell)
      read().catch(() => { /* Nobody is told of the tour; it is in the Help menu. */ })
      return () => void listeners.delete(tell)
    },
    knows: () => knows,
    read,
    async keep(tour, body) {
      say(true)
      kept.set(tour, body)
      await client.call('coworkTours.keep', { params: { orgId, tour }, body })
    },
    ask(tour) {
      say(true)
      if (taker) taker(tour)
      else asked = tour
    },
    onAsked(take) {
      taker = take
      if (asked !== null) take(asked)
      asked = null
      return () => {
        if (taker === take) taker = null
      }
    },
  }
}

const all = new Map<string, CoworkToursSeen>()
/** One for each person and organisation: another person can sign in in the same window. */
export function toursSeenOf(userId: string, orgId: string): CoworkToursSeen {
  const key = `${userId}:${orgId}`
  const known = all.get(key) ?? createToursSeen(platform, orgId)
  all.set(key, known)
  return known
}
