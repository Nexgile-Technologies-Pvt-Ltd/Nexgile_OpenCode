/** The places documents can be in, as the first question on **Knowledge** names them. */
import type { KnowledgeConnection, KnowledgeConnectionKind } from '@nexgile/platform-client'

export type DocumentHomeId = 'confluence' | 'sharepoint' | 'drive' | 'notion' | 'network' | 'other'

export interface DocumentHome {
  id: DocumentHomeId
  name: string
  hint: string
  /** The kinds of connection that reach it; the form of a new one starts with the first. */
  kinds: readonly [KnowledgeConnectionKind, ...KnowledgeConnectionKind[]]
  notYet: string
  connect: string
}

export const DOCUMENT_HOMES: readonly DocumentHome[] = [
  { id: 'confluence', name: 'specs.knowledge.where.confluence', hint: 'specs.knowledge.where.confluenceHint', kinds: ['confluence_cloud', 'confluence_datacenter'], notYet: 'specs.knowledge.where.notYet', connect: 'specs.knowledge.where.connect' },
  { id: 'sharepoint', name: 'specs.knowledge.where.sharepoint', hint: 'specs.knowledge.where.sharepointHint', kinds: ['sharepoint'], notYet: 'specs.knowledge.where.notYet', connect: 'specs.knowledge.where.connect' },
  { id: 'drive', name: 'specs.knowledge.where.drive', hint: 'specs.knowledge.where.driveHint', kinds: ['google_drive'], notYet: 'specs.knowledge.where.notYet', connect: 'specs.knowledge.where.connect' },
  { id: 'notion', name: 'specs.knowledge.where.notion', hint: 'specs.knowledge.where.notionHint', kinds: ['notion'], notYet: 'specs.knowledge.where.notYet', connect: 'specs.knowledge.where.connect' },
  { id: 'network', name: 'specs.knowledge.where.network', hint: 'specs.knowledge.where.networkHint', kinds: ['relay'], notYet: 'specs.knowledge.where.networkNotYet', connect: 'specs.knowledge.where.networkConnect' },
  { id: 'other', name: 'specs.knowledge.where.other', hint: 'specs.knowledge.where.otherHint', kinds: ['mcp'], notYet: 'specs.knowledge.where.otherNotYet', connect: 'specs.knowledge.where.otherConnect' },
]

/** The connection a place of this home is chosen from, or null. One that is paused gives nothing now. */
export const connectionOf = <C extends Pick<KnowledgeConnection, 'kind' | 'state'>>(home: DocumentHome, connections: readonly C[]): C | null =>
  connections.find((c) => home.kinds.includes(c.kind) && c.state !== 'paused') ?? null
