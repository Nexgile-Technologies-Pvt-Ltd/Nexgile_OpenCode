/**
 * A list that two people change at the same moment keeps what both did (#2523): `now` as it is, without what this person took out of the list
 * they saw, and with what they put in. Without `was` a program said what the list is from now on.
 */
export function withBoth<T>(now: readonly T[], to: readonly T[], was: readonly T[] | undefined): T[] {
  if (!was) return [...to]
  const [saw, wants] = [new Set(was), new Set(to)]
  return [...new Set([...now.filter((one) => wants.has(one) || !saw.has(one)), ...to.filter((one) => !saw.has(one))])]
}
