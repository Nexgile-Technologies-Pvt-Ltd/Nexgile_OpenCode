/**
 * "In percent of the whole" after the turnover by channel: the query had a column each for web, shop and phone, and the card showed "web" alone (#2481). Whether the columns of a query
 * are the same number for one value each, is a matter of a program. Pure.
 */

/** What stands between SELECT and FROM, one for each column. Texts and brackets are whole. */
function columnsOf(query: string): string[] {
  const columns: string[] = ['']
  let depth = 0
  for (const [part] of query.replace(/^\s*select\s+/i, '').matchAll(/'(?:[^']|'')*'|"(?:[^"]|"")*"|[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*|[^]/gu)) {
    if (depth === 0 && /^from$/i.test(part)) break
    if (part === '(') depth += 1
    if (part === ')') depth -= 1
    if (part === ',' && depth === 0) columns.push('')
    else columns[columns.length - 1] += part
  }
  return columns.map((column) => column.trim())
}

const ONE_VALUE = /\bfilter\s*\(\s*where\s+([\p{L}\p{N}_."]+)\s*=\s*('(?:[^']|'')*'|\d+|true|false)\s*\)/giu
const NAMED = /\bas\s+("(?:[^"]|"")*"|[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*)$/iu

/** The names of the columns that differ only in the value that they take of one column: `web`, `shop`, `phone`. Empty: there are none, or one of them alone. */
export function oneForEach(query: string): string[] {
  const found = new Map<string, Map<string, string>>()
  for (const column of columnsOf(query)) {
    const taken = [...column.matchAll(ONE_VALUE)].map(([, name, value]) => ({ name: name!.toLowerCase(), value: value! }))
    const [first] = taken
    // web out of shop is one number of two values
    if (first === undefined || taken.some(({ name, value }) => name !== first.name || value !== first.value)) continue
    const all = found.get(first.name) ?? new Map<string, string>()
    all.set(first.value, NAMED.exec(column)?.[1]?.replaceAll('"', '') ?? first.value)
    found.set(first.name, all)
  }
  return [...found.values()].map((all) => [...all.values()]).find((all) => all.length > 1) ?? []
}
