/** The connectors of this process: the document systems whose sources the sync copies (SRC-3, SRC-4, SRC-12, SRC-10, SRC-13, KNW-6), and how a person chooses in them. */
import { type KnowledgeConnectionKind, MEETING_CONNECTION_KINDS } from '@nexgile/platform-client'
import type { PickerCalls, SourcePicker } from '../connections/picker.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { confluencePicker } from './confluence-picker.ts'
import { ConfluenceConnector } from './confluence.ts'
import { ConnectorRegistry } from './connector.ts'
import { folderPicker, type PlaceRules } from './folder-picker.ts'
import { drivePlaces, GoogleDriveConnector } from './google-drive.ts'
import { NotionConnector, notionPlaces } from './notion.ts'
import { RelayConnector, relayPlaces } from './relay.ts'
import { SharePointConnector, sharepointPlaces } from './sharepoint.ts'
import { MeetingsConnector } from '../meetings/reader.ts'
import { SlackConnector } from '../threads/slack/connector.ts'
import { TeamsConnector } from '../threads/teams/connector.ts'

export function connectorsFor(connections: ConnectionDeps): ConnectorRegistry {
  const registry = new ConnectorRegistry()
  registry.register(new SharePointConnector(connections))
  registry.register(new GoogleDriveConnector(connections))
  registry.register(new NotionConnector(connections))
  registry.register(new RelayConnector(connections))
  registry.register(new SlackConnector(connections))
  registry.register(new TeamsConnector(connections))
  for (const kind of MEETING_CONNECTION_KINDS) registry.register(new MeetingsConnector(kind, connections))
  registry.register(new ConfluenceConnector('confluence_cloud', connections))
  registry.register(new ConfluenceConnector('confluence_datacenter', connections))
  return registry
}

/** Null for a kind whose places are not chosen here (`KNOWLEDGE_CHOOSABLE_KINDS`). */
export function pickerOf(kind: KnowledgeConnectionKind, calls: PickerCalls): SourcePicker | null {
  if (kind === 'sharepoint') return folderPicker(calls, new SharePointConnector(calls.connections))
  if (kind === 'google_drive') return folderPicker(calls, new GoogleDriveConnector(calls.connections))
  if (kind === 'notion') return folderPicker(calls, new NotionConnector(calls.connections))
  if (kind === 'relay') return folderPicker(calls, new RelayConnector(calls.connections))
  return kind === 'confluence_cloud' || kind === 'confluence_datacenter' ? confluencePicker(kind, calls) : null
}

const PLACE_RULES: Readonly<Record<string, PlaceRules | undefined>> = { sharepoint: sharepointPlaces, google_drive: drivePlaces, notion: notionPlaces, relay: relayPlaces }
/** How a kind whose places are browsed writes them down; null for one whose places are not. `kind`: of a source. */
export const placeRulesOf = (kind: string): PlaceRules | null => PLACE_RULES[kind] ?? null
