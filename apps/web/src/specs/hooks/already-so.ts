/**
 * #2231: a save whose answer never came, sent once more. The record is at the next version by then, so the second one is refused as if somebody
 * else had changed it, although it was the same person, and everything that they asked for is there. That is no conflict.
 *
 * It is also none when a colleague wrote just the same meanwhile. Whatever else the record has now comes with the reading that follows.
 */
import { PlatformApiError } from '@nexgile/platform-client'

const isThing = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Whether what stands there is what was asked for. Labels and links are asked for by name, key or id and stand there as records, in any order. */
function isSame(now: unknown, asked: unknown): boolean {
  if (Array.isArray(asked)) {
    if (!Array.isArray(now) || now.length !== asked.length) return false
    return asked.every((one, n) => (isThing(one) ? isSame(now[n], one) : now.some((there) => isSame(there, one))))
  }
  if (isThing(asked)) return isThing(now) && Object.entries(asked).every(([key, value]) => value === undefined || isSame(now[key], value))
  if (typeof asked === 'string' && isThing(now)) return now.id === asked || now.key === asked || now.name === asked
  return now === asked
}

/** Whether `error` refuses `change` only because of the version, and the record as it is now has all of it. */
export function isAlreadySo(error: unknown, change: object): boolean {
  if (!(error instanceof PlatformApiError) || error.code !== 'version_conflict') return false
  const current = isThing(error.details) ? error.details.current : null
  return isThing(current) && isSame(current, change)
}

/** Sends a change, and reads the record instead when it turns out to be stored already. */
export async function sendUnlessSo<T>(change: object, send: () => Promise<T>, read: () => Promise<T>): Promise<T> {
  try {
    return await send()
  } catch (error) {
    if (!isAlreadySo(error, change)) throw error
    return read()
  }
}
