/**
 * Confluence Cloud and Confluence Data Center as a source (SRC-4, #900): a space, a page with everything below it, or the
 * pages of a space with a label. How it is listed and read is in confluence-reader.ts, which the relay of a company's network
 * (apps/relay, SRC-10) uses too; here are the settings of a source, its connection and its nodes in the database.
 */
import type { Db } from '@nexgile/db'
import { z } from 'zod'
import { systemOf } from '../../specs/publishing/store.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { linkedPages, withPageAddresses } from '../convert/confluence-pages.ts'
import { confluenceLabelCounts, countingOf } from '../labels/found.ts'
import { openSourceConnection } from './connection-reader.ts'
import { ConfluenceReader, type ConfluenceKind } from './confluence-reader.ts'
import { ConnectorError, type CallOptions, type KnowledgeConnector, type SourceReader, type SyncedSource } from './connector.ts'
import { nodesInDatabase, pageAddresses } from './source-nodes.ts'

export { addressOf, nextV1, nextV2, type ConfluenceKind } from './confluence-reader.ts'

const Id = z.string().regex(/^\d{1,30}$/)
/**
 * `knowledge_sources.settings` of a Confluence source: a space, and of it all, one page with those below, or a label's pages.
 * The names are what they were called when they were chosen, to show a person.
 */
export const ConfluenceSettings = z.strictObject({
  space: z.strictObject({ id: Id, key: z.string().min(1).max(255), name: z.string().max(255).optional() }),
  page: z.strictObject({ id: Id, title: z.string().max(255).optional() }).optional(),
  /** Its name; Cloud also has an id for it, which saves looking the name up. */
  label: z.strictObject({ name: z.string().min(1).max(255), id: Id.optional() }).optional(),
}).refine((s) => !(s.page && s.label), 'a page or a label')
export type ConfluenceSettings = z.infer<typeof ConfluenceSettings>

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
