/**
 * Confluence Cloud and Confluence Data Center as a source (SRC-4, #900): a space, a page with everything below it, or the
 * pages of a space with a label. How it is listed and read is in confluence-reader.ts, which the relay of a company's network
 * (apps/relay, SRC-10) uses too, and its settings are in confluence-settings.ts; here are its connection and its nodes in the
 * database.
 */
import type { Db } from '@nexgile/db'
import { systemOf } from '../../specs/publishing/store.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { linkedPages, withPageAddresses } from '../convert/confluence-pages.ts'
import { confluenceLabelCounts, countingOf } from '../labels/found.ts'
import { openSourceConnection } from './connection-reader.ts'
import { ConfluenceReader, type ConfluenceKind } from './confluence-reader.ts'
import { ConfluenceSettings } from './confluence-settings.ts'
import { ConnectorError, type CallOptions, type KnowledgeConnector, type SourceReader, type SyncedSource } from './connector.ts'
import { nodesInDatabase, pageAddresses } from './source-nodes.ts'

export { addressOf, nextV1, nextV2, type ConfluenceKind } from './confluence-reader.ts'
export { ConfluenceSettings } from './confluence-settings.ts'

/** Reads the sources whose connection is a Confluence of this kind. */
export class ConfluenceConnector implements KnowledgeConnector {
  readonly listsVersions: boolean
  constructor(
    readonly kind: ConfluenceKind,
    private readonly connections: ConnectionDeps,
  ) {
    this.listsVersions = kind === 'confluence_cloud'
  }

  async open(source: SyncedSource, { db }: CallOptions & { db: Db }): Promise<SourceReader> {
    const connection = await openSourceConnection(this.connections, source, this.kind)
    const settings = ConfluenceSettings.safeParse(connection.settings)
    if (!settings.success) throw new ConnectorError('unauthorized')
    const { address } = connection.session.config
    return new ConfluenceReader(this.kind, connection, settings.data, {
      nodes: nodesInDatabase(db, source, systemOf.confluence(address!)),
      links: {
        of: linkedPages,
        into: withPageAddresses,
        known: (titles) => db.withOrg(source.orgId, (tx) => pageAddresses(tx, source.sourceId, titles), { name: 'knowledge.nodes.addresses' }),
      },
      owners: connection.owners,
      counts: async () => {
        const counting = await db.withOrg(source.orgId, countingOf, { name: 'knowledge.nodes.counting' })
        return counting.on ? (name) => confluenceLabelCounts(counting, name) : null
      },
      now: this.connections.now,
    })
  }
}
