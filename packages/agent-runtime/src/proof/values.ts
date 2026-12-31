/** Two values held against each other, and said without either of them: only of which kind each one is, and how long. */
import type { Json } from '../contracts/index.ts'
import type { Apart } from './results.ts'

/** `text of 40 signs`. The value itself never stands in it. */
export function describe(value: Json | undefined): string {
  if (value === undefined || value === null) return 'nothing'
  if (typeof value === 'boolean') return 'yes or no'
  if (typeof value === 'number') return `number of ${String(Math.abs(value)).replace('.', '').length} digits`
  if (typeof value === 'string') return `text of ${[...value].length} signs`
  return Array.isArray(value) ? `list of ${value.length}` : `record of ${Object.keys(value).length} fields`
}
const kindOf = (value: Json): string => (value === null ? 'nothing' : Array.isArray(value) ? 'list' : typeof value)

export function sameValue(wanted: Json, got: Json, at: string | null, to: { apart(what: Apart['what'], at: string | null, ours: string, theirs: string): void }): void {
  if (JSON.stringify(sorted(wanted)) === JSON.stringify(sorted(got))) return
  const what = got === null ? 'missing' : wanted === null ? 'added' : kindOf(wanted) === kindOf(got) ? 'value' : 'kind'
  to.apart(what, at, describe(wanted), describe(got))
}
/** A database can turn the fields of a record around. */
const sorted = (value: Json): Json =>
  Array.isArray(value) ? value.map(sorted) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1)).map(([name, one]) => [name, sorted(one)])) : value
