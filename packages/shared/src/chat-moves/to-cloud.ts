/**
 * CLI-5: what the desktop app's engine tells its window about chats that move to the cloud (`chatMoves:*`): where a chat can
 * go, how far each move is, and why one stopped. The words are the window's.
 *
 * Browser-safe: types only.
 */
import type { KeyDecision, MoveLook } from './types.ts'

export interface MoveWorkspace {
  id: string
  name: string
  /** `running`, `stopped`, … as Nexgile Cloud names it. */
  state: string
  hasRepository: boolean
}

export interface MoveOrganisation {
  id: string
  slug: string
  name: string
  /** Those with the chat's repository first. */
  workspaces: MoveWorkspace[]
  /** The page that makes a workspace, with the chat's repository chosen; null when this person may not make one. */
  newWorkspaceUrl: string | null
  /** The chat's repository as this organisation calls it; null when it did not connect it. */
  repository: string | null
}

/** `off`: signed in, and none of the person's organisations has it. */
export type MoveTargets = { state: 'ok'; organisations: MoveOrganisation[] } | { state: 'needs_sign_in' | 'unreachable' | 'off' }

export interface MoveTarget {
  orgId: string
  orgSlug: string
  organisation: string
  workspaceId: string
  workspace: string
}

export interface MoveRequest {
  /** The local workspace of the chat. */
  workspaceId: string
  sessionId: string
  target: MoveTarget
  /** For each key that was found, by its id. */
  answers: Record<string, KeyDecision>
}

/**
 * `waking`: the workspace starts; `packing`: the file is made; `sending`: it is on its way; `taking`: the workspace makes the
 * chat; `done`: it is there; `failed`: see `problem`; `stopped`: the person stopped it, and nothing of it is there.
 */
export type MoveStep = 'waking' | 'packing' | 'sending' | 'taking' | 'done' | 'failed' | 'stopped'

export type MoveProblem =
  | 'needs_sign_in'
  | 'unreachable'
  /** Switched off in the organisation. */
  | 'off'
  /** No right to work in this workspace, or it is gone. */
  | 'no_workspace'
  | 'workspace_outdated'
  | 'workspace_failed'
  | 'no_room'
  /** On this computer, for the file. */
  | 'no_room_here'
  | 'too_large'
  | 'too_many'
  /** A key came into a file after the person looked: they look again. */
  | 'new_key'
  /** Git is in the middle of something there, or does not answer. */
  | 'folder'
  /** The chat works, or it is gone. */
  | 'busy'
  | 'no_chat'
  /** What was sent is gone. */
  | 'too_late'
  /** On the way to the computer (CLI-6): something is open now in the folder that the person chose. */
  | 'folder_changed'
  /** A file that Git ignores lies there where one of the chat belongs. */
  | 'in_the_way'
  /** Nothing can be written there. */
  | 'no_access'
  /** This computer has no workspace of its own. */
  | 'no_space'
  /** The cloud is newer than this app and says something that it can not read. */
  | 'app_outdated'
  | 'failed'

/** What goes along, or why it can not. */
export type ChatToCloudLook = MoveLook | { problem: MoveProblem }

export interface MoveUnderWay {
  id: string
  workspaceId: string
  sessionId: string
  target: MoveTarget
  step: MoveStep
  sentBytes: number
  /** 0 until the file is made. */
  bytes: number
  /** Nobody answers at this moment; it goes on by itself. */
  isCutOff: boolean
  problem: MoveProblem | null
  /** Trying again goes on where it stopped; without it a new look is needed. */
  canGoOn: boolean
  /** The page of the chat in the cloud, once it is there. */
  url: string | null
}

/** `isOffered`: signed in, and an organisation of the person has it. */
export interface MoveOverview {
  isOffered: boolean
  moves: MoveUnderWay[]
}
