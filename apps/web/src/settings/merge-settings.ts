/**
 * Settings that are sent whole, changed by two people at once. The page sends what it had read (`expected`); when
 * somebody saved meanwhile, the server answers 409 with the settings as they are now (`requireUnchanged` in
 * platform-api), and the page puts this person's changes on top of them and asks to save again.
 */
import { keepEdits, mergeLists } from './keep-edits'

const isList = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string')

/** `theirs`, with what this person changed in `base` done again: the entries of a list one by one, any other field as a whole. */
export function mergeSettings<T extends object>(mine: T, base: T, theirs: T): T {
  const field = <K extends keyof T>(m: T[K], b: T[K], t: T[K]): T[K] => (isList(m) && isList(b) && isList(t) ? (mergeLists(m, b, t) as T[K]) : m)
  return keepEdits(mine, base, theirs, Object.fromEntries(Object.keys(mine).map(key => [key, field])) as { [K in keyof T]: typeof field<K> })
}

/** The settings a 409 `settings_changed` names; null for any other error. */
export function settingsNow<T extends object>(error: unknown): T | null {
  const { code, details } = error && typeof error === 'object' ? (error as { code?: unknown; details?: { reason?: unknown; current?: unknown } }) : {}
  if (code !== 'conflict' || details?.reason !== 'settings_changed' || !details.current || typeof details.current !== 'object') return null
  return details.current as T
}

/**
 * Saves a list that is sent whole. When somebody else saved it meanwhile, what this person added and took out is done
 * again in the list as it is now, and that one is sent.
 */
export async function saveList<R>(mine: readonly string[], base: readonly string[], send: (list: string[], expected: string[]) => Promise<R>): Promise<R> {
  let list = [...mine]
  let expected = [...base]
  for (let again = 3; ; again--) {
    try {
      return await send(list, expected)
    } catch (error) {
      const now = settingsNow<string[]>(error)
      if (!now || again === 0) throw error
      list = mergeLists(mine, base, now)
      expected = now
    }
  }
}
