/**
 * Half of a character in the arguments of a tool: a model that stops inside an emoji writes one, and the database takes none in JSON, so the
 * call failed without a reason that the model could act on (#2020). It becomes the sign for "something was here" (U+FFFD).
 */
export function withWholeCharacters(value: unknown): unknown {
  if (typeof value === 'string') return value.isWellFormed() ? value : value.toWellFormed()
  if (Array.isArray(value)) return value.map(withWholeCharacters)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name.toWellFormed(), withWholeCharacters(one)]))
}
