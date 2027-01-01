import type { ProblemPath } from '../schema/index.ts'
import type { CheckCode, Severity } from './codes.ts'

/** One thing that is wrong with a package: where, what, and how it is repaired. */
export interface Finding {
  /**
   * `WRITE_WITHOUT_LIMIT` for what this check finds (`CODES`). `unknown_field` for what is wrong in one file alone, and `may_be_missing` for
   * a mistake in an expression, as the reader and the expressions name them.
   */
  code: string
  severity: Severity
  /** The path in the package. Empty for the package as a whole. */
  file: string
  /** From 1. A finding about a whole file has none. */
  line?: number
  column?: number
  /** The place in the file: `['limit', 'max']`. Empty for the file itself. */
  path: ProblemPath
  message: string
  /** One sentence: what to write, and where. */
  fix: string
}

/** A finding on its way: the line is looked up at the end, and the severity is the one of its code. */
export interface Found {
  code: CheckCode
  file: string
  path: ProblemPath
  message: string
  fix: string
  /** The place in the text, for a file that is no YAML. */
  spot?: { line: number; column: number }
}

/** Stands in a `fix` for "in line 12 of workflows/refund.yaml". The line is known only at the end. */
export const HERE = '{here}'

export type Add = (found: Found) => void

/** The name that a message guesses: `Did you mean "invoiceId"?` */
export const guessIn = (message: string): string | null => /Did you mean "?([^"?]+)"?\?/.exec(message)?.[1] ?? null

/**
 * What a message asks for, without its place: `write one of "read", "act"`. The sentences of the reader, of the expressions and of the
 * tables come from many places. Most of them say what to write; for the others the words are here.
 */
export function askedIn(message: string): string | null {
  const near = guessIn(message)
  if (near !== null) return `write "${near}"`
  if (message.includes('Put it in quotes')) return 'put the value in quotes'
  for (const [pattern, answer] of ANSWERS) {
    const match = pattern.exec(message)
    if (match) return answer(match[1]!)
  }
  const told = /(?:^|[.?] )((?:Write|Use|Put|Leave|Say|Take|Name|Add|Give|Call|Choose|Compare|Divide|Describe|Draw|Move|Make|Round) .+?)(?:, not [^.]*)?\.(?= [A-Z]|$)/s.exec(message)?.[1]
  return told === undefined ? null : told[0]!.toLowerCase() + told.slice(1)
}

const ANSWERS: ReadonlyArray<readonly [RegExp, (found: string) => string]> = [
  [/\b(?:but it|Here) has to be (an? (?:list|text|whole number|group of fields)|true or false)\b/, (kind) => `write ${kind}`],
  [/(?:^|\. )It is one of (".+")\.$/s, (values) => `write one of ${values}`],
  [/^This .*?\bis not one of the possible values: (.+)\.$/s, (values) => `write one of ${values}`],
  [/^This is less than (\S+)\.$/, (least) => `write at least ${least}`],
  [/^This is more than (\S+)\.$/, (most) => `write at most ${most}`],
  [/\bhas to be ((?:longer|more|another) .+?)\.?$/, (what) => `make it ${what}`],
  [/^The id .+ is there (twice)\b/, () => 'give one of the two another id'],
  [/^.+ stands here (twice)\.$/, () => 'let it stand there only once'],
  [/^This is .+, but the file is called ("[^"]+")/, (id) => `write ${id}, or give the file the other name`],
]

/** `"a", "b" and "c"`, and never more than `most` of them. */
export function listed(names: readonly string[], most = 10): string {
  const shown = names.slice(0, most).map((name) => `"${name}"`)
  const rest = names.length - shown.length
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}
