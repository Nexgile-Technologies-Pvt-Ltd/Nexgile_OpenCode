/**
 * CLI-6: what the desktop app's engine tells its window about chats that come from the cloud to this computer
 * (`chatToComputer:*`): what would come, in which folder it can go on, how far it is, and why it stopped. The words are the window's.
 *
 * Browser-safe: types, and the link that asks for it.
 */
import type { MoveProblem } from './to-cloud.ts'
import type { MoveFolderLook, MoveFolderStays } from './types.ts'

/** A chat of a cloud workspace, as a link or a window of that workspace names it. `organisation`: its number or its short name. */
export interface CloudChat {
  /** The address of the cloud, without a path. */
  address: string
  organisation: string
  workspaceId: string
  chatId: string
}

/** `nexgilecode://cloud-chat/<organisation>/<workspace>/<chat>?at=<address>` opens the question in the desktop app. */
export const CLOUD_CHAT_LINK = 'cloud-chat'

/** The action that the desktop app's window gets of such a link; it only asks. */
export const BRING_CHAT_ACTION = 'bring-chat'

export const cloudChatLink = ({ address, organisation, workspaceId, chatId }: CloudChat): string =>
  `nexgilecode://${CLOUD_CHAT_LINK}/${[organisation, workspaceId, chatId].map(encodeURIComponent).join('/')}?at=${encodeURIComponent(address)}`

const NAME = /^[A-Za-z0-9._-]{1,200}$/

/** Reads what a link says, and nothing else than the four words of it. Null for one that names no chat. */
export function cloudChatOf(params: Record<string, string | undefined>): CloudChat | null {
  const { at, organisation, workspace, chat } = params
  if (!at || at.length > 300 || ![organisation, workspace, chat].every(name => name !== undefined && NAME.test(name))) return null
  try {
    const { origin, protocol } = new URL(at)
    return protocol === 'https:' || protocol === 'http:' ? { address: origin, organisation: organisation!, workspaceId: workspace!, chatId: chat! } : null
  } catch {
    return null
  }
}

/**
 * `beside`: a folder of its own beside the one that is here, on the chat's branch, so that open work is not touched;
 * `in`: the folder that is here; `new`: a new folder with all of it, since the repository is not here.
 */
export type PlaceKind = 'beside' | 'in' | 'new'

/** Why the chat can not go on in the folder that is here. */
export type PlaceBlock = 'open_changes' | 'git_busy' | 'submodules' | 'no_commit'

export interface PlaceHere {
  kind: PlaceKind
  /** What the answer names: the folder that is here, or for `new` the one in which the new one is made. */
  at: string
  /** The folder in which the chat will work. `shown`: with `~`. */
  folder: string
  shown: string
  /** The folder that is here, as a person reads it; none for `new`. */
  beside?: string
  /** The branch that it will have, and the one that the folder of `in` has now. */
  branch: string | null
  branchNow?: string | null
  /** The chat worked there before it went to the cloud. */
  isOfFirstChat?: true
  blocked?: PlaceBlock
}

/** Which chat it goes on in: a new one, the one here that went out, or a new one beside it, since that one went on too. */
export type ComesAs = { kind: 'new' } | { kind: 'first' | 'beside'; name: string }

export interface ToComputerLook {
  chat: { name: string; steps: number; pictures: number }
  workspace: string
  organisation: string
  comesAs: ComesAs
  /** The workspaces of this computer. The one of the chat that is here already is the only one then. */
  spaces: Array<{ id: string; name: string }>
  folders: MoveFolderLook[]
  stays: MoveFolderStays[]
  bytes: number
  /** The agent works in it at this moment: it ends its step first. */
  isWorking: boolean
  /** The best one first; empty for a chat without a folder. */
  places: PlaceHere[]
}

/** `other_address`: this computer is signed in at another one (`here`). */
export type ToComputerAnswer =
  | { state: 'ready'; look: ToComputerLook }
  /** The workspace wakes up: asked again after a few seconds. */
  | { state: 'starting' }
  | { state: 'problem'; problem: MoveProblem }
  | { state: 'other_address'; here: string }

/** What a folder that the person chose is to this chat. `other_repository`: it belongs to another one, in which no new one is made. */
export type FolderAnswer = { places: PlaceHere[] } | { problem: 'no_folder' | 'no_access' | 'other_repository' }

export interface BringRequest {
  chat: CloudChat
  /** The workspace of this computer in which the chat will be. */
  spaceId: string
  /** Null for a chat without a folder. */
  place: Pick<PlaceHere, 'kind' | 'at'> | null
}

/**
 * `waking`: the workspace starts; `ending_step`: the agent ends the step that it is in; `packing`: the workspace makes the file;
 * `loading`: it is on its way; `placing`: the folder and the chat are made here; `done`; `failed`: see `problem`; `stopped`: nothing of it is here.
 */
export type ComingStep = 'waking' | 'ending_step' | 'packing' | 'loading' | 'placing' | 'done' | 'failed' | 'stopped'

export interface ComingChat {
  id: string
  chat: CloudChat
  /** The chat's name, and where it comes from. */
  name: string
  workspace: string
  organisation: string
  step: ComingStep
  loadedBytes: number
  /** 0 until the file is made. */
  bytes: number
  /** Nobody answers at this moment; it goes on by itself. */
  isCutOff: boolean
  problem: MoveProblem | null
  /** Trying again goes on where it stopped; without it the person looks again. */
  canGoOn: boolean
  /** Once it is here. */
  here: { spaceId: string; sessionId: string; folder: string | null; branch: string | null; comesAs: ComesAs['kind']; differs: number } | null
}

export interface ToComputerOverview {
  /** The organisations of this person that have it, by their numbers. */
  offeredBy: string[]
  coming: ComingChat[]
}
