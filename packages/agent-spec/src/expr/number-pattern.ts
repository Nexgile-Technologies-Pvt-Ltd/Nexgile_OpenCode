/**
 * A number such as "K-0004711", written in the way of one system: "K-0000000", where each 0 is the place of a digit. Somebody writes "K 4711" for it, or
 * "k4711", or only "4711". Whatever could be another number is none: a letter too many, a digit too many, "4711/1" for a pattern with one group.
 */

/** "no. 4711", "#4711" and "Nr. 4711" are 4711. */
const WORD_FOR_NUMBER = /^\s*(?:(?:no|nr|num|number|nummer)(?![\p{L}])\s*[.:]?|#)\s*/iu
const LONGEST = 60

type Piece = { is: 'letters'; text: string } | { is: 'digits'; text: string } | { is: 'sign'; text: string }
const piecesOf = (text: string): Piece[] => (text.match(/\p{L}+|\p{Nd}+|[^\p{L}\p{Nd}]+/gu) ?? []).map((part) => ({ is: /^\p{L}/u.test(part) ? 'letters' : /^\p{Nd}/u.test(part) ? 'digits' : 'sign', text: part }))

/** Why this is no such pattern, for the person who wrote it. Null: it is one. */
export function whyNoPattern(pattern: string): string | null {
  if (pattern.length > LONGEST) return `A pattern has at most ${LONGEST} characters.`
  if (!pattern.includes('0')) return 'A pattern needs a 0 for each digit, such as "K-0000000".'
  return /(?!0)\p{Nd}/u.test(pattern) ? 'Of digits, a pattern has only the 0. Each one is the place of a digit, and the letters and signs around them stand as they are: "K-0000000".' : null
}

const shape = (pieces: readonly Piece[]): string => pieces.flatMap(({ is, text }) => (is === 'letters' ? [text.toUpperCase()] : is === 'digits' ? ['0'] : [])).join(' ').replace(/0(?: 0)+/g, '0')
const withoutZeros = (digits: string): string => digits.replace(/^0+(?=\d)/, '')

/** The groups of digits, as many as the pattern has places for. Null: it can be read in two ways, or in none. */
function groupsOf(pieces: readonly Piece[], wanted: number): string[] | null {
  const parts = pieces.filter(({ is }) => is === 'digits').map(({ text }) => text)
  if (parts.length === wanted) return parts
  // "1234 5678" is one number, and "4711/1" can be the first line of the order 4711
  const joined: string[] = []
  for (const [at, { is, text }] of pieces.entries()) {
    if (is !== 'digits') continue
    const before = pieces[at - 1]
    if (joined.length > 0 && before?.is === 'sign' && /^\s+$/.test(before.text)) joined.push(joined.pop()! + text)
    else joined.push(text)
  }
  return joined.length === wanted || joined.length === 1 ? joined : null
}

export function writeAs(text: string, pattern: string): string | null {
  const own = piecesOf(pattern)
  const places = own.filter(({ is }) => is === 'digits').map(({ text: zeros }) => zeros.length)
  const clean = text.normalize('NFKC').trim()
  if (clean.length > LONGEST) return null
  const hasWord = own.some(({ is, text: letters }) => is === 'letters' && WORD_FOR_NUMBER.test(letters))
  const given = piecesOf(hasWord ? clean : clean.replace(WORD_FOR_NUMBER, ''))
  if (/[^\p{L}\d\s.\-–/_#]/u.test(clean)) return null
  // all its letters or none of them, and each on its side of the digits
  if (given.some(({ is }) => is === 'letters') && shape(given) !== shape(own)) return null
  const groups = groupsOf(given, places.length)
  if (!groups) return null
  const all = places.reduce((sum, count) => sum + count, 0)
  const filled = groups.length === places.length
    ? groups.map((digits, at) => withoutZeros(digits).padStart(places[at]!, '0'))
    : [withoutZeros(groups[0]!).padStart(all, '0')]
  if (groups.length === places.length ? filled.some((digits, at) => digits.length > places[at]!) : filled[0]!.length > all) return null
  const digits = filled.join('')
  let at = 0
  return own.map(({ is, text: part }) => (is === 'digits' ? digits.slice(at, (at += part.length)) : part)).join('')
}
