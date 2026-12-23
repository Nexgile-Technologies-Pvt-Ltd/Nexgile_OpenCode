/** The connectors of this process: the document systems whose sources the sync copies (SRC-4; SRC-3 adds SharePoint's). */
import type { ConnectionDeps } from '../connections/service.ts'
import { ConfluenceConnector } from './confluence.ts'
import { ConnectorRegistry } from './connector.ts'

export function connectorsFor(connections: ConnectionDeps): ConnectorRegistry {
  const registry = new ConnectorRegistry()
  registry.register(new ConfluenceConnector('confluence_cloud', connections))
  registry.register(new ConfluenceConnector('confluence_datacenter', connections))
  return registry
}
