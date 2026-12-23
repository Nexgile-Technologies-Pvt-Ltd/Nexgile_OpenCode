/** The connectors of this process: the document systems whose sources the sync copies (SRC-3, SRC-4), and how a person chooses in them. */
import type { KnowledgeConnectionKind } from '@nexgile/platform-client'
import type { PickerCalls, SourcePicker } from '../connections/picker.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { confluencePicker } from './confluence-picker.ts'
import { ConfluenceConnector } from './confluence.ts'
import { ConnectorRegistry } from './connector.ts'
import { sharepointPicker } from './sharepoint-picker.ts'
import { SharePointConnector } from './sharepoint.ts'

export function connectorsFor(connections: ConnectionDeps): ConnectorRegistry {
  const registry = new ConnectorRegistry()
  registry.register(new SharePointConnector(connections))
  registry.register(new ConfluenceConnector('confluence_cloud', connections))
  registry.register(new ConfluenceConnector('confluence_datacenter', connections))
  return registry
}

/** Null for a kind whose places cannot be chosen yet (`KNOWLEDGE_CHOOSABLE_KINDS`). */
export function pickerOf(kind: KnowledgeConnectionKind, calls: PickerCalls): SourcePicker | null {
  if (kind === 'sharepoint') return sharepointPicker(calls)
  return kind === 'confluence_cloud' || kind === 'confluence_datacenter' ? confluencePicker(kind, calls) : null
}
