/**
 * CLI-5: a chat that moves between the computer and the cloud. What goes along, what stays, and what stands in the file
 * that carries it. Both sides read these types: the desktop app packs, a cloud workspace unpacks, and CLI-6 the other way.
 *
 * Browser-safe: types and plain values only.
 */

import type { PermissionMode } from '../agent/mode-types.ts'

/** The version of the file. A side that reads a newer one says that it has to be updated; nothing is guessed. */
export const CHAT_MOVE_VERSION = 1

/** What one move may weigh. */
export const CHAT_MOVE_MAX_BYTES = 500 * 1024 * 1024
/** How many changed files one move may hold; more is a folder that nobody told Git to ignore. */
export const CHAT_MOVE_MAX_FILES = 20_000

export type MoveSystem = 'win32' | 'darwin' | 'linux'

/** The person's answer to a key that was found in a file: the file stays here, or it goes as it is. */
export type KeyDecision = 'leave' | 'send'

/** Where a key was found: in a file as it lies there, in a commit that nobody else has yet, or in a file of the chat. */
export type KeyPlace = 'file' | 'commit' | 'chat'

export interface MoveKeyFinding {
  /** What an answer is given to: one file of one folder, or one file of the chat. */
  id: string
  place: KeyPlace
  /** From the root of its repository, with `/`; of a file of the chat, its name. */
  path: string
  /** From 1; null when the file's name alone says it (`id_rsa`). */
  line: number | null
  /** How many more lines of this file hold one. */
  more: number
}

/** One changed file as a person reads it. */
export interface MoveChangedFile {
  path: string
  what: 'new' | 'changed' | 'deleted' | 'conflict'
  bytes: number
}

/** What a look at one folder says, before anything is sent. */
export interface MoveFolderLook {
  name: string
  /** The folder on this side. */
  folder: string
  kind: 'repository' | 'folder'
  /** Inside of another folder of the chat (a submodule), with `/`. */
  at?: string
  branch: string | null
  /** The commit it stands at, short; null without one. */
  commit: string | null
  /** Commits that its Git host does not have. */
  commits: number
  /** The first line of the newest of them, at most ten. */
  commitTitles: string[]
  files: MoveChangedFile[]
  /** How many files there are in all: `files` holds at most 200. */
  fileCount: number
  /** Ignored files and folders, which never go along; at most 50, folders end in `/`. */
  ignored: string[]
  ignoredCount: number
  /** Files that Git was told not to look at, and that differ: they stay here too. */
  hidden: string[]
  /** Other Git folders inside of this one: they stay here. */
  nested: string[]
  stashes: number
  bytes: number
  /** Why it can not go now: one of these codes, said in words by the screen. */
  blocked?: MoveBlock
}

export type MoveBlock =
  /** In the middle of a rebase, a bisect or a row of cherry-picks. */
  | 'git_busy'
  | 'too_large'
  | 'too_many_files'
  /** Git does not answer here (another owner, a damaged repository). */
  | 'git_failed'

/** A folder that does not go along at all, with the reason. */
export interface MoveFolderStays {
  folder: string
  why: 'home' | 'root' | 'missing' | 'too_large' | 'too_many_files'
}

/** What the chat uses here and does not find there. */
export interface MoveLacks {
  /** Sources of this computer: a program that runs here, or an address only this computer reaches. */
  sources: Array<{ slug: string; name: string; why: 'local' | 'unknown' }>
  /** The person's own browser was used in this chat. */
  browser: boolean
  /** The screen of the computer was used in this chat. */
  computer: boolean
}

/** Everything the screen shows before sending. */
export interface MoveLook {
  chat: { id: string; name: string; steps: number; pictures: number; files: number; bytes: number }
  folders: MoveFolderLook[]
  stays: MoveFolderStays[]
  keys: MoveKeyFinding[]
  /** Lines with a key in the chat itself: they are hidden in what goes, without a question. */
  hiddenInChat: number
  /** Files too large to be searched for keys. */
  notSearched: string[]
  lacks: MoveLacks
  bytes: number
}

/* ------------------------------------------------------------------------------------------------ the file --- */

export interface PackEntry {
  name: string
  size: number
  sha256: string
}

/** One line of the index that differs from the commit. `sha` null: the file is not in the index. */
export interface PackedIndexEntry {
  path: string
  mode: string
  sha: string | null
  stage: 0 | 1 | 2 | 3
}

/** One file of the working folder that differs from the index. */
export interface PackedFile {
  path: string
  kind: 'file' | 'link' | 'gone'
  executable?: boolean
  /** The name of its entry; none for `gone`. */
  entry?: string
}

export interface PackedLargeFile {
  oid: string
  size: number
  entry: string
  /** Where it lies in the commit that the folder stands at; none when only an older commit has it. */
  path?: string
  /** Its copies there: the same content under other names. */
  copies?: string[]
}

export interface PackedGit {
  objectFormat: 'sha1' | 'sha256'
  /** Without names and passwords. */
  remotes: Array<{ name: string; url: string }>
  head: string | null
  branch: string | null
  /** `tip`: the commit that this side knows of it. */
  upstream: { remote: string; branch: string; tip: string | null } | null
  /** Commits that the pack builds on and does not hold. */
  bases: string[]
  /** Commits whose parents this side does not have either. */
  shallow: string[]
  /** The entry with the objects; none when the other side has all of them. */
  objects?: string
  /** Files of a merge, a cherry-pick or a revert that is under way (`MERGE_HEAD`). */
  underWay: Record<string, string>
  index: PackedIndexEntry[]
  intentToAdd: string[]
  largeFiles: PackedLargeFile[]
  /** What `git status --porcelain=v2` says here; none when something was left out. */
  status: string[] | null
  /** The commits stayed here, because one of them holds a key: what they changed arrives as staged. */
  commitsStayed?: number
}

export interface PackedFolder {
  name: string
  /** Its absolute path where it comes from, and another one that leads there through a link. */
  from: string
  alias?: string
  /** Its place inside of the folder `inside`, for a submodule. */
  at?: string
  inside?: number
  git: PackedGit | null
  files: PackedFile[]
  /** Paths that the person left out, or that can not go. */
  left: string[]
  ignored: string[]
  ignoredCount: number
}

export interface PackedChat {
  id: string
  name: string
  /** The chat's own folder where it comes from: the messages name files in it. */
  folder: string
  messages: number
  lastMessageId: string | null
  files: Array<{ path: string; entry: string; /** Words that may name paths. */ isText?: true; /** A card of an answer about data, or a question that one is made of, and the app there wrote it itself. */ isOwnAnswer?: true }>
  /** Files of the chat that stayed, because they hold a key. */
  left: string[]
  /** `chat/engine` is there: what the agent's engine wrote down. */
  hasEngineRecord: boolean
  /** Its moves before this one, the oldest first: the side that knows one of them too lets this chat go on in its own. */
  moves?: Array<{ id: string; lastMessageId: string | null }>
  settings: {
    codingMode?: boolean
    modeSlug?: string
    /** The chat gets no looser mode than this one; what the other side allows holds all the same. */
    permissionModeAtMost?: PermissionMode
    supervised?: boolean
    memoryEnabled?: boolean
    /** What is left of what the person lets it cost, in US dollars. */
    costLimitUsd?: number
    /** Sources that were on, by their short name. */
    sources: Array<{ slug: string; name: string }>
  }
}

/** What stands at the end of the file: all of it is checked again by the side that reads it. */
export interface ChatMovePack {
  version: typeof CHAT_MOVE_VERSION
  id: string
  from: { side: 'computer' | 'cloud'; system: MoveSystem; home?: string }
  chat: PackedChat
  folders: PackedFolder[]
  /** Where the chat worked: a folder of `folders`, and the place in it. */
  works: { folder: number; path: string } | null
  alsoWorks: Array<{ folder: number; path: string }>
  stays: MoveFolderStays[]
  lacks: MoveLacks
}

export interface TakenChat {
  chatId: string
  /** The folder it works in now, and its branch. */
  folder: string | null
  branch: string | null
  /** The branch has another name than before, since the old one is taken here. */
  isRenamed: boolean
  /** Files that are not as they were; empty in every case that is known. */
  differs: string[]
  /** It went on in the chat that was here already. */
  isJoined?: true
  /** It works in the folder that was here already. */
  inPlace?: true
  /** The chat here that went on after the move as well: what came is a chat beside it. */
  beside?: string
}
