/**
 * Settings that are sent whole: two people who have the same page open would take out what the other one just saved. A
 * change may say what it was made from (`expected`); when that is not what is stored any more, nothing changes and the
 * answer has the settings as they are, so that the page can put both changes together (`mergeSettings` of apps/web).
 */
import { ApiError } from './errors.ts'

/**
 * The same settings in the same words. The order of fields says nothing, nor does that of a list of ids or names; a field that is
 * left out, null or off is the same. The order of other lists counts: the steps of an approval.
 */
const words = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => {
    if (Array.isArray(v)) return v.every((x) => typeof x === 'string') ? [...v].sort() : v
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v)
          .filter(([, x]) => x !== undefined && x !== null && x !== false)
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      )
    }
    return v
  })

/** 409 `conflict` with `details: { reason: 'settings_changed', current }` when `expected` is given and is not `current`. */
export function requireUnchanged<T extends object>(expected: T | undefined, current: T): void {
  if (expected !== undefined && words(expected) !== words(current)) {
    throw new ApiError('conflict', 'Someone else changed these settings; nothing was changed.', { details: { reason: 'settings_changed', current } })
  }
}

/** For a change of some fields: only those that it changes are compared (`changed`), another person's change of another field stays. */
export function requireFieldsUnchanged<T extends object>(expected: Partial<T> | undefined, current: T, changed: readonly (keyof T)[]): void {
  if (!expected) return
  const only = (of: Partial<T>) => Object.fromEntries(changed.map((key) => [key, of[key]]))
  requireUnchanged(only(expected), only(current))
}
