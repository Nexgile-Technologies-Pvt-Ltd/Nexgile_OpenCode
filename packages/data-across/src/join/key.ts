/**
 * How the key of a source becomes the common key of a thing, in the SQL of DuckDB: for a part whose source cannot work it out by itself. It gives the same as `commonKeyMaker` of
 * `@nexgile/agent-spec/key-rules`, byte for byte, and is made of the same lists. No text of a rule stands in the SQL: each one has a place beside it.
 */
import type { KeyReading, KeyRule } from '@nexgile/agent-spec/schema'
import { BLANKS, CAPITAL_LETTERS, OTHER_DIGITS, ruleOfField, SIGNS, SMALL_LETTERS, UNSEEN } from '@nexgile/agent-spec/key-rules'

export interface KeyColumn {
  field: string
  /** The column, as it stands in the SQL. */
  sql: string
  isNumber: boolean
}
/** Gives a text its place beside the SQL. */
export type Place = (text: string) => string

const trimmed = (text: string): string => `trim(${text}, ' ')`

/** What each step makes of the text `k`, in the order in which `key-rules` does them. */
function stepsOf({ capitals, strip, strip_end, after, before, only, zeros, values }: KeyRule, place: Place): string[] {
  const steps: string[] = []
  if (capitals) steps.push(`translate(k, ${place(SMALL_LETTERS)}, ${place(CAPITAL_LETTERS)})`)
  if (strip !== undefined) {
    const own = place(strip)
    steps.push(`case when starts_with(k, ${own}) then ${trimmed(`substr(k, length(${own}) + 1)`)} else k end`)
  }
  if (strip_end !== undefined) {
    const own = place(strip_end)
    steps.push(`case when ends_with(k, ${own}) then ${trimmed(`left(k, length(k) - length(${own}))`)} else k end`)
  }
  if (after !== undefined) {
    const own = place(after)
    steps.push(`case when contains(k, ${own}) then ${trimmed(`substr(k, strpos(k, ${own}) + 1)`)} else k end`)
  }
  if (before !== undefined) {
    const own = place(before)
    steps.push(`case when contains(k, ${own}) then ${trimmed(`left(k, strpos(k, ${own}) - 1)`)} else k end`)
  }
  // the only pattern here, and it is ours
  if (only !== undefined) steps.push(only === 'digits' ? "regexp_replace(k, '[^0-9]', '', 'g')" : `translate(k, ${place(SIGNS)}, '')`)
  if (zeros === 'none') steps.push("case when ltrim(k, '0') = '' then '0' else ltrim(k, '0') end")
  else if (zeros !== undefined) steps.push(`case when length(k) < ${Math.trunc(zeros)} then lpad(k, ${Math.trunc(zeros)}, '0') else k end`)
  if (values !== undefined) steps.push(`case k ${values.map(({ from, to }) => `when ${place(from)} then ${place(to)}`).join(' ')} else k end`)
  return steps
}

function keyOf({ sql, isNumber }: KeyColumn, rule: KeyRule, place: Place): string {
  const text = `cast(${sql} as varchar)`
  const read = isNumber
    ? `case when contains(${text}, '.') then rtrim(rtrim(${text}, '0'), '.') else ${text} end`
    // each letter as it is, also where the map says that capitals do not count
    : `nullif(${trimmed(`translate(${sql} collate "binary", ${place(BLANKS + OTHER_DIGITS + UNSEEN)}, ${place(' '.repeat(BLANKS.length) + '0123456789'.repeat(OTHER_DIGITS.length / 10))})`)}, '')`
  // a step names its text several times and gets it once: written out, the text would grow with each step
  const made = stepsOf(rule, place).reduce((list, step) => `list_transform(${list}, lambda k: nullif(${step}, ''))`, `[${read}]`)
  return `(${made})[1]`
}

/** The key out of its columns, in the order of the key. Null when one of them has none. */
export function duckdbKey(columns: readonly KeyColumn[], reading: KeyReading, place: Place): string {
  if (columns.length === 0) throw new Error('A key is made of one field at least.')
  const parts = columns.map((column) => keyOf(column, ruleOfField(reading, column.field), place))
  // a text with a place that the SQL does not name would be a mistake
  return parts.length === 1 ? parts[0]! : parts.join(` || ${place(reading.join ?? '')} || `)
}
