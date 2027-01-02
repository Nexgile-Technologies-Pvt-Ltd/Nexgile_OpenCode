/** What is wrong with an expression, and where. The code stays the same between versions, the sentence may get better. */

export type ExprCode =
  // how it is written
  | 'empty'
  | 'too_long'
  | 'too_deep'
  | 'unexpected'
  | 'unfinished'
  | 'bad_number'
  | 'bad_text'
  | 'bad_date'
  | 'bad_reference'
  | 'other_notation'
  | 'mixed_and_or'
  | 'chained_comparison'
  // names
  | 'unknown_reference'
  | 'unknown_field'
  | 'unknown_function'
  // types
  | 'wrong_type'
  | 'wrong_arguments'
  | 'wrong_currency'
  /** An amount with the tax in it and one without it are put together. */
  | 'wrong_tax'
  /** Two numbers that are counted in different things are put together, or each row has a unit of its own. */
  | 'wrong_unit'
  /** A number that comes in full is divided by a hundred once more, as if it were still in cents. */
  | 'made_twice'
  | 'never_equal'
  /** A column is used in a way that its table does not allow, or a word that a database does not know. */
  | 'not_allowed'
  | 'bad_pattern'
  | 'may_be_missing'
  | 'may_be_too_long'
  | 'never_filled'
  | 'too_many_values'
  | 'odd_blank'
  | 'like_thousands'
  // while it is evaluated
  | 'missing'
  | 'wrong_value'
  | 'division_by_zero'
  | 'endless_number'
  | 'too_large'
  | 'value_too_large'
  | 'too_much_work'
  | 'bad_time_zone'
  | 'hidden_value'

export interface ExprProblem {
  code: ExprCode
  /** One or two sentences that say what is wrong and what to write instead. */
  message: string
  /** The place in the text: the first character, and the one after the last. Counted as JavaScript counts a string. */
  from: number
  to: number
}

/** Thrown inside this folder only. `parseExpression`, `checkExpression` and `evaluate` catch it and give the problem back as a value. */
export class ExprError extends Error {
  readonly code: ExprCode
  readonly from: number
  readonly to: number

  constructor(code: ExprCode, message: string, from: number, to: number) {
    super(message)
    this.code = code
    this.from = from
    this.to = to
    this.name = 'ExprError'
  }

  get problem(): ExprProblem {
    return { code: this.code, message: this.message, from: this.from, to: this.to }
  }
}

/** A text of the expression as a message shows it: in quotes, on one line, and never longer than 60 characters. */
export function shown(text: string): string {
  const line = text.replace(/\s+/gu, ' ')
  const short = Array.from(line)
  return `"${short.length > 60 ? `${short.slice(0, 57).join('')}...` : line}"`
}

/** The name that was probably meant: at most two letters away, and never more than a third of the word. */
export function closest(name: string, names: Iterable<string>): string | null {
  const wanted = name.toLowerCase()
  let best: string | null = null
  let bestDistance = Math.min(2, Math.floor(name.length / 3)) + 1
  for (const candidate of names) {
    if (Math.abs(candidate.length - name.length) >= bestDistance) continue
    const here = candidate.toLowerCase()
    if (here === wanted) return candidate
    if (candidate.length > 100) continue
    const distance = editDistance(wanted, here, bestDistance)
    if (distance < bestDistance) [best, bestDistance] = [candidate, distance]
  }
  return best
}

/** Letters to add, take away or change, and two neighbours that changed places count as one. From `enough` on nobody needs the number. */
export function editDistance(a: string, b: string, enough: number): number {
  // most names of a package begin and end alike
  let from = 0
  while (from < a.length && from < b.length && a[from] === b[from]) from++
  let behind = 0
  while (behind < a.length - from && behind < b.length - from && a[a.length - 1 - behind] === b[b.length - 1 - behind]) behind++
  return distanceOf(a.slice(from, a.length - behind), b.slice(from, b.length - behind), enough)
}

/** `enough` is small, so only the places near the diagonal are worked out: whoever writes a package can have thousands of wrong names in it. */
function distanceOf(a: string, b: string, enough: number): number {
  let before = new Uint8Array(b.length + 1).fill(enough)
  let row = Uint8Array.from({ length: b.length + 1 }, (_, i) => Math.min(i, enough))
  let next = new Uint8Array(b.length + 1)
  let leastBefore = 0
  for (let i = 1; i <= a.length; i++) {
    next.fill(enough)
    if (i < enough) next[0] = i
    let least = next[0]!
    for (let j = Math.max(1, i - enough + 1); j <= Math.min(b.length, i + enough - 1); j++) {
      let here = Math.min(enough, row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) here = Math.min(here, before[j - 2]! + 1)
      next[j] = here
      least = Math.min(least, here)
    }
    // two neighbours that changed places look two rows back
    if (least >= enough && leastBefore >= enough) return enough
    leastBefore = least
    const free = before
    before = row
    row = next
    next = free
  }
  return row[b.length]!
}
