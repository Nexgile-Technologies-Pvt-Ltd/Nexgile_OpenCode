/**
 * Texts that were cut to a length, by units of UTF-16 (`title.slice(0, 200)`), can end with half of an emoji. PostgreSQL's `text` stores
 * U+FFFD for the half, its `jsonb` refuses the whole value and with it everything that the transaction did, and a page shows a black
 * diamond with a question mark.
 *
 * So the half goes where a text was cut: at its end, before "…" or a space, and at the start of a passage. Anywhere else it becomes
 * U+FFFD and is not taken out: two parts of a text that somebody else checked must not come together. So does a text that is nothing but
 * a half: a name that is there does not become an empty one.
 */
const HIGH = '[\\ud800-\\udbff]'
const LOW = '[\\udc00-\\udfff]'
const AT_A_CUT = new RegExp(`${HIGH}(?=[\\s…]|$)|(?<=^|[\\s…])${LOW}`, 'g')

export function wholeText(text: string): string {
  if (text.isWellFormed()) return text
  return (text.replace(AT_A_CUT, '') || text).toWellFormed()
}

const isPlain = (value: object) => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Whether a text in it holds half of an emoji. Only what is sent as JSON is looked through: lists and plain objects. */
function hasHalf(value: unknown): boolean {
  if (typeof value === 'string') return !value.isWellFormed()
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(hasHalf)
  if (!isPlain(value)) return false
  for (const key in value) if (!key.isWellFormed() || hasHalf((value as Record<string, unknown>)[key])) return true
  return false
}

function whole(value: unknown): unknown {
  if (typeof value === 'string') return wholeText(value)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(whole)
  return isPlain(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key.toWellFormed(), whole(inner)])) : value
}

/** The value with every text in it whole; the same object when there is nothing to do. */
export const wholeValue = (value: unknown): unknown => (hasHalf(value) ? whole(value) : value)

const HALF_IN_JSON = /\\u[dD][89a-fA-F]/
/** Each text of a JSON text, and whether it is a key. */
const JSON_TEXTS = /"[^"\\]*(?:\\[^][^"\\]*)*"(\s*:)?/g

/** The same for a JSON text: `JSON.stringify` writes the half as an escape, so the text itself is whole, and only who reads the JSON finds it. */
export function wholeJson(json: string): string {
  const text = json.toWellFormed()
  if (!HALF_IN_JSON.test(text)) return text
  return text.replace(JSON_TEXTS, (found, colon: string | undefined) => {
    if (!HALF_IN_JSON.test(found)) return found
    const literal = colon ? found.slice(0, -colon.length) : found
    try {
      const said = JSON.parse(literal) as string
      if (said.isWellFormed()) return found
      return JSON.stringify(colon ? said.toWellFormed() : wholeText(said)) + (colon ?? '')
    } catch {
      // no JSON: whoever reads it refuses it
      return found
    }
  })
}
