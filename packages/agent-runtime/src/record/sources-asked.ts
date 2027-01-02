import { startOf } from '@nexgile/agent-spec/cut'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { AskedSource } from '@nexgile/agent-spec/studio-link'
import type { RunEvent } from '../contracts/index.ts'

type Asked = Extract<RunEvent, { type: 'database.asked' }>
type Together = Extract<RunEvent, { type: 'database.put_together' }>

const UNKNOWN = { rows: null, bytes: null, readBytes: null, times: null, keys: null, ms: null }

/**
 * How a question over several sources was asked, out of what the record says of it, for whoever reads the answer: one entry for each source, in the order of the question. `asked`: in the order of
 * the record. One part can have several, for keys that did not fit into one question and when it was asked once more; the last one counts. `together` is null while the sources still work.
 * What was asked only to count which rows have no partner, or to compare two lists for a match, says nothing of where the answer comes from, so it is not here.
 */
export function sourcesAsked(pkg: Pick<AgentPackage, 'connections' | 'objects'> | null, asked: readonly Asked[], together: Together | null): AskedSource[] {
  const last = new Map(asked.flatMap((event) => (event.part === undefined ? [] : [[event.part, event] as const])))
  const titled = <T extends { title?: string }>(all: Record<string, T> | undefined, id: string): string => (all && Object.hasOwn(all, id) ? all[id]!.title : undefined) ?? id
  const connection = (id: string): AskedSource['connection'] => ({ id, title: startOf(titled(pkg?.connections?.connections, id), 1_000) })
  const sent = (part: string): Pick<AskedSource, 'system' | 'sql' | 'values'> => {
    const event = last.get(part)
    return event ? { system: event.system, sql: event.sql, values: event.values } : { system: null, sql: null, values: null }
  }
  if (!together) return [...last.values()].filter(({ part }) => !givesNoRow(part!)).sort((a, b) => numberOf(a.part!) - numberOf(b.part!)).map(({ part, connection: id, tables }) => ({ part: part!, connection: connection(id), title: startOf(tables.map((table) => titled(pkg?.objects, table)).join(', '), 1_000), ...sent(part!), ...UNKNOWN }))
  return together.sources.filter(({ id }) => !givesNoRow(id)).map(({ id, connection: name, title, rows, bytes, readBytes, times, keys, ms }) => ({ part: id, connection: connection(name), title, ...sent(id), rows, bytes, readBytes, times, keys, ms }))
}
const numberOf = (part: string): number => Number(part.slice(1))
/** `x2`, `m3`: `database.asked` and `database.put_together` have the same names. */
const givesNoRow = (part: string): boolean => /^[xm]/.test(part)

/** All of them one after the other, for a page that shows one text and one list of values. */
export const allTexts = (sources: readonly AskedSource[]): { sql: string; values: string[] } => ({
  sql: sources.flatMap(({ connection, title, sql }) => (sql === null ? [] : [`-- ${connection.title}: ${title}\n${sql}`])).join('\n\n'),
  values: sources.flatMap(({ values }) => values ?? []),
})
