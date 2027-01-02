/**
 * The text of a query that a person wrote: where its parameters are, and what no query of a package can have.
 *
 * A parameter is a colon and the name of a field of the input: `where invoice_no = :invoiceId`. It is never put into the text. The text goes
 * to the database with a place for each parameter, and the values go beside it. So a value cannot change the query, whatever is in it, also
 * when this file reads a text in another way than the database does: then the database refuses the query.
 */
import { startOf } from '../cut/index.ts'
import { FieldNameSchema } from './text.ts'

/** The parameter for the person in whose name it is read. The Runtime fills it in, and no input can. */
export const PERSON_PARAMETER = 'for_person'

export interface QueryProblem {
  message: string
  from: number
  to: number
}

export interface QueryText {
  /** The text between the parameters, and the parameters, in the order of the query. */
  parts: ReadonlyArray<string | { parameter: string }>
  /** Each parameter with all its places. */
  parameters: ReadonlyMap<string, ReadonlyArray<{ from: number; to: number }>>
  problems: QueryProblem[]
}

/** What stands outside of the statement itself, or is its text: nothing in it is a parameter. */
const SKIPPED: ReadonlyArray<{ begin: RegExp; end: (match: RegExpExecArray) => string; name: string; doubled?: boolean }> = [
  { begin: /'/y, end: () => "'", name: 'text', doubled: true },
  { begin: /"/y, end: () => '"', name: 'name in quotes', doubled: true },
  // MySQL
  { begin: /`/y, end: () => '`', name: 'name in quotes', doubled: true },
  { begin: /--/y, end: () => '\n', name: 'comment' },
  { begin: /\/\*/y, end: () => '*/', name: 'comment' },
  // PostgreSQL: $$ … $$ and $name$ … $name$
  { begin: /\$([A-Za-z_][A-Za-z_0-9]*)?\$/y, end: ([all]) => all, name: 'text' },
]

/** Oracle: q'[it's]', with any sign in place of the brackets. */
const OWN_QUOTE = /n?q'([^\s'])/iy
const CLOSED_BY: Record<string, string> = { '[': ']', '{': '}', '(': ')', '<': '>' }

const NAME = /[A-Za-z_][A-Za-z_0-9]*/y
/** A colon after one of these is a cast (`::`) or a part of a list (`a[1:n]`). */
const BEFORE_NO_PARAMETER = /[:\w\])"]/

export function readQuery(text: string): QueryText {
  const parts: Array<string | { parameter: string }> = []
  const parameters = new Map<string, Array<{ from: number; to: number }>>()
  const problems: QueryProblem[] = []
  const problem = (message: string, from: number, to: number) => problems.push({ message, from, to })
  let kept = 0
  let at = 0
  /** Where the statement ends with ";". */
  let end = -1
  /** Where its first word begins. */
  let first = -1

  /** The place behind a text, a quoted name or a comment that begins here, or `at` itself. */
  const skipped = (): number => {
    OWN_QUOTE.lastIndex = at
    const own = /[\w$'"]/.test(text[at - 1] ?? ' ') ? null : OWN_QUOTE.exec(text)
    const ownEnd = own ? text.indexOf(`${CLOSED_BY[own[1]!] ?? own[1]}'`, at + own[0].length) : -1
    if (ownEnd >= 0) return ownEnd + 2
    for (const { begin, end: endOf, name, doubled } of SKIPPED) {
      begin.lastIndex = at
      const match = begin.exec(text)
      // "a$b$" is one name, not the start of a text
      if (!match || (name === 'text' && match[0].startsWith('$') && at > 0 && /[\w$]/.test(text[at - 1]!))) continue
      const closing = endOf(match)
      // PostgreSQL: in E'…' a backslash stands before a quote that belongs to the text
      const isEscaped = closing === "'" && /(^|[^\w$])e$/i.test(text.slice(Math.max(0, at - 2), at))
      let next = at + match[0].length
      for (let depth = 1; ; ) {
        const found = isEscaped ? closingQuote(text, next) : text.indexOf(closing, next)
        if (found < 0) {
          if (closing === '\n') return text.length
          problem(`A ${name} begins here and does not end.`, at, text.length)
          return text.length
        }
        // both databases know comments in comments
        if (closing === '*/') depth += text.slice(next, found).split('/*').length - 1
        next = found + closing.length
        if (doubled && text[next] === closing) next++
        else if (closing !== '*/' || --depth === 0) return next
      }
    }
    return at
  }

  while (at < text.length) {
    const next = skipped()
    if (next > at) {
      if (first < 0 && !/^(--|\/\*)/.test(text.slice(at, at + 2))) first = at
      at = next
      continue
    }
    const sign = text[at]!
    if (first < 0 && /[^\s(]/.test(sign)) first = at
    if (end >= 0 && /\S/.test(sign)) {
      problem('One read is one query. Take out ";" and what comes after it.', end, text.length)
      break
    }
    if (sign === ';') end = at
    else if (sign === ':' && /[A-Za-z_]/.test(text[at + 1] ?? '')) {
      NAME.lastIndex = at + 1
      const name = NAME.exec(text)![0]
      const to = at + 1 + name.length
      if (!BEFORE_NO_PARAMETER.test(text[at - 1] ?? ' ')) {
        if (!FieldNameSchema.safeParse(name).success) problem(`":${startOf(name, 60)}" cannot be the name of a field.`, at, to)
        parts.push(text.slice(kept, at), { parameter: name })
        parameters.set(name, [...(parameters.get(name) ?? []), { from: at, to }])
        kept = to
      }
      at = to
      continue
    } else if (sign === '$' && /\d/.test(text[at + 1] ?? '')) problem('A parameter is a colon and the name of a field of the input: ":invoiceId".', at, at + 2)
    at++
  }
  parts.push(text.slice(kept, end < 0 ? text.length : end))
  const word = first < 0 ? '' : /^[^\s(]*/.exec(text.slice(first))![0]
  if (!/^(select|with|values|table)$/i.test(word)) problem(`A read begins with "select" or "with"${word ? `, not with "${startOf(word, 40)}"` : ''}. It can change nothing.`, Math.max(first, 0), Math.max(first, 0) + word.length)
  return { parts: parts.filter((part) => part !== ''), parameters, problems }
}

function closingQuote(text: string, from: number): number {
  for (let at = from; at < text.length; at++) {
    if (text[at] === '\\') at++
    else if (text[at] === "'") return at
  }
  return -1
}
