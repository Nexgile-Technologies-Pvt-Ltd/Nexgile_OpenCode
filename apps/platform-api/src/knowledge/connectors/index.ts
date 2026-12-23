/** The connectors of the document systems (SRC-3 and later), each over the organisation's connections (SRC-2). */
import type { ConnectionDeps } from '../connections/service.ts'
import { ConnectorRegistry } from './connector.ts'
import { SharePointConnector } from './sharepoint.ts'

export function knowledgeConnectorsOver(connections: ConnectionDeps): ConnectorRegistry {
  const connectors = new ConnectorRegistry()
  connectors.register(new SharePointConnector(connections))
  return connectors
}
