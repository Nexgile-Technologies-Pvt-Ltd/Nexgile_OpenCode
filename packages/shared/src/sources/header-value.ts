/**
 * A key or token that is sent in a request's header, checked before it is saved. A letter outside Latin-1, a curly
 * quote or a line break in it makes each request fail before it leaves ("Header 'Authorization' has invalid value"),
 * and nothing about that says that the key is at fault (#1116).
 */

/** What HTTP lets a header's value hold: Latin-1 without the control characters, but with a tab. */
const NOT_IN_A_HEADER = /[^\t\x20-\x7e\x80-\xff]/u

/** What is wrong with it, in words for the person who pasted it; null when it can be sent. It never repeats the value. */
export function headerValueProblem(value: string): string | null {
  const at = value.search(NOT_IN_A_HEADER)
  if (at < 0) return null
  const place = [...value.slice(0, at)].length + 1
  return `Character ${place} of this key cannot be sent: a key has no line breaks, curly quotes or letters of other alphabets. Copy it again from where you got it.`
}
