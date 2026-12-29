/**
 * What the connectors of document systems (SharePoint SRC-3, Confluence SRC-4, Google Drive SRC-12) share: a source's
 * connection with its settings. The calls and what is read of an answer are in calls.ts.
 *
 * A problem that stays until somebody does something is written on the connection, where an Owner or Admin sees it.
 */
import type { SystemHost } from '@nexgile/document-systems/places'
import type { KnowledgeConnectionKind, KnowledgeConnectionProblem, KnowledgeValidityColumns } from '@nexgile/platform-client'
import { lookAgain, noteConnection, openConnection, type ConnectionDeps } from '../connections/service.ts'
import type { ConnectionSession } from '../connections/session.ts'
import { ownersOn } from '../owners/switch.ts'
import { validityOn } from '../validity/switch.ts'
import { connectionReader, type ConnectionReader } from './calls.ts'
import { ConnectorError, type ConnectorConnection, type SyncedSource } from './connector.ts'

export * from './calls.ts'

/** With a session of ours, which knows more of its connection than the readers of the package ask for. */
type OwnReader = ConnectionReader & { session: ConnectionSession }

export interface SourceConnection extends OwnReader {
  connectionId: string
  /** `knowledge_sources.settings`; the connector knows its shape. */
  settings: unknown
  /** TRC-4: the columns that hold the days a file holds from and until, where an Admin named them; null: none. */
  validityColumns: KnowledgeValidityColumns | null
  /** TRC-5: the column that names who keeps a file, where an Admin named it. */
  ownerColumn: string | null
  /** Whether owners are read at all. */
  owners: boolean
}

export async function openSourceConnection(deps: ConnectionDeps, source: SyncedSource, kind: KnowledgeConnectionKind): Promise<SourceConnection> {
  const [row] = await deps.db.withOrg(
    source.orgId,
    (tx) => tx.named('knowledge.connections.of_source')<{ connectionId: string | null; settings: unknown; from: string | null; to: string | null; ownerColumn: string | null }>`
      select s.connection_id as "connectionId", s.settings, c.valid_from_column as "from", c.valid_to_column as "to", c.owner_column as "ownerColumn"
      from knowledge_sources s left join knowledge_connections c on c.id = s.connection_id and c.org_id = s.org_id where s.id = ${source.sourceId} and s.org_id = ${source.orgId}`,
    { name: 'knowledge.connections.of_source' },
  )
  if (!row?.connectionId) throw new ConnectorError('unauthorized')
  const { connectionId, settings, from, to } = row
  const owners = ownersOn(source.orgId)
  return { ...(await openConnectionReader(deps, { orgId: source.orgId, connectionId }, kind)), connectionId, settings, validityColumns: (from || to) && validityOn(source.orgId) ? { from, to } : null, ownerColumn: owners ? row.ownerColumn : null, owners }
}

/** The same for a connection without a source: a person chooses what to connect. */
export async function openConnectionReader(deps: ConnectionDeps, { orgId, connectionId }: ConnectorConnection, kind: KnowledgeConnectionKind): Promise<OwnReader> {
  return connectionReader<ConnectionSession, KnowledgeConnectionProblem>(
    () => openConnection(deps, orgId, connectionId),
    (problem) => noteConnection(deps, orgId, connectionId, problem),
    kind,
  )
}

/** What the readers of a document system ask of us around their calls. */
export const hostOf = (deps: ConnectionDeps, connection: ConnectorConnection, kind: KnowledgeConnectionKind): SystemHost => ({
  open: () => openConnectionReader(deps, connection, kind),
  look: () => lookAgain(deps, connection.orgId, connection.connectionId),
  now: deps.now,
})
