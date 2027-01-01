/** How somebody who waits hears what becomes of a run, without asking the database again and again. */
import type { Runtime } from '../runtime.ts'

/** When no news came for so long, it is looked at once more. */
const LOOK_AGAIN_MS = 10_000
type Base = Pick<Runtime, 'programs'>
interface Place {
  area: string
  run: string
}

/** Calls `look` now, and each time when there may be something new, one after the other. True ends it. */
export function following({ programs: { news } }: Base, { area, run }: Place, look: () => Promise<boolean>, failed: (error: unknown) => void): { close(): void } {
  let [isOpen, isLooking, isMore] = [true, false, false]
  let again: NodeJS.Timeout | undefined
  const close = (): void => {
    isOpen = false
    clearTimeout(again)
    follower.close()
  }
  const wake = async (): Promise<void> => {
    isMore = true
    if (isLooking) return
    isLooking = true
    clearTimeout(again)
    try {
      while (isMore && isOpen) {
        isMore = false
        if (await look()) close()
      }
    } catch (error) {
      close()
      failed(error)
    } finally {
      isLooking = false
      if (isOpen) again = setTimeout(() => void wake(), LOOK_AGAIN_MS)
    }
  }
  const follower = news.follow(area, run, () => void wake())
  void wake()
  return { close }
}

export interface Until<Seen> {
  look(): Promise<Seen>
  isEnough(seen: Seen): boolean
  /** After so long it is given as it is. */
  longestMs: number
  /** Of the request. Whoever has gone waits for nothing. */
  signal: AbortSignal
}

/** What `look` sees as soon as it is enough, or as it is after a while and when this program ends. */
export async function whenEnough<Seen>(runtime: Base, place: Place, { look, isEnough, longestMs, signal }: Until<Seen>): Promise<Seen> {
  const { closing } = runtime.programs
  return await new Promise<Seen>((resolve, reject) => {
    let last: { seen: Seen } | null = null
    const done = (then: () => void) => {
      clearTimeout(late)
      line.close()
      closing.removeEventListener('abort', stop)
      signal.removeEventListener('abort', stop)
      then()
    }
    const stop = (): void => done(() => (last ? resolve(last.seen) : void look().then(resolve, reject)))
    const late = setTimeout(stop, longestMs)
    const line = following(runtime, place, async () => {
      const seen = await look()
      last = { seen }
      if (!isEnough(seen)) return false
      done(() => resolve(seen))
      return true
    }, (error) => done(() => reject(error)))
    closing.addEventListener('abort', stop)
    signal.addEventListener('abort', stop)
    if (closing.aborted || signal.aborted) stop()
  })
}
