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
  if (typeof asked === 'string' && isThing(now)) return [now.id, now.userId, now.key, now.name].includes(asked)
  return now === asked
}

/** Most routes have a code for it, a few say it as the reason of a conflict. */
const isConflict = (error: unknown): error is PlatformApiError => error instanceof PlatformApiError && (error.code === 'version_conflict' || (error.code === 'conflict' && error.reason === 'changed'))
/** The record as it is now, when the refusal names it. */
const currentOf = (error: PlatformApiError): unknown => (isThing(error.details) ? error.details.current : undefined)

/** Whether `error` refuses `change` only because of the version, and the record that it names has all of it. */
export const isAlreadySo = (error: unknown, change: object): boolean => isConflict(error) && isThing(currentOf(error)) && isSame(currentOf(error), change)

/**
 * Sends a change, and reads the record instead when it turns out to be stored already. Most refusals name the record as it is now; where one
 * does not, the record that is read is asked, or what `of` finds of it: `change` has the names of its fields.
 */
export async function sendUnlessSo<T>(change: object, send: () => Promise<T>, read: (current?: unknown) => Promise<T>, of: (answer: T) => unknown = (answer) => answer): Promise<T> {
  try {
    return await send()
  } catch (error) {
    if (!isConflict(error)) throw error
    const current = currentOf(error)
    if (isThing(current)) {
      if (!isSame(current, change)) throw error
      return read(current)
    }
    let answer: T
    try {
      answer = await read()
    } catch {
      throw error
    }
    if (!isSame(of(answer), change)) throw error
    return answer
  }
}
