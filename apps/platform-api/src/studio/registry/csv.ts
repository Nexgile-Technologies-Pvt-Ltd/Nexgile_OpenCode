/**
 * The list as a file for a spreadsheet (LIB-1): one row for each agent that the words and the filters leave. UTF-8 with a byte order mark and CRLF,
 * each cell through `csvCell`, as the other exports. After the columns that every list has comes one for each note (BLD-3): the fields of the
 * organisation, and then the names that these agents have. Such a file can be taken in again (`values-file.ts`).
 */
import type { StudioRegistryItem } from '@nexgile/platform-client'
import { csvAmount, csvFile, csvName, csvNumber, csvTimes, csvWords, type CsvNumber, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'
import { daysIn } from './filters.ts'
import type { Row } from './list.ts'
import type { FieldRow } from './values-store.ts'
import type { NoteNow } from './values.ts'

/** A new one goes to the end: programs outside read some of them by their place. */
export const CSV_COLUMNS = ['name', 'id', 'kind', 'project', 'description', 'owner', 'folder', 'tags', 'does', 'model', 'tools', 'state', 'release', 'places', 'runs', 'failed', 'costUsd', 'lastUsed', 'asked', 'address', 'sees', 'contractUntil', 'starts', 'answer', 'can', 'language', 'versions', 'made', 'changed'] as const
type Column = (typeof CSV_COLUMNS)[number]
/** More of the names that only single agents have are left out, those with the fewest agents. */
const NOTES = 200

function cellsOf(item: StudioRegistryItem, words: Words, dayAt: (at: string) => string, time: (at: string | null | undefined) => string, separator?: CsvSeparator): Record<Column, string> {
  const word = (key: string): string => words(`studio.registry.${key}`)
  const noted = {
    kind: word(`kind.${item.kind}`), owner: item.owner === null ? word('nobody') : (item.owner.name ?? word('unnamed')), folder: item.folder?.name ?? '', tags: item.tags.join(', '), state: word(`state.${item.state}`),
    runs: item.use ? String(item.use.runs) : '', failed: item.use ? String(item.use.failed) : '', costUsd: item.use ? csvNumber(item.use.costUsd, separator) : '', lastUsed: time(item.lastUsedAt), asked: time(item.sign?.askedAt),
    starts: (item.facts?.starts ?? []).map((one) => word(`starts.${one}`)).join(', '), answer: (item.facts?.answer ?? []).map((one) => word(`answer.${one}`)).join(', '), can: (item.facts?.can ?? []).map((one) => word(`can.${one}`)).join(', '),
    language: item.facts?.language ?? '', versions: (item.facts?.versions ?? []).join(', '), made: item.madeAt ? dayAt(item.madeAt) : '', changed: item.changedAt ? dayAt(item.changedAt) : '',
  }
  if (item.kind === 'outside') {
    const { name, platform, purpose, does, address, sees, contractUntil } = item.outside
    return { ...noted, name: csvName(name), id: '', project: csvName(platform), description: purpose, does: words(`studio.agents.does.${does}`), model: '', tools: '', release: '', places: '', address, sees, contractUntil: contractUntil ?? '' }
  }
  const { agent } = item
  return {
    ...noted, name: csvName(agent.title ?? agent.id), id: csvName(agent.id), project: csvName(agent.project.title), description: agent.description, does: words(`studio.agents.does.${agent.does}`), model: agent.model ?? '',
    tools: agent.tools.map(({ kind, id }) => `${kind}:${id}`).join(', '), release: agent.release?.version ?? '', places: agent.places.map(({ area, runtime, version }) => `${area} (${runtime.name}, ${version})`).join(', '),
    address: '', sees: '', contractUntil: '',
  }
}

const noteWords = (note: NoteNow | undefined, separator?: CsvSeparator): string | CsvNumber =>
  !note ? '' : note.kept.personId !== null ? (note.row?.personName ?? '') : note.kind === 'number' && !note.problem ? csvAmount(note.kept.vals[0]!, separator) : csvWords(note.kept.vals.join(', '))

export function registryCsv(rows: ReadonlyArray<Pick<Row, 'item' | 'notes'>>, fields: readonly FieldRow[], { separator, timeZone = 'UTC' }: { separator?: CsvSeparator; timeZone?: string } = {}, words: Words = englishWords): string {
  const [dayAt, time] = [daysIn(timeZone), csvTimes(timeZone)]
  const own = new Map<string, { name: string; count: number }>()
  for (const { notes } of rows) for (const [key, { field, name }] of notes) if (!field) own.set(key, { name: own.get(key)?.name ?? name, count: (own.get(key)?.count ?? 0) + 1 })
  const others = [...own].toSorted(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1)).slice(0, NOTES).map(([key, { name }]) => ({ key, name }))
  const notes = [...fields.map(({ nameKey, name }) => ({ key: nameKey, name })), ...others]
  return csvFile([
    [...CSV_COLUMNS.map((column) => words(`studio.registry.csv.${column}`)), ...notes.map(({ name }) => name)],
    ...rows.map((row) => {
      const cells = cellsOf(row.item, words, dayAt, time, separator)
      return [...CSV_COLUMNS.map((column) => cells[column]), ...notes.map(({ key }) => noteWords(row.notes.get(key), separator))]
    }),
  ], separator)
}
