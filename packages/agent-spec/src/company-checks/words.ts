/** Words that a server of the company sent: for people, in one line, as text. */

const LONGEST_WORDS = 300
/** What nobody sees or what turns the line around, and every kind of blank. The joiner of an emoji stays. */
const NOT_SHOWN = /(?!\u200d)[\p{C}\p{Z}\s]+/gu

/** One line without characters that nobody sees, at most 300 long. Null: nothing is left. */
export function oneLine(text: string, most = LONGEST_WORDS): string | null {
  const line = text.toWellFormed().replace(NOT_SHOWN, ' ').trim()
  if (line === '') return null
  const characters = [...line]
  return characters.length <= most ? line : `${characters.slice(0, most - 1).join('').trimEnd()}…`
}

export const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The object that an answer holds, or a sentence about why it holds none. The sentence never quotes the answer. */
export function objectIn(text: string): Record<string, unknown> | string {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return text.trim() === '' ? 'The answer is empty.' : /^\s*</.test(text) ? 'The answer is a page in HTML or XML, and no JSON.' : 'The answer is no JSON, or only a part of it.'
  }
  return isGroup(value) ? value : 'The answer is JSON, and no object with fields.'
}
