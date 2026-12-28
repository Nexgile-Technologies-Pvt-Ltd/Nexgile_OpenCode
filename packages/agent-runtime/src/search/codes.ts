/**
 * Codes in a question: the number of an invoice, a part, an error ("P-20", "ERR-4711"). A person who writes one wants the text with exactly this
 * one, and its meaning says nothing about it: for a model, P-20 and P-21 are nearly the same.
 */

/** Signs that look like a hyphen, and stand in documents of word processors in its place. */
const HYPHENS = /[\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g
const usual = (text: string): string => text.replace(HYPHENS, '-').normalize('NFKC')
const TOKEN = /[\p{L}\p{N}]+(?:[-_./:#][\p{L}\p{N}]+)*/gu
const MOST_CODES = 10

/** Some letters and then a number: P-20, SKU12, v2.4. "30-day" and "2nd" are no codes, and neither is a number alone, "10-20" or "2026-12". */
const LETTERS_FIRST = /^\p{L}{1,6}[-_./:#]?\p{N}/u

export function codesOf(text: string): string[] {
  const codes = (usual(text).match(TOKEN) ?? []).filter((token) => {
    const digits = token.match(/\p{N}/gu)?.length ?? 0
    if (digits === 0) return false
    const separators = token.match(/[-_./:#]/g)?.length ?? 0
    return LETTERS_FIRST.test(token) || (token.match(/\p{Lu}/gu)?.length ?? 0) >= 2 || (digits >= 3 && separators > 0 && (separators > 1 || digits >= 7 || /\p{L}/u.test(token)))
  })
  return [...new Set(codes.map((code) => code.toLowerCase()))].slice(0, MOST_CODES)
}

/** Whether the text has one of the codes, and not as a part of a longer one: P-20 is not in P-200. */
export function hasCode(text: string, codes: readonly string[]): boolean {
  if (codes.length === 0) return false
  const small = usual(text).toLowerCase()
  return codes.some((code) => {
    for (let at = small.indexOf(code); at >= 0; at = small.indexOf(code, at + 1)) {
      if (!/[\p{L}\p{N}]$/u.test(small.slice(Math.max(0, at - 2), at)) && !/^[\p{L}\p{N}]/u.test(small.slice(at + code.length, at + code.length + 2))) return true
    }
    return false
  })
}

/** Whether a question says anything beside its codes and numbers. If not, only its words are compared. */
export function saysSomething(question: string): boolean {
  const codes = codesOf(question)
  const rest = usual(question).replace(TOKEN, (token) => (codes.includes(token.toLowerCase()) ? ' ' : token))
  return /\p{L}{2}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(rest)
}
