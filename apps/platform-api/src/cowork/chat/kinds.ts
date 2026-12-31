/**
 * The chat programs that can be connected (DOR-4, docs/cloud/chat-programs.md). What differs between them is in one `Channel` for each
 * (packages/agent-runtime/src/chat) and in the few things here; everything else in this folder is the same for all of them.
 */
import type { Channel, Fetch } from '@nexgile/agent-runtime/chat'
import type { ChatProgramField, CoworkThreadDoor } from '@nexgile/platform-client'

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
  now: () => Date
}

export interface ChatProgramKind {
  kind: string
  title: string
  /** How a thread that starts there says where it came from. */
  door: CoworkThreadDoor
  /** The page of the guide that says how to connect it, under `docs/cloud`. */
  guide: string | null
  /** What the form asks. */
  fields: readonly ChatProgramField[]
  /** Asks the chat program whose login this is. Throws a `ChannelProblem` when it does not take it. */
  connect(fields: Record<string, string>, deps: KindDeps): Promise<NewProgram>
  /** The bot of one program. */
  open(program: OpenProgram, deps: KindDeps): Channel
}

/** Those that an organisation can connect. */
export const CHAT_PROGRAM_KINDS: readonly ChatProgramKind[] = []
