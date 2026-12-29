/**
 * The connector of sources of the kind `sharepoint` (SRC-3, #897), over a connection of the same kind (SRC-2). What is read, and how, is
 * in `@nexgile/document-systems/sharepoint`; here is what only Specs has around it: the connection and the source in the database, the
 * columns that an Admin named, and the files that we published there ourselves.
 */
import { PlacesOfSharePoint, SHAREPOINT, sharePointReader, type SharePointPlaces } from '@nexgile/document-systems/sharepoint'
import type { ConnectionDeps } from '../connections/service.ts'
import { labelsOn } from '../labels/switch.ts'
import { pagesOfOurs, systemOf } from '../../specs/publishing/store.ts'
import { hostOf, openSourceConnection } from './connection-reader.ts'
import type { CallOptions, ConnectorConnection, KnowledgeConnector, SourceChange, SourceReader, SyncedSource } from './connector.ts'
import type { ChosenPlace, FolderPlacesConnector } from './folder-picker.ts'

export * from '@nexgile/document-systems/sharepoint'

export class SharePointConnector implements KnowledgeConnector, FolderPlacesConnector {
  readonly kind = SHAREPOINT
  readonly listsVersions = true

  constructor(private readonly deps: ConnectionDeps) {}

  async open(source: SyncedSource): Promise<SourceReader> {
    const connection = await openSourceConnection(this.deps, source, SHAREPOINT)
    return sharePointReader(hostOf(this.deps, { orgId: source.orgId, connectionId: connection.connectionId }, SHAREPOINT), connection, connection.settings, {
      columns: connection.validityColumns, ownerColumn: connection.ownerColumn, labels: labelsOn(source.orgId), withoutOurs: (driveId, lines) => this.withoutOurs(source.orgId, driveId, lines),
    })
  }

  /** The files that we published in the library (SRC-17) are none of the source's: their text is ours already. */
  private async withoutOurs(orgId: string, driveId: string, lines: SourceChange[]): Promise<SourceChange[]> {
    const ids = lines.flatMap((l) => ('gone' in l || 'folder' in l ? [] : [l.externalId]))
    const ours = await this.deps.db.withOrg(orgId, (tx) => pagesOfOurs(tx, systemOf.library(driveId), ids), { name: 'knowledge.sharepoint.ours' })
    return ours.size === 0 ? lines : lines.map((l) => (ours.has(l.externalId) ? { externalId: l.externalId, gone: true } : l))
  }

  places(connection: ConnectorConnection, within: string | null, page: string | null, opts: CallOptions): Promise<SharePointPlaces> {
    return new PlacesOfSharePoint(hostOf(this.deps, connection, SHAREPOINT)).places(within, page, opts)
  }

  choose(connection: ConnectorConnection, id: string, opts: CallOptions): Promise<ChosenPlace> {
    return new PlacesOfSharePoint(hostOf(this.deps, connection, SHAREPOINT)).choose(id, opts)
  }
}
