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
  const told = /(?:^|[.?] )((?:Write|Use|Put|Leave|Say|Take|Name|Add|Give|Call|Choose|Compare|Divide|Describe|Draw|Move|Make|Round|Save|Keep|Begin) .+?)(?:, not [^.]*)?\.(?= [A-Z]|$)/s.exec(message)?.[1]
  if (told !== undefined) return told[0]!.toLowerCase() + told.slice(1)
  for (const [pattern, answer] of FORMS) {
    const match = pattern.exec(message)
    if (match) return answer(match[1]!)
  }
  return null
}

const ANSWERS: ReadonlyArray<readonly [RegExp, (found: string) => string]> = [
  [/\b(?:but it|Here) has to be (an? (?:list|text|whole number|group of fields)|true or false)\b/, (kind) => `write ${kind}`],
  [/(?:^|\. )It is one of (".+")\.$/s, (values) => `write one of ${values}`],
  [/^The indentation of this line does not fit (the lines above it)\./, () => 'begin this line in the same column as the other fields of its group'],
  [/^The type is one of (".+")\.$/, (types) => `write one of ${types}`],
  [/^(".+") is required, but there is no such field in "properties"\.$/s, (name) => `describe ${name} in "properties", or take it out of "required"`],
  [/^The name of a field .* For example (".+")\.$/, (name) => `write a name such as ${name}`],
  [/^An id has only .* For example (".+")\.$/, (id) => `write an id such as ${id}`],
  [/^(?:This text|An id) has \d+ characters\. At most (\d+) are possible\.$/, (most) => `write at most ${most} characters`],
  [/^(?:This text|An id) has at most (\d+) characters\. (?:It|This one) has \d+\.$/, (most) => `write at most ${most} characters`],
  [/^This text has to be (one line), /, () => 'write it on one line'],
  [/^This (expression|text) is empty\.$/, (what) => `write the ${what}, or take the field out if nothing belongs there`],
  [/^The (smallest|shortest) (?:value|length) is larger than the l(?:arg|ong)est\.$/, () => 'write the smaller of the two here'],
  [/^This .*?\bis not one of the possible values: (.+)\.$/s, (values) => `write one of ${values}`],
  [/^This is less than (\S+)\.$/, (least) => `write at least ${least}`],
  [/^This is more than (\S+)\.$/, (most) => `write at most ${most}`],
  [/\bhas to be ((?:longer|more|another) .+?)\.?$/, (what) => `make it ${what}`],
  [/^The id .+ is there (twice)\b/, () => 'give one of the two another id'],
  [/^.+ stands here (twice)\.$/, () => 'let it stand there only once'],
  [/^This is .+, but the file is called ("[^"]+")/, (id) => `write ${id}, or give the file the other name`],
]

/** For sentences that say what belongs there without asking for it. The first one that fits counts, so the narrow ones stand in front. */
const FORMS: ReadonlyArray<readonly [RegExp, (found: string) => string]> = [
  [/^("") (?:is required|is a part of the key|stands)/, () => 'take the empty text out'],
  [/^"("[^"]+")" /, (name) => `take away the quotation marks that are a part of the name: ${name}`],
  [/^Here stands .+?, but it has to be (.+)\.$/s, (what) => `write ${what}`],
  [/^Here has to be (.+?), not /, (what) => `write ${what}`],
  [/^At least (\d+) (?:is|are) needed\b/, (least) => `write ${least} or more`],
  [/ characters\. At least (\d+) are needed\.$/, (least) => `write at least ${least} character${least === '1' ? '' : 's'}`],
  [/\bhas at least (\d+) characters\.$/, (least) => `write at least ${least} characters`],
  [/^At most (\d+) is possible\b/, (most) => `write ${most} or less`],
  [/^At most (\d+) are possible\b/, (most) => `leave ${most} of them, or fewer`],
  [/\bhas at most (\d+) characters\b/, (most) => `write at most ${most} characters`],
  [/\bis (above \S+ and at most \S+)\.$/, (range) => `write an amount ${range}`],
  [/\bis a number (from \d+ to \d+)\./, (range) => `write a number ${range}`],
  [/^One or two people: (.+)\.$/, (numbers) => `write ${numbers}`],
  [/\b(?:has exactly one of|in exactly one way:) (".+?)\. None is there\.$/s, (fields) => `write one of these fields: ${fields.replace(/ and ("[^"]+")$/, ' or $1')}`],
  [/^A block has one of (".+)\.$/s, () => 'write one of these fields'],
  [/^(?:The kind of .+? is one of|A workflow starts by|A person proves who they are in one way:) (".+)\.$/s, (kinds) => `write one of ${kinds}`],
  [/^(".+") (?:belongs|belong) to\b/, (field) => `take ${field} out`],
  [/\b(?:there|here) (twice)\.$/, () => 'let it stand there only once'],
  [/\bhas to be a field of the type "string" beside this one\. It holds (the currency)\.$/, () => 'name a field beside this one that holds the currency'],
  [/^(".+") is a part of the key, but there is no such field\b/, () => 'name a field that is there'],
  [/: (small letters, digits and "-", at most \d+)\.$/, (signs) => `write ${signs}`],
  [/^(The ending) of a template has small letters\b/, () => 'write the ending in small letters'],
  [/\bhas no (?:quotes|spaces)\b/, () => 'write it without these signs'],
  [/^(Between braces) stands the name of\b/, () => 'write the name of a field of the input between the braces'],
  [/^Line \d+: This text stands (outside) of every element\.$/, () => 'put the text between the two tags of an element'],
  [/^Line \d+: There is (no element) here\.$/, () => 'write an element, such as "<head>…</head>"'],
  [/^One field stands here (without a list)\b/, () => 'write the name of the field without the brackets'],
  [/^(?:There is no|The (?:form|shape|field "[^"]*") has no) (\S+) "/, (what) => (what.startsWith('"') ? 'write a name that is there' : `write the name of a ${what} that is there`)],
  [/^There is no (".*") in "[^"]+" of this file\.$/s, (name) => `write a name that is there, or add ${name}`],
  [/\b(?:For example|such as|is written as|is written like|in quotes:) ("[^"]+"(?: or "[^"]+")?)/, (form) => `write one in this form: ${form}`],
  [/\bso (take ".+" out, or give .+)\.$/s, (what) => what],
  [/: (take it out)\.$/, (what) => what],
  [/^(A template) is a file of\b/, () => 'write the name of such a file'],
  [/^(A test) is made from\b/, () => 'write the name of the rule or the action that it tests'],
  [/\bthis person has no (".+")\.$/, (field) => `give this person a ${field}`],
  [/^(?:A|The input of a|".+" of a) question (gets|gives|is)\b/, () => 'write exactly these fields'],
  [/^(An entry of a list|A value of a row|A sheet|A part|A result) is /, () => 'write one of these'],
  [/^(This value) is missing\.$/, () => 'write a value'],
]

/** `"a", "b" and "c"`, and never more than `most` of them. */
export function listed(names: readonly string[], most = 10): string {
  const shown = names.slice(0, most).map((name) => `"${name}"`)
  const rest = names.length - shown.length
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}
