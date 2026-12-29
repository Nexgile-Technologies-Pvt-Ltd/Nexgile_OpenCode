/**
 * What the sync (SRC-5, sync.ts) needs to know of a document system: the reader of `@nexgile/document-systems`, which the agent
 * Runtime uses too, and here how it is opened for a source of the database. SharePoint (SRC-3), Confluence (SRC-4), Google Drive and
 * Notion (SRC-12) are connectors; their settings, addresses and credentials stay behind this interface.
 */
import type { Db } from '@nexgile/db'
import type { CallOptions, SourceReader } from '@nexgile/document-systems/connector'

export * from '@nexgile/document-systems/connector'

/** The source a connector is opened for: a `knowledge_sources` row of the connector's kind. */
export interface SyncedSource {
  orgId: string
  sourceId: string
}

export interface KnowledgeConnector {
  /** `knowledge_sources.kind` of the sources it reads. */
  readonly kind: string
  /** Its readers have `versions`: people are offered to take them over as a document's history. */
  readonly listsVersions?: boolean
  open(source: SyncedSource, ctx: CallOptions & { db: Db }): Promise<SourceReader>
}

export interface ConnectorConnection {
  orgId: string
  connectionId: string
}

/** The connectors of this process by kind; a source of another kind is not synced here. */
export class ConnectorRegistry {
  private readonly byKind = new Map<string, KnowledgeConnector>()

  register(connector: KnowledgeConnector): void {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(connector.kind) || connector.kind === 'api') throw new Error(`knowledge connector: not a kind a connector can have: ${connector.kind}`)
    if (this.byKind.has(connector.kind)) throw new Error(`knowledge connector registered twice: ${connector.kind}`)
    this.byKind.set(connector.kind, connector)
  }

  get(kind: string): KnowledgeConnector | undefined {
    return this.byKind.get(kind)
  }

  get kinds(): string[] {
    return [...this.byKind.keys()]
  }
}
