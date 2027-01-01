/**
 * In a database, the place where a number or a link was found is a table, and one table holds many of them. So there the place alone does not say that a find is the entry that came from
 * there before: "Paid back" is no new name for "Turnover". It is the same one only when it means the same, whatever it is called now: the same formula over the same rows, or the same two ends.
 */
import type { EntryKind } from '../kinds.ts'
import { canonicalText } from './canonical.ts'
import type { EntryFields } from './entry.ts'

export function isOneOfMany(kind: EntryKind, { source }: EntryFields): boolean {
  const first = Array.isArray(source) ? source[0] : source
  return (kind === 'number' || kind === 'link') && first?.kind === 'database'
}

/** The map can have called an object `customer-2` that a find calls `customer`. */
const wished = (id: unknown): unknown => (typeof id === 'string' ? id.replace(/-\d+$/, '') : id)
const endOf = (end: unknown): unknown => (typeof end === 'object' && end !== null ? { ...end, object: wished((end as EntryFields)['object']), thing: wished((end as EntryFields)['thing']) } : end)

/** What a number counts, or what a link joins, as text. Null when it does not say it. */
export function meaningOf(kind: EntryKind, content: EntryFields): string | null {
  const said = kind === 'number' ? [wished(content['object']), wished(content['thing']), content['formula'], content['where']] : [endOf(content['from']), endOf(content['to'])]
  if (said.every((one) => one === undefined)) return null
  try {
    return canonicalText(said.map((one) => one ?? null))
  } catch {
    return null
  }
}

const read = (text: string | undefined): EntryFields | null => {
  try {
    return text === undefined ? null : (JSON.parse(text) as EntryFields)
  } catch {
    return null
  }
}

/** What an entry means now, and what it meant when a machine found it last, which a person may have changed since. */
export const meaningsOf = (kind: EntryKind, { content, lastFound }: { content?: EntryFields; lastFound?: string }): ReadonlySet<string> =>
  new Set([content, read(lastFound)].flatMap((one) => (one ? [meaningOf(kind, one)] : [])).filter((one) => one !== null))
