/**
 * The chat programs that can be connected (DOR-4, docs/cloud/chat-programs.md). What differs between them is in one `Channel` for each
 * (packages/agent-runtime/src/chat) and in the few things here; everything else in this folder is the same for all of them.
 */
import type { Channel, Fetch, OpenSocket, RawEvent } from '@nexgile/agent-runtime/chat'
import type { ChatProgramField, ChatProgramRight, ChatProgramState, CoworkThreadDoor, PreparedChatProgram } from '@nexgile/platform-client'
import { SLACK } from './slack/kind.ts'
import { TEAMS } from './teams/kind.ts'

/** A program that is connected, with its login. */
export interface OpenProgram {
  id: string
  outsideId: string
  settings: Record<string, unknown>
  credential: Record<string, string>
}

/** What was found when it was connected. */
export interface NewProgram extends Omit<OpenProgram, 'id'> {
  name: string
  botName: string | null
}

export interface KindDeps {
  fetch: Fetch
  socket: OpenSocket
  now: () => Date
  /** On a developer's machine: where the made-up chat programs answer (`CHAT_PROGRAMS_FAKE_URL`). */
  at?: string
}

/** What the file of the app is made for. */
export interface PreparesFor {
  programId: string
  /** Where the chat program sends what happens there. */
  address: string
  /** Where its page sends people back to. */
  redirect: string
  /** What is known of the program that is connected with this number; null: none is. */
  settings: Record<string, unknown> | null
  now: Date
  at?: string
}

/** One way to connect it. Either the form says all, or a page of the chat program asks afterwards whether the app may come in. */
export interface ChatWay {
  way: string
  /** What the form asks. */
  fields: readonly ChatProgramField[]
  /** The file from which the app is made there. */
  prepares?(o: PreparesFor): Pick<PreparedChatProgram, 'file' | 'link'>
  /** The file names the app by a number that the chat program gives first: there is none until the program is connected. */
  fileAfter?: true
  /** What is wrong with a field, as far as one can see it: a sentence for whoever fills in the form. */
  problem?(name: string, value: string, now: Date): string | null
  /** Asks the chat program whose login this is. Throws a `ChannelProblem` when it does not take it. */
  connect?(fields: Record<string, string>, deps: KindDeps): Promise<NewProgram>
  install?: {
    /** The page that asks. */
    page(fields: Record<string, string>, o: { state: string; redirect: string; at?: string }): string
    finish(fields: Record<string, string>, o: { code: string; redirect: string }, deps: KindDeps): Promise<NewProgram>
  }
}

export interface ChatProgramKind {
  kind: string
  title: string
  /** How a thread that starts there says where it came from. */
  door: CoworkThreadDoor
  /** The guide that says how to connect it, by its name in the app (`GUIDE_FILES`, apps/web/src/guides/guides.ts). */
  guide: string | null
  /** `settings.way` of a program says which one it is. */
  ways: readonly ChatWay[]
  /** What the app may do there, and what needs it. */
  rights: readonly ChatProgramRight[]
  /** The page of the app in the chat program, or where somebody does what is missing. */
  appPage?(program: Pick<OpenProgram, 'settings'> & { state: ChatProgramState; word: string | null }, at: KindDeps['at']): string | null
  /** The place of a channel itself, outside its threads, for what the platform says there first. Without it a channel only hears answers. */
  placeOf?(room: { outsideId: string; isPrivate: boolean }): string | null
  /** The thread that begins with a message in the place of a channel itself (AUT-8). Null: that channel has no threads. */
  placeUnder?(place: string, message: string): string | null
  /** What a task can wait for in a channel (AUT-2). Without it nobody waits for anything there. */
  listens?: {
    /** It says who puts which sign on a message. */
    hasMarks: boolean
    /** Whoever belongs to the company reads its open channels. Without it each channel is for its members alone. */
    hasOpenRooms: boolean
    /** The rights that the app needs to hear it, as `missing_rights` calls them. */
    rights(room: { outsideId: string; isPrivate: boolean }, what: 'words' | 'marks'): readonly string[]
  }
  /** What an address is asked before anybody can know a secret; null: this is no such question. */
  greets?(raw: RawEvent): string | null
  /** The bot of one program. */
  open(program: OpenProgram, deps: KindDeps): Channel
}

/** Those that an organisation can connect. */
export const CHAT_PROGRAM_KINDS: readonly ChatProgramKind[] = [SLACK, TEAMS]
/** Where the platform says something first in a channel. Null: it cannot there. */
export const placeInRoom = (kind: string, room: { outsideId: string; isPrivate: boolean }): string | null => CHAT_PROGRAM_KINDS.find((one) => one.kind === kind)?.placeOf?.(room) ?? null
