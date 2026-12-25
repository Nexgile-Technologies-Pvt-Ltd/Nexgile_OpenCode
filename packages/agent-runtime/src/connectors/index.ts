/**
 * The connectors to business systems, and which one belongs to a connection of an area. Only the gateway and the program may import from
 * this folder: nothing else calls a business system.
 */
import type { ToolConnector } from '../contracts/index.ts'
import { getConnection, type ConnectionRow, type Store } from '../store/index.ts'
import { createSqlConnector, type SqlConnector } from './sql/index.ts'

export interface ConnectorsParts {
  store: Store
  /** The value of a secret of the area, for the one connector that needs it now. Rejects when it cannot be read. */
  secretOf(areaId: string, name: string): Promise<string>
  /** The connectors of the other kinds of connections, such as `openapi`. */
  others?: Partial<Record<string, ToolConnector>>
}

export interface Connectors {
  /** The connector for a connection of the area, or null when there is no such connection or nobody can speak with its kind. */
  of(areaId: string, connection: string): Promise<ToolConnector | null>
  /** For an administrator: what the account of a database may do. */
  inspectDatabase: SqlConnector['inspect']
  /** Reads that run end first. */
  close(): void
}

/** The connection, its settings and its secret are read again for each call: a change works at once, without a restart. */
export function connectorsOf({ store, secretOf, others = {} }: ConnectorsParts): Connectors {
  const rowOf = (areaId: string, name: string): Promise<ConnectionRow | null> => store.inArea(areaId, (tx) => getConnection(tx, name), 'connectors.connection')
  const sql = createSqlConnector({
    async connectionOf(areaId, name) {
      const row = await rowOf(areaId, name)
      if (row?.kind !== 'sql' || row.secret === null) return null
      return { settings: row.settings, password: await secretOf(areaId, row.secret) }
    },
  })
  const byKind = new Map<string, ToolConnector>([...Object.entries(others).flatMap(([kind, connector]) => (connector ? [[kind, connector] as const] : [])), ['sql', sql]])
  return {
    async of(areaId, connection) {
      const row = await rowOf(areaId, connection)
      return (row && byKind.get(row.kind)) ?? null
    },
    inspectDatabase: sql.inspect,
    close: () => sql.close(),
  }
}
