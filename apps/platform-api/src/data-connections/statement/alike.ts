/**
 * Whether two statements are the same (check.ts): the one that somebody wrote, and the one that we send in its place. Whatever differs between them was not looked at, so it is refused.
 */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Part = { [key: string]: Json }
const isPart = (value: Json): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What the parts of one are called, without where they stand in the text. */
const namesOf = (part: Part): string[] => Object.keys(part).filter((name) => name !== 'span' && name !== 'token' && !name.endsWith('_token'))
/** Two statements, or parts of them, that are the same and only laid out in another way. It ends at the first thing that differs. */
export function isAlike(one: Json, other: Json): boolean {
  if (Array.isArray(one)) return Array.isArray(other) && one.length === other.length && one.every((part, at) => isAlike(part, other[at]!))
  if (!isPart(one) || !isPart(other)) return one === other
  const [names, others] = [namesOf(one), namesOf(other)]
  return names.length === others.length && names.every((name, at) => name === others[at] && isAlike(one[name]!, other[name]!))
}
