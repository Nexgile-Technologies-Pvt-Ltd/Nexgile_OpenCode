/**
 * The connector of sources of the kind `google_drive` (SRC-12, #915), over a connection of the same kind. What is read, and how, is in
 * `@nexgile/document-systems/google-drive`; here is what only Specs has around it: the connection and the source in the database.
 */
import type { Db } from '@nexgile/db'
import { GOOGLE_DRIVE, googleDriveReader, PlacesOfGoogleDrive } from '@nexgile/document-systems/google-drive'
import type { ConnectionDeps } from '../connections/service.ts'
import { hostOf, openSourceConnection } from './connection-reader.ts'
import type { CallOptions, ConnectorConnection, KnowledgeConnector, SourceReader, SyncedSource } from './connector.ts'
import type { ChosenPlace, FolderPlaces, FolderPlacesConnector } from './folder-picker.ts'

export * from '@nexgile/document-systems/google-drive'

export class GoogleDriveConnector implements KnowledgeConnector, FolderPlacesConnector {
  readonly kind = GOOGLE_DRIVE

  constructor(private readonly deps: ConnectionDeps) {}

  async open(source: SyncedSource, { db }: CallOptions & { db: Db }): Promise<SourceReader> {
    const connection = await openSourceConnection(this.deps, source, GOOGLE_DRIVE)
    return googleDriveReader(hostOf(this.deps, { orgId: source.orgId, connectionId: connection.connectionId }, GOOGLE_DRIVE), connection, connection.settings, (ids) => knownFolders(db, source, ids))
  }

  places(connection: ConnectorConnection, within: string | null, page: string | null, opts: CallOptions): Promise<FolderPlaces> {
    return new PlacesOfGoogleDrive(hostOf(this.deps, connection, GOOGLE_DRIVE)).places(within, page, opts)
  }

  choose(connection: ConnectorConnection, id: string, opts: CallOptions): Promise<ChosenPlace> {
    return new PlacesOfGoogleDrive(hostOf(this.deps, connection, GOOGLE_DRIVE)).choose(id, opts)
  }
}

/** Of these folders, the ones the source's tree has. */
async function knownFolders(db: Db, { orgId, sourceId }: SyncedSource, ids: string[]): Promise<Set<string>> {
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('knowledge.drive.known_folders')<{ id: string }>`
      select external_id as id from knowledge_source_folders
      where org_id = ${orgId} and source_id = ${sourceId} and not gone and external_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`,
    { name: 'knowledge.drive.known_folders' },
  )
  return new Set(rows.map((r) => r.id))
}
