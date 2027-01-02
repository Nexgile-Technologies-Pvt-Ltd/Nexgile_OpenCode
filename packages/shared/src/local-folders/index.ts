/**
 * A folder of this computer that the person's own chats in the cloud may use (CLI-7, docs/desktop/share-a-folder.md): what the desktop app knows of it, for its
 * windows. The work is in `packages/server-core/src/local-folders`. Browser-safe.
 */

/** How far an organisation, or the operator, lets its people go. Each one holds the ones before it. */
export type FolderReach = 'off' | 'read' | 'write' | 'commands'

export interface FolderOfComputer {
  path: string
  write: boolean
  /** False: it was moved, or its drive is not connected. */
  isThere: boolean
}

/** Why the cloud uses nothing of this computer any more, although nobody pressed Stop here. */
export type FolderShareEnd = 'time' | 'elsewhere' | 'not_allowed' | 'signed_out' | 'managed'

export interface FolderShare {
  id: string
  address: string
  organisation: { id: string; name: string }
  folders: FolderOfComputer[]
  mayRun: boolean
  /** Each change of a file is asked here too. */
  asksBeforeWrite: boolean
  /** ISO */
  until: string
  /** `waits`: the cloud cannot reach this computer at this moment; it goes on trying. `outside`: the organisation lets nobody in from this network. */
  line: 'open' | 'waits' | 'outside'
  /** Calls under way. */
  running: number
}

export type FolderCallKind = 'folders' | 'list' | 'read' | 'search' | 'write' | 'run'
/** Why this computer said no, as the cloud hears it (`COMPUTER_NOS` of `@nexgile/platform-client/computer-line`). */
export type FolderCallNo = string

/** One thing that a chat did here, or was refused. */
export interface FolderCall {
  id: string
  /** Milliseconds */
  at: number
  kind: FolderCallKind
  /** The path from the picked folder on, the command, or the words that were searched. */
  about: string
  chat: string
  workspace: string
  state: 'running' | 'done' | 'no' | 'unknown'
  why?: FolderCallNo
  /** Of a command. */
  exitCode?: number | null
}

/** A command or a change that waits for the person here. */
export interface FolderQuestion {
  id: string
  kind: 'write' | 'run'
  /** The whole command, or the whole path. */
  about: string
  /** Where the command runs. */
  folder: string
  chat: string
  workspace: string
  /** Milliseconds: after it nothing is done. */
  until: number
  /** Of a command: this computer keeps it to the picked folders. */
  isSandboxed: boolean
  /** Of a change: the file is new. */
  isNew: boolean
  bytes?: number
  /** Of a change: what stands there starts programs or says what agents may do, so it is asked each time. */
  isProtected?: true
}

export interface LocalFoldersState {
  /** Off on every program that is not a person's own computer. */
  isOffered: boolean
  share: FolderShare | null
  ended: { why: FolderShareEnd; at: number } | null
  questions: FolderQuestion[]
  /** Only the newest, the newest first: `localFolders:getCalls` has all of them. */
  calls: FolderCall[]
}

export const NO_LOCAL_FOLDERS: LocalFoldersState = { isOffered: false, share: null, ended: null, questions: [], calls: [] }

export interface FolderOffer {
  id: string
  name: string
  /** What the organisation allows at most. */
  reach: FolderReach
  /** Where this person can change it; null: only an administrator can. */
  rulesUrl: string | null
}

/** Where a folder can be given to, for the form. An organisation without the feature is not in it. */
export type FolderPlaces =
  | { state: 'ready'; computer: string; organisations: FolderOffer[] }
  | { state: 'signed_out' }
  | { state: 'managed' }
  | { state: 'unreachable' }

export const SHARE_HOURS = [1, 8, 24, 7 * 24] as const
export const SHARE_HOURS_AT_FIRST = 24

export interface ShareFoldersRequest {
  organisation: { id: string; name: string }
  folders: Array<{ path: string; write: boolean }>
  mayRun: boolean
  asksBeforeWrite: boolean
  hours: number
}

/** Why a folder cannot be picked, or was not shared. */
export type ShareFoldersNo =
  | 'whole_disk' | 'home' | 'private' | 'control' | 'not_absolute' | 'not_there' | 'not_a_folder' | 'too_many'
  | 'signed_out' | 'managed' | 'rules' | 'switched_off' | 'computers' | 'unreachable' | 'failed'

export type ShareFoldersResult = { ok: true } | { ok: false; why: ShareFoldersNo; /** Which folder it is about. */ path?: string }
