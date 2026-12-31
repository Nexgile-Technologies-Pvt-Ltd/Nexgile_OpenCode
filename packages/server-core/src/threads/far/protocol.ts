/**
 * What a workspace and the machine of one of its threads tell each other (MCH-2, issue #2327).
 *
 * The machine of the thread ("the machine" here) runs the thread as any thread runs: its own engine, its own checkout, its own chat. The
 * workspace has the thread's record and its chat as the machine told them, and hands on what the thread is told. Neither reaches the other:
 * each message goes over the platform's line (packages/platform-client/src/internal/thread-line.ts), which reads none of it.
 *
 * Two directions, two promises:
 *
 * - **The machine tells** (`told`): what its record, its chats and its files are now, as what changed since the last time that the workspace
 *   said yes. A message that is lost is told again with the next one, and one that comes twice changes nothing: nothing of it is a step that
 *   is added, all of it is what is now. What has to be done once for it, a report above all, has a name (`Happening.id`), by which the
 *   workspace knows it again.
 * - **The workspace hands on** (`Note`): each has a number, is on the workspace's disk before it is sent, and is sent until the machine says
 *   that it did it (`done`). The machine keeps on its disk which one it did last.
 */
import { CodedError, formatAttachmentBytes } from '@nexgile/shared/protocol'
import type { ProjectChatEntry, ThreadRecord, ThreadReport } from '@nexgile/shared/threads'
import type { Message } from '@nexgile/core/types'
import type { CredentialId, StoredCredential } from '@nexgile/shared/credentials'
import type { LibraryItem, LibraryVersion, ProjectUsageRecord } from '@nexgile/shared/projects'
import type { ThreadAppStatus } from '@nexgile/shared/threads/apps'
import type { PersonMessageExtra } from '../runner'
import type { SessionPicture } from '../../sessions/session-manager/far-sessions'
import type { WorkHead } from './work'

/** One part of a file on the line, before it is written as text: with what is around it, well under the 8 MiB of a message. */
export const FILE_PART_BYTES = 3 * 1024 * 1024
/** How much of the chats goes in one message. */
export const CHAT_PART_CHARS = 2 * 1024 * 1024

/** What a page's call, or its answer, may be at most: a message of the line has 8 MiB, with what is around it. */
const CALL_MAX_BYTES = 8 * 1024 * 1024 - 64 * 1024

/** Refuses what is too large for one message, by the code that a page knows from its own connection: a file is then brought by `file:exportTransfer`. */
export function fitsTheLine(value: unknown): void {
  const size = Buffer.byteLength(JSON.stringify(value) ?? '')
  if (size > CALL_MAX_BYTES) throw new CodedError('TRANSFER_TOO_LARGE', `This is ${formatAttachmentBytes(size)}, more than one message can carry to or from the machine of a thread (${formatAttachmentBytes(CALL_MAX_BYTES)}).`, { size, limit: CALL_MAX_BYTES })
}

/** Whoever did something in the workspace. `rights` as in `Principal`: only of somebody whose own roles do not have all of them (CTL-3). */
export interface Person { userId: string; name: string | null; role: 'owner' | 'editor' | 'viewer'; rights?: readonly string[] }

// ─── The machine to its workspace ──────────────────────────────────────────

/** What is new in one chat: its messages from `from` on are these. */
export interface ChatNews {
  picture: SessionPicture
  /** What the workspace said yes to last: the number of that news. 0: the chat is told from its start. */
  after: number
  /** The number of this news. */
  number: number
  from: number
  messages: Message[]
  /** Another part of the same news follows: the chat is shown when it is whole. */
  more?: true
}

/** Something that the workspace does once. */
export type Happening = { id: string; at: string } & (
  | { kind: 'report'; report: ThreadReport; nothingChanged: boolean }
  | { kind: 'event'; type: string; text: string; quiet?: boolean }
  /** Something that the thread wrote into the memory of its workstream: the workspace asks a person whether it stays. */
  | { kind: 'memory'; heading: string; text: string }
)

/** An event for the pages that show the chat. `to`: the page that it is for, by the name that the workspace gave; absent: all of the workspace's, but `except`. */
export interface FarEvent { channel: string; to?: string; except?: string; args: unknown[] }

export type HomeMessage =
  /** The machine started. `run` names this run of it, `kit` what it has of the workspace's settings. */
  | { kind: 'hello'; run: string; done: number; hasThread: boolean; kit?: string; dataFolder: string; heard?: Heard }
  /** A part of what the thread needs to work there (kit.ts). */
  | { kind: 'kit'; id: string; part: number }
  | {
    kind: 'told'
    run: string
    /** The number of the last note that the machine did. */
    done: number
    heard?: Heard
    record?: ThreadRecord
    /** What the thread's own machine wrote into the project chat. */
    entries?: ProjectChatEntry[]
    chats?: ChatNews[]
    /** Every chat that is there, when that changed: one that the workspace has beside these is gone. */
    chatIds?: string[]
    /** What the turns there cost, for the workstream's usage. */
    usage?: ProjectUsageRecord[]
    happenings?: Happening[]
    /** The app of the thread, when it changed; null: none was started. */
    app?: ThreadAppStatus | null
    /** In the order they happened, after what the chats and the record say. */
    events?: FarEvent[]
    /** Events before these were left out: a page that shows a chat of the thread reads it again. */
    hasGap?: true
  }
  /** Files, in one pack (pack.ts) that comes in parts. */
  | { kind: 'files'; id: string; part: number; parts: number; digest: string; data: string }
  /** A thread that asks the coordinator or another thread (`message_project`). */
  | { kind: 'message_project'; id: string; input: unknown }
  /** What the thread signs in with. `renew`: this one ran out, and only the workspace renews it. */
  | { kind: 'credentials'; renew?: CredentialId }
  /** A file that a message names: one of a chat of the thread, or one that was pasted into the workstream. `path`: in the workspace's folder. */
  | { kind: 'attachment'; path: string; part: number }

/** What one file of a pack is. Paths are inside their place, with `/`. */
export type FarFile =
  | { place: 'chat'; chat: string; path: string }
  /** What the browser kept of a chat: pictures, recordings, downloads. */
  | { place: 'browser'; chat: string; path: string }
  /** The film of how a cloud run's change was tried out. */
  | { place: 'film'; path: string }
  | { place: 'artifact'; artifact: string; path: string }
  | { place: 'library'; item: LibraryItem; version: LibraryVersion }
  | WorkHead

export interface FilesAnswer { kind: 'ok'; /** Repositories (their folders) whose whole branch is needed, since the workspace lacks what the work builds on. */ again?: string[] }

export interface SignIn { id: CredentialId; credential: StoredCredential }

export interface ToldAnswer {
  kind: 'ok'
  /** This run of the workspace. Another one has only what was on its disk: it is told everything again. */
  home: string
  /** The thread's record has to be told again, also when nothing of it changed. */
  wantsRecord?: true
  /** The chats that have to be told from their start: the workspace has not what this news builds on. */
  again?: string[]
  /** What the workspace has for the machine, oldest first. */
  notes?: Note[]
  now?: WorkspaceNow
}

/** The machine's thread is over, or was never here: it does nothing more. */
export interface NotKnown { kind: 'not_known' }

export type HelloAnswer = NotKnown | (Omit<ToldAnswer, 'kind'> & { kind: 'ok'; kit: KitHead | null })

/** The kit comes in parts. `id` is new when the workspace's settings are, or the thread has to be brought along. */
export interface KitHead {
  id: string
  parts: number
  bytes: number
  digest: string
  /** The folder of the workspace's data: paths in what is told are inside it. */
  dataFolder: string
  /** `done`: the number that the machine's notes start after. */
  thread: { workspaceId: string; projectId: string; slug: string; threadId: string; done: number }
}

// ─── The workspace to the machine ──────────────────────────────────────────

/** Of `PersonMessageExtra`, what can be written down. */
export type PersonNoteExtra = Pick<PersonMessageExtra, 'turnNote' | 'artifactSelectionId' | 'replyTo' | 'author' | 'outside'>

/** What is done with the thread, where it is. Each is one of the runner's own steps. */
export type NoteBody =
  /** A person's words for the thread, from its pane, a phone or from outside: as `ThreadRunner.sendFromPerson` takes them. */
  | { do: 'person'; text: string; extra?: PersonNoteExtra }
  | { do: 'message'; text: string; options: { runStopped?: boolean; sender?: 'coordinator'; holdIfIdle?: boolean; personWords?: string; actsFor?: string[] } }
  | { do: 'note'; from: string; text: string }
  | { do: 'wake'; text: string; from?: { sender?: 'github' | 'coordinator' | 'thread' | 'app'; actsFor?: string[] } }
  | { do: 'thread_message'; from: string; text: string; /** As the thread reads it. */ words: string; at: string; run: boolean; actsFor?: string[] }
  | { do: 'stop'; reason: 'person' | 'coordinator' | 'paused' | 'archived' | 'rules'; why?: string }
  | { do: 'resume'; automatic?: true }
  | { do: 'budget'; approve: boolean }
  /** AUT-7: the goal that it works for gave it more (`ThreadRecord.goal`, one of the workspace's fields), and it waited for that. */
  | { do: 'goal_money' }
  | { do: 'end_merge_grant' }
  | { do: 'open' }
  /** Other models for the next turns of a cloud run (`RunModels`). */
  | { do: 'models'; models: unknown }
  /** Somebody asked for a change of a cloud run: its next round. */
  | { do: 'round'; change: unknown; checks: boolean; models?: unknown }
  /** What a person did on a page of the workspace, as that page sent it. */
  | { do: 'call'; channel: string; args: unknown[]; as: Person | null }

export type Note = { n: number; at: string; id: string } & NoteBody

/** Which `WorkspaceNow` the machine heard last, by its digest and its project's. */
export interface Heard { now?: string; project?: string }

export interface NotesAnswer { done: number; heard?: Heard }

/** What the workspace says of the thread and its project, as it is now. */
export interface WorkspaceNow {
  /** The fields of the record that are the workspace's (`THREAD_FIELDS_OF_WORKSPACE`), and its pull request. */
  fields: Partial<ThreadRecord>
  paused: boolean
  /** The project's settings, when they are not the ones that the machine named. */
  project?: Record<string, unknown>
  projectDigest: string
  /** Of the rest. */
  digest?: string
  /** What the project's other chats cost, for its cost limit. */
  spentElsewhereUsd?: number
}

export type MachineMessage =
  /** There is something new: `notes` are done in their order, those that were done before are left out. */
  | { kind: 'notes'; home: string; notes: Note[]; now?: WorkspaceNow }
  /** A call of a page of the workspace, answered by the machine as if the page were connected to it. */
  | { kind: 'call'; client: string; as: Person; channel: string; args: unknown[]; timeoutMs: number }
  /**
   * Everything is told before the answer: the workspace is about to let the machine sleep. `usedWithinMs`: whoever used it longer ago does not hold it.
   * Absent from a workspace of before, and shorter while another thread waits for a place.
   */
  | { kind: 'settle'; usedWithinMs?: number }
  /** These pages are gone. */
  | { kind: 'left'; clients: string[] }
  /** SHW-2: the app of the thread that answers on this port there: somebody wants to share it (`GuestHost.describeApp`). */
  | { kind: 'app'; port: number }

/** What a call of a page came to. An error is one of the machine's own words, and not one of the line. */
export type CallAnswer = { ok: true; result?: unknown } | { ok: false; error: { message: string; code?: string; data?: unknown } }
