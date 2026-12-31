/**
 * What the sources of knowledge bases need of a document system (KBS-8, docs/agents/document-systems.md): which systems there are, a system that is open with the account of a connection,
 * and why one could not be asked. The connectors know how to sign in and to call (`../connectors/document-systems`), and the program hands them over, so nothing here calls a business system.
 */
import type { SourceReader } from '@nexgile/document-systems/connector'
import type { NoticesOfSystem } from '@nexgile/document-systems/notices'
import type { PlacesOfSystem } from '@nexgile/document-systems/places'
import { ConnectionProblem } from '@nexgile/document-systems/problems'
import type { AskedNodeStore } from '@nexgile/document-systems/source-tree'

interface AboutSystem {
  title: string
  /** It says who may read a document. */
  hasRights: boolean
  /** It lists only what has changed, when it was listed once. */
  saysWhatChanged: boolean
  /** It finds a place by a part of its name. */
  isSearched: boolean
}
export const SYSTEMS = {
  sharepoint: { title: 'SharePoint', hasRights: true, saysWhatChanged: true, isSearched: false },
  google_drive: { title: 'Google Drive', hasRights: true, saysWhatChanged: true, isSearched: false },
  confluence: { title: 'Confluence', hasRights: true, saysWhatChanged: false, isSearched: true },
  confluence_data_center: { title: 'Confluence Data Center', hasRights: true, saysWhatChanged: false, isSearched: true },
  notion: { title: 'Notion', hasRights: false, saysWhatChanged: false, isSearched: true },
} as const satisfies Record<string, AboutSystem>
export type SystemName = keyof typeof SYSTEMS
export const SYSTEM_NAMES = Object.keys(SYSTEMS) as [SystemName, ...SystemName[]]
export const aboutSystem = (name: SystemName): AboutSystem => SYSTEMS[name]

/** What a source keeps besides what the package knows. */
export interface NodesOfSource extends AskedNodeStore {
  /** Of these folders, those that the last listing has found. */
  folders(ids: readonly string[]): Promise<ReadonlySet<string>>
  /** The addresses of pages by their titles, as the last listing has found them. */
  addresses(titles: readonly string[]): Promise<ReadonlyMap<string, string>>
}

export interface OpenSystem {
  system: SystemName
  places: PlacesOfSystem
  /** What a place is that somebody has chosen: a library, a folder, a list, the pages of a site, a drive, a space, a page or a database. */
  kindOf(place: string, settings: Record<string, unknown>): string
  /** `settings`: what `places.choose` has given. */
  reader(settings: unknown, nodes: NodesOfSource): SourceReader
  /** Asks the system to say when something was changed (KNW-7). Null: it says nothing by itself. */
  notices(): NoticesOfSystem | null
  /** Why a call was refused, for whoever looks after the connection. Null: nothing is wrong with it, or nobody has asked yet. */
  problem(): SystemProblem | null
}
export interface OpensSystems {
  /** Rejects with a `SystemProblem`, or with what says why the settings cannot be read. */
  open(areaId: string, connection: string, given?: { signal?: AbortSignal; /** Nobody chooses a place: where they were some hours ago is good enough, and a refusal looks for them anew. */ isByItself?: boolean }): Promise<OpenSystem>
}

/**
 * - these pass by themselves: `unreachable`, `address_unknown`, `too_many_requests`, and `held`: a person holds the connection back
 * - an administrator has to do something about all others
 */
export type SystemProblemCode =
  | 'unreachable' | 'address_unknown' | 'address_invalid' | 'not_trusted' | 'too_many_requests' | 'credential_refused' | 'rights_missing' | 'policy_blocked' | 'api_disabled'
  | 'not_confluence' | 'version_too_old' | 'personal_token' | 'places_closed' | 'no_secret' | 'held'

/** The detail of a problem: the answer was longer than whoever asked wanted to read. A smaller page may fit. */
export const TOO_LARGE = 'too_large'

/** Why a document system could not be asked, with a word of ours and a sentence for whoever looks after the connection. Nothing that the system wrote stands in it. */
export class SystemProblem extends ConnectionProblem<SystemProblemCode> {}
