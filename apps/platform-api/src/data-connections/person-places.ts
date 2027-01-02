/**
 * A person has three places at a source (`PERSON_AT_ONCE` of ask.ts). Whoever wants a fourth one waits here, and looks again as soon as a question of this person ends in this copy of the service: most of
 * them take some milliseconds, and the small ones beside an answer come many at a time. What ends in another copy is found by the clock.
 */
const LOOK_EVERY_MS = 400

/** By the source and the person, first come first. */
const lines = new Map<string, Array<() => void>>()

export const placeOf = (connectionId: string, userId: string): string => `${connectionId} ${userId}`

/** A question of this person there has ended. */
export const placeIsFree = (place: string): void => lines.get(place)?.shift()?.()

/** Looks until the answer is another one than that all places are taken. */
export async function untilPlace<T>(place: string, look: () => Promise<T | 'full'>, everyMs = LOOK_EVERY_MS): Promise<T> {
  for (;;) {
    const { promise: called, resolve } = Promise.withResolvers<void>()
    let isCalled = false
    const call = (): void => { isCalled = true; resolve() }
    const line = lines.get(place) ?? []
    lines.set(place, line)
    // it stands in the line before it looks, so that a place that becomes free meanwhile is not missed
    line.push(call)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const found = await look()
      if (found !== 'full') return found
      timer = setTimeout(resolve, everyMs)
      await called
      isCalled = false
    } finally {
      clearTimeout(timer)
      const at = line.indexOf(call)
      if (at >= 0) line.splice(at, 1)
      // it was called and did not need it: the place is for the next one
      if (isCalled) placeIsFree(place)
      if (line.length === 0 && lines.get(place) === line) lines.delete(place)
    }
  }
}

/** So many wait now. */
export const waitingFor = (place: string): number => lines.get(place)?.length ?? 0
