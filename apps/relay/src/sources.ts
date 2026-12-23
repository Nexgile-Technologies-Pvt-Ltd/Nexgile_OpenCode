/**
 * SRC-10 (#913): what the relay needs of each system it reads: Confluence Data Center (confluence.ts), SharePoint Server
 * (sharepoint/source.ts) and a file share (files/source.ts). A source reads one place, the one that the relay's file names, and
 * looks at nothing outside it, whatever an order asks for.
 *
 * What goes wrong is a `ConnectorError`, as in a connector of platform-api. That a host is not in the relay's list is
 * `HostNotListed`. Neither has a name or an address in it.
 */
import type { RelayItem, RelayOrder, RelayRead, RelayReaders, RelaySource } from '@nexgile/platform-client/schemas/relay'
import type { FileReaders, GroupRead, ReadersFound, SourcePrincipal } from '../../platform-api/src/knowledge/connectors/readers.ts'

export type ReadersOrder = Pick<Extract<RelayOrder, { do: 'readers' }>, 'items' | 'groups' | 'wide'>

export interface Listed {
  items: RelayItem[]
  marker: string | null
  more: boolean
}

export interface Original extends RelayRead {
  body: ReadableStream<Uint8Array>
}

/** How a source is now, which is told with each request for work. */
export type SourceState = Pick<RelaySource, 'problem' | 'readers'>

export interface Source {
  /** Whether it can be read now. Throws nothing. */
  check(signal: AbortSignal): Promise<SourceState>
  /** A page of everything that is there; `runId` is the same for all pages of one list. */
  list(marker: string | null, runId: string, signal: AbortSignal): Promise<Listed>
  read(item: { externalId: string; version: string | null }, signal: AbortSignal): Promise<Original>
  readers(order: ReadersOrder, signal: AbortSignal): Promise<RelayReaders>
  close?(): Promise<void>
}

/** A person whose address was not asked for has none here: nothing is known on the relay that platform-api does not know. */
const principalOf = (p: SourcePrincipal): RelayReaders['groups'][number]['members'][number] =>
  p.kind === 'person' ? { kind: 'person', externalId: p.externalId, address: p.address ?? null, signIn: p.signIn ?? null } : p.kind === 'group' ? { kind: 'group', externalId: p.externalId, name: p.name } : { kind: 'everyone' }

const fileOf = (externalId: string, file: FileReaders): RelayReaders['files'][number] =>
  'reason' in file ? { externalId, reason: file.reason } : { externalId, layers: file.layers.map((layer) => layer.map(principalOf)), ...(file.anyoneLink ? { anyoneLink: true } : {}) }

export const groupJson = (externalId: string, group: GroupRead): RelayReaders['groups'][number] => ({
  externalId,
  name: group.name,
  members: group.members.map(principalOf),
  ...(group.problem ? { problem: group.problem } : {}),
  ...(group.word ? { word: group.word.slice(0, 60) } : {}),
})

/** What was found of files, and of groups that were asked for apart, as it is said to platform-api. */
export const readersJson = (found: Pick<ReadersFound, 'files' | 'unknownKinds' | 'stopped'>, groups: ReadonlyMap<string, GroupRead>): RelayReaders => ({
  files: [...found.files].map(([id, file]) => fileOf(id, file)),
  groups: [...groups].map(([id, group]) => groupJson(id, group)),
  unknownKinds: [...(found.unknownKinds ?? [])].slice(0, 100).map((k) => k.slice(0, 60)),
  stopped: found.stopped?.code ?? null,
})
