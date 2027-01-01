/** Two people change the same words of a project, a group or a test set: the second one is told, and nothing is overwritten in silence (#2215). */
import { ApiError } from '../http/errors.ts'

/**
 * `was`: what the person saw of the fields that they change. When somebody else has written something else into one of them since, this refuses with what stands there `now`. A field that
 * already says what the person wants is no conflict: that is also a request which came twice. Call it when the row is held.
 */
export function refuseOverwriting<Fields extends object>(now: Fields, to: Partial<Fields>, was: Partial<Fields> | undefined): void {
  const same = (one: unknown, other: unknown) => JSON.stringify(one ?? null) === JSON.stringify(other ?? null)
  const others = (Object.keys(was ?? {}) as Array<keyof Fields>).filter((field) => to[field] !== undefined && was![field] !== undefined && !same(now[field], was![field]) && !same(now[field], to[field]))
  if (others.length === 0) return
  throw new ApiError('conflict', 'Somebody else changed this meanwhile. Look at it again.', { details: { reason: 'changed_meanwhile', now: Object.fromEntries(others.map((field) => [field, now[field]])) } })
}
