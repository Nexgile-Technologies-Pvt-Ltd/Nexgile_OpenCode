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
 * Saves settings that are sent whole, each field of which says something by itself. When somebody else saved them meanwhile, what
 * this person changed in `base` is done again in the settings as they are now (`merge`), and those are sent.
 */
export async function saveSettings<T extends object, R>(mine: T, base: T, send: (value: T, expected: T) => Promise<R>, merge: (mine: T, base: T, theirs: T) => T = mergeSettings): Promise<R> {
  let value = mine
  let expected = base
  for (let again = 3; ; again--) {
    try {
      return await send(value, expected)
    } catch (error) {
      const now = settingsNow<T>(error)
      if (!now || again === 0) throw error
      value = merge(mine, base, now)
      expected = now
    }
  }
}

/** The same for a list: entry by entry. */
export const saveList = <T extends string, R>(mine: readonly T[], base: readonly T[], send: (list: T[], expected: T[]) => Promise<R>): Promise<R> => saveSettings<T[], R>([...mine], [...base], send, mergeLists)
