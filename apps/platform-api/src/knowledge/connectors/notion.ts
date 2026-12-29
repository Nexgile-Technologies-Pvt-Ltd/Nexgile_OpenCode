/**
 * The connector of sources of the kind `notion` (SRC-12, #915), over a connection of the same kind. What is read, and how, is in
 * `@nexgile/document-systems/notion`; here is what only Specs has around it: the connection, the source and its nodes in the database.
 */
import type { Db } from '@nexgile/db'
import { NOTION, notionReader, PlacesOfNotion } from '@nexgile/document-systems/notion'
import type { ConnectionDeps } from '../connections/service.ts'
import { hostOf, openSourceConnection } from './connection-reader.ts'
import type { CallOptions, ConnectorConnection, KnowledgeConnector, SourceReader, SyncedSource } from './connector.ts'
import type { ChosenPlace, FolderPlaces, FolderPlacesConnector } from './folder-picker.ts'
import { askedNodesInDatabase } from './source-nodes.ts'

export * from '@nexgile/document-systems/notion'

export class NotionConnector implements KnowledgeConnector, FolderPlacesConnector {
  readonly kind = NOTION
  readonly searches = true

  constructor(private readonly deps: ConnectionDeps) {}

  async open(source: SyncedSource, { db }: CallOptions & { db: Db }): Promise<SourceReader> {
    const connection = await openSourceConnection(this.deps, source, NOTION)
    return notionReader(hostOf(this.deps, { orgId: source.orgId, connectionId: connection.connectionId }, NOTION), connection, connection.settings, askedNodesInDatabase(db, source))
  }

  places(connection: ConnectorConnection, within: string | null, page: string | null, opts: CallOptions, words?: string): Promise<FolderPlaces> {
    return new PlacesOfNotion(hostOf(this.deps, connection, NOTION)).places(within, page, opts, words)
  }

  choose(connection: ConnectorConnection, id: string, opts: CallOptions): Promise<ChosenPlace> {
    return new PlacesOfNotion(hostOf(this.deps, connection, NOTION)).choose(id, opts)
  }
}
