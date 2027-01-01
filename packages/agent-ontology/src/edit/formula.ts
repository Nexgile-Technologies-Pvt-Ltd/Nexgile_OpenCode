/** The fields that a formula or a condition names, and the same formula with other names for them (GRF-2). Everything else in it stays as somebody has written it. */
import { writeReference } from '@nexgile/agent-spec/expr'
import { namesInText } from '@nexgile/agent-spec/meanings'

/** Whose text it is: of a number over one object, or over a thing. There the name of a table can stand in front of a field, and in a formula a name outside of `sum( )` is another number. */
export interface TextOf { over: 'object' | 'thing'; isFormula: boolean }
const PLAIN: TextOf = { over: 'object', isFormula: false }

/** `net_amount`, and over a thing also `invoice.net_amount`. Null: nobody can read it. */
export function fieldsOfFormula(text: string, of = PLAIN): string[] | null {
  const found = namesInText(text, of)
  return found && [...new Set(found.filter(({ isNumber }) => !isNumber).map(({ name }) => name))]
}

/** `nameOf` gets a field as `fieldsOfFormula` gives it. Names of other numbers stay. */
export function withOtherNames(text: string, nameOf: (field: string) => string, of = PLAIN): string | null {
  const found = namesInText(text, of)
  if (found === null) return null
  let next = text
  for (const { name, from, to, isNumber } of found.toSorted((a, b) => b.from - a.from)) {
    const other = isNumber ? name : nameOf(name)
    // a formula writes invoice.net_amount without a "${row.…}" around it
    if (other !== name) next = next.slice(0, from) + (other.includes('.') ? other : writeReference({ root: 'row', path: [other] })) + next.slice(to)
  }
  return next
}
