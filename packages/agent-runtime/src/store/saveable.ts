/** Text that PostgreSQL does not take: with the sign 0, or with half of a character. Who takes text from outside looks here first, or the write fails. */

export const isSaveable = (text: string): boolean => !text.includes('\0') && text.isWellFormed()

/** The same text with a sign for each that PostgreSQL does not take. For words about a value, such as an error; never for the value itself. */
export const madeSaveable = (text: string): string => text.replaceAll('\0', '\uFFFD').toWellFormed()

interface Place {
  value: unknown
  name: string
  within: Place | null
}

/**
 * The names from the outside to the first text in `value` that cannot be saved, which can be the name of a field itself. Null: there is
 * none. It does not call itself, because what comes from outside can be very deep.
 */
export function unsaveableIn(value: unknown): string[] | null {
  const open: Place[] = [{ value, name: '', within: null }]
  for (let place = open.pop(); place; place = open.pop()) {
    const { value: here, name } = place
    if (!isSaveable(name) || (typeof here === 'string' && !isSaveable(here))) return namesOf(place)
    if (typeof here === 'object' && here !== null) for (const [inner, one] of Object.entries(here).reverse()) open.push({ value: one, name: inner, within: place })
  }
  return null
}

function namesOf(place: Place): string[] {
  const names: string[] = []
  for (let at = place; at.within; at = at.within) names.push(madeSaveable(at.name))
  return names.reverse()
}
