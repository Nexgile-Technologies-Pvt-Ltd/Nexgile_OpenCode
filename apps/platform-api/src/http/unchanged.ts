/**
 * Settings that are sent whole: two people who have the same page open would take out what the other one just saved. A
 * change may say what it was made from (`expected`); when that is not what is stored any more, nothing changes and the
 * answer has the settings as they are, so that the page can put both changes together (`mergeSettings` of apps/web).
 */
import { ApiError } from './errors.ts'

/** The same settings in the same words: the order of fields and of the entries of a list says nothing. */
const words = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => {
    if (Array.isArray(v)) return [...v].map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).sort()
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
    return v
  })

/** 409 `conflict` with `details: { reason: 'settings_changed', current }` when `expected` is given and is not `current`. */
export function requireUnchanged<T extends object>(expected: T | undefined, current: T): void {
  if (expected !== undefined && words(expected) !== words(current)) {
    throw new ApiError('conflict', 'Someone else changed these settings; nothing was changed.', { details: { reason: 'settings_changed', current } })
  }
}
