/**
 * A turn of a conversation (CHT-1): the run that answers one message of a person. It is a run like every other, of the workflow that
 * `withChats` makes for the agent. Only where the words come from is different: they stand in the conversation, encrypted, and neither in the
 * run nor in its steps.
 */
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import type { Chat } from '@nexgile/agent-spec/schema'
import type { AnswerReader, ChatAnswer, ChatMessage, InputFile, KeptAct } from '../agent-step/index.ts'
import type { Json, JsonObject, RunScope } from '../contracts/index.ts'
import type { HeldBudget, RunStart } from './services.ts'

/** The input of such a run. */
export interface ChatTurn {
  conversation: string
  /** The number of the message among those of the person: 1, 2, 3 … */
  turn: number
  /** The run of the first message, which holds the budget of the conversation. */
  first: string
  /** SHA-256 of the encrypted message. So the record says which message it was, and nothing of it. */
  said: string
  /** The numbers of the files that came with it. Left out: none did. The record tells of each of them, as of every file with which a run begins. */
  files?: string[]
}

/** What the package says about the messages before this one (`chat.history`), with what holds when it says nothing. */
export interface ChatHistory {
  /** So many of the last ones go to the model word for word. */
  last: number
  older: 'summary' | 'left_out'
  /** The role of the model that writes the summary. Left out: that of the agent. */
  model?: string
  /** What the agent hears of whoever writes to it. Left out: nothing. */
  knows?: Chat['knows']
  /** It may put something beside the chat. */
  hasSheets?: true
}

export const historyOf = (chat: Chat | undefined): ChatHistory => ({ last: chat?.history?.last ?? 8, older: chat?.history?.older ?? 'summary', ...(chat?.history?.model !== undefined && { model: chat.history.model }), ...(chat?.knows && { knows: chat.knows }), ...(chat?.sheets && { hasSheets: true as const }) })

export type HeardTurn = { number: number; end: 'answered' | 'waits' | 'stopped' | 'none' }

/** What the agent hears of before the message, chosen once at the beginning of the answer. It says which messages, and nothing of what stands in them. */
export type ChatBefore = {
  /** The messages before this one of which it reads the words, and how each of them ended. */
  turns: HeardTurn[]
  /** Of an answer that began before there were summaries (CHT-5): earlier messages had no room. */
  isCut: boolean
  /** What all of this rests on, and so what the next answer and its actions rest on too. */
  observationIds: string[]
  /** Who has written this message and those before it, as far as the agent may know it: a conversation has one person. */
  writer?: { name?: string; email?: string }
  /** What stands beside the chat: the newest version of each sheet, and the one that the person has open. Left out: this agent puts nothing there. */
  sheets?: { /** Others read the answer too, so it sees and makes nothing that is for the person alone. */ isForAll: boolean; there: Array<{ sheet: number; version: number }>; open?: { sheet: number; version: number } }
  /** What stands before `turns`. Left out: nothing does. */
  older?: {
    /** Others read the answer too, so nothing stands in its summary that is for the person alone. */
    isForAll: boolean
    /** The number of the summary that is there. */
    summary: number | null
    /** What has become of the actions in it that were not over when it was made. */
    states: Array<{ id: string; state: KeptAct['state'] }>
    /** Those that go into a summary now, and what the agent did for them. */
    turns: HeardTurn[]
    acts: Array<Omit<KeptAct, 'with'> & { kind: 'attempt' | 'approval' }>
    /** The first and the last message of which it hears nothing, because the package says so. */
    leftOut: [first: number, last: number] | null
  }
}

export interface ChatTurns {
  /**
   * What was said before this message, as it stands now.
   *
   * - Repeat: another answer when something has changed, so the caller keeps the first one as a durable step.
   * - Restart: nothing is kept here.
   * - Cancel: it reads, and there is nothing to end.
   */
  before(scope: RunScope, turn: ChatTurn, history: ChatHistory): Promise<ChatBefore>
  /**
   * The words themselves. The same for the same `before`, because no message ever changes. Null: they were deleted. `key`: names the durable steps
   * in which the agent puts older messages into a summary.
   */
  words(scope: RunScope, turn: ChatTurn, before: ChatBefore, how: { history: ChatHistory; key: string }): Promise<{ message: ChatMessage; files: InputFile[] } | null>
  /**
   * Writes the answer into the conversation, with what the models have used. Gives what stands in the run in its place. Null for an answer
   * that did not come about.
   *
   * - Repeat: the first answer of a run counts, and the same comes back.
   * - Restart: the answer is there, or it is not.
   * - Cancel: a conversation that was deleted takes no answer.
   */
  answer(scope: RunScope, turn: ChatTurn, given: { answer: ChatAnswer | null; tokens: number }): Promise<Json>
  /** Whoever reads the answer while it is written (CHT-2). Without it, nobody does. `leaves`: the run goes on without it, or not here. */
  reader?(scope: RunScope): AnswerReader & { leaves(): void }
  /**
   * The person has stopped the answer, and nothing works on it any more: ends the run.
   *
   * - Repeat: a run that is over stays as it is.
   * - Restart: somebody ends the run of a stopped answer in any case, a few seconds later.
   * - Cancel: the run is canceled by this itself.
   */
  stopped?(scope: RunScope): Promise<void>
}

/** Null: the run belongs to a workflow of the package. */
export const chatTurnOf = ({ workflow, input }: Pick<RunStart, 'workflow' | 'input'>): ChatTurn | null => (chatAgentOf(workflow) === null ? null : (input as unknown as ChatTurn))

export const inputOfTurn = (turn: ChatTurn): JsonObject => ({ ...turn })

/** All answers of a conversation take from one budget. Whoever lets a failed answer go again does not give it another one. */
export const budgetOfChat = ({ first }: ChatTurn, workflow: string): HeldBudget => ({ runId: first, workflow, key: 'conversation' })
