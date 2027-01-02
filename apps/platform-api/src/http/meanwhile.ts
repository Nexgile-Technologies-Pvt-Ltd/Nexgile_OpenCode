/** Two people change the same words or the same list: the second one is told, or both changes hold, and nothing is overwritten in silence (#2215, #2523). */
import { ApiError } from './errors.ts'

const changedMeanwhile = (now: object) => new ApiError('conflict', 'Somebody else changed this meanwhile. Look at it again.', { details: { reason: 'changed_meanwhile', now } })

/**
 * `was`: what the person saw of the fields that they change. When somebody else has written something else into one of them since, this refuses with what stands there `now`. A field that
 * already says what the person wants is no conflict: that is also a request which came twice. Call it when the row is held.
 */
export function refuseOverwriting<Fields extends object>(now: Fields, to: Partial<Fields>, was: Partial<Fields> | undefined): void {
  const same = (one: unknown, other: unknown) => Bun.deepEquals(one ?? null, other ?? null)
  const others = (Object.keys(was ?? {}) as Array<keyof Fields>).filter((field) => to[field] !== undefined && was![field] !== undefined && !same(now[field], was![field]) && !same(now[field], to[field]))
  if (others.length > 0) throw changedMeanwhile(Object.fromEntries(others.map((field) => [field, now[field]])))
}

/**
 * A list of ids that two people change, sent whole: what is there `now`, without what this person took out and with what they put in. Without `was`, or when nobody else changed it, it is
 * `to`, in its order. When both changes together leave too few or too many, this refuses as {@link refuseOverwriting} does.
 */
export function idsOfBoth(field: string, now: readonly string[], to: readonly string[], was: readonly string[] | undefined, room: { min?: number; max: number }): string[] {
  const ids = (list: readonly string[]) => [...new Set(list.map((id) => id.toLowerCase()))]
  const [there, wanted, seen] = [ids(now), ids(to), ids(was ?? now)]
  if (!was || (there.length === seen.length && there.every((id) => seen.includes(id)))) return wanted
  const kept = there.filter((id) => wanted.includes(id) || !seen.includes(id))
  const both = [...kept, ...wanted.filter((id) => !seen.includes(id) && !kept.includes(id))]
  if (both.length < (room.min ?? 0) || both.length > room.max) throw changedMeanwhile({ [field]: there })
  return both
}
