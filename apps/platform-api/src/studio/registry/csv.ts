/** The list as a file for a spreadsheet (LIB-1): one row for each agent that the words and the filters leave. UTF-8 with a byte order mark and CRLF, each cell through `csvCell`, as the other exports. */
import type { StudioRegistryItem } from '@nexgile/platform-client'
import { csvFile, csvNumber, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'

const COLUMNS = ['name', 'id', 'kind', 'project', 'description', 'owner', 'folder', 'tags', 'does', 'model', 'tools', 'state', 'release', 'places', 'runs', 'failed', 'costUsd', 'lastUsed', 'asked', 'address', 'sees', 'contractUntil'] as const
type Column = (typeof COLUMNS)[number]

function cellsOf(item: StudioRegistryItem, words: Words, separator?: CsvSeparator): Record<Column, string> {
  const word = (key: string): string => words(`studio.registry.${key}`)
  const noted = {
    kind: word(`kind.${item.kind}`), owner: item.owner === null ? word('nobody') : (item.owner.name ?? word('unnamed')), folder: item.folder?.name ?? '', tags: item.tags.join(', '), state: word(`state.${item.state}`),
    runs: item.use ? String(item.use.runs) : '', failed: item.use ? String(item.use.failed) : '', costUsd: item.use ? csvNumber(item.use.costUsd, separator) : '', lastUsed: item.lastUsedAt ?? '', asked: item.sign?.askedAt ?? '',
  }
  if (item.kind === 'outside') {
    const { name, platform, purpose, does, address, sees, contractUntil } = item.outside
    return { ...noted, name, id: '', project: platform, description: purpose, does: words(`studio.agents.does.${does}`), model: '', tools: '', release: '', places: '', address, sees, contractUntil: contractUntil ?? '' }
  }
  const { agent } = item
  return {
    ...noted, name: agent.title ?? agent.id, id: agent.id, project: agent.project.title, description: agent.description, does: words(`studio.agents.does.${agent.does}`), model: agent.model ?? '',
    tools: agent.tools.map(({ kind, id }) => `${kind}:${id}`).join(', '), release: agent.release?.version ?? '', places: agent.places.map(({ area, runtime, version }) => `${area} (${runtime.name}, ${version})`).join(', '),
    address: '', sees: '', contractUntil: '',
  }
}

export const registryCsv = (items: readonly StudioRegistryItem[], separator?: CsvSeparator, words: Words = englishWords): string =>
  csvFile([
    COLUMNS.map((column) => words(`studio.registry.csv.${column}`)),
    ...items.map((item) => cellsOf(item, words, separator)).map((cells) => COLUMNS.map((column) => cells[column])),
  ], separator)
