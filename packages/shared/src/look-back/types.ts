/**
 * The look back at a chat or a thread that ended (WIS-6, docs/cloud/look-back.md): where the time and the money went, what it did twice, what a person had to
 * correct, and what to take over for the next time.
 *
 * It is about the chat, never about a person: nothing here holds a name, and nothing is ranked. Browser-safe.
 */
import type { StepRecord } from '@nexgile/core/types'
import type { PromptPart } from '../prompt-hints/hints.ts'
import type { StepMessage, ThreadStepKind } from '../threads/pane.ts'
import type { JoinedProposal, Proposal } from './proposal.ts'

/** What a part of the time was spent on. `again`: a command that had failed in the same way before. `answer`: thinking and writing the answer. */
export const STRETCH_KINDS = ['read', 'write', 'run', 'answer', 'again', 'wait'] as const
export type StretchKind = (typeof STRETCH_KINDS)[number]

export const LOOK_BACK_LIMITS = {
  /** A gap that is longer than this is a break: nobody sat and waited. It is not part of the time. */
  breakMs: 10 * 60_000,
  /** Parts of the line of time that are drawn. */
  drawn: 48,
  /** Steps that are listed with their cost: the dearest ones. */
  steps: 100,
  detours: 5,
  corrections: 10,
  proposals: 3,
  /** Characters of a step that are shown. */
  stepChars: 160,
  proposalChars: 400,
  /** A chat of fewer steps than this says nothing about how to work. */
  fewSteps: 4,
  /** A model is asked for at most this much money, and for at most this share of what the chat cost. */
  mostUsd: 0.1,
  share: 0.03,
  /** Decisions that a workspace remembers. */
  decisions: 2_000,
  undoDays: 30,
} as const

/** The fields of a chat's message that the look back reads. */
export interface RecordMessage extends StepMessage {
  took?: StepRecord
  steered?: boolean
  isIntermediate?: boolean
  toolStatus?: string
  toolUseId?: string
  planDecision?: string
  toolDiffStats?: { additions: number; deletions: number }
}

/** A part of the line of time: what it was spent on, and from which step to which. */
export interface Stretch {
  kind: StretchKind
  ms: number
  from: number
  to: number
}

export interface LookBackStep {
  /** Its number in the chat, from 1, as the steps of a thread are counted. */
  step: number
  /** The message that it is. */
  id: string
  call?: string
  kind: ThreadStepKind
  does: StretchKind
  tool?: string
  text: string
  ms: number
  waitedMs: number
  usd: number
}

/** The place in the chat that something came from. `call`: of the tool, which an open page knows also while its messages have names of their own. */
export interface Place {
  step: number
  id: string
  call?: string
}

/** A command, or another call of a tool, that failed again and again in the same way. */
export interface Detour extends Place {
  kind: 'command' | 'call'
  /** The name of the tool that was called: as the agent knows it, so a reader's page has to say it in words. */
  tool?: string
  text: string
  times: number
  ms: number
  usd: number
  /** The line of its output that says why. */
  why?: string
}

/** Where a person had to step in: they said it, stopped the work, refused a step or sent a plan back. */
export interface Correction extends Place {
  kind: 'said' | 'stopped' | 'refused' | 'plan'
  text: string
}

export type GoodFact =
  | { kind: 'merged' }
  | { kind: 'test_first' }
  | { kind: 'tests_passed'; total: number }
  | { kind: 'small_change'; added: number; removed: number; files: number }
  | { kind: 'straight' }

export interface LookBackNumbers {
  /** The time without breaks. `workedMs` and `waitedMs` together are `ms`. */
  ms: number
  workedMs: number
  waitedMs: number
  breaks: { times: number; ms: number }
  /** Turns, and steps of this chat itself. */
  turns: number
  steps: number
  line: Stretch[]
  sums: Record<StretchKind, number>
  /** What the chat itself cost: the steps, and `restUsd` for what no step is known of (from before this was kept, or taken back with a rewind). */
  usd: number
  restUsd: number
  dearest: LookBackStep[]
  others: { steps: number; usd: number; ms: number }
  detours: Detour[]
  corrections: Correction[]
  good: GoodFact[]
}

/** Where a proposal goes to, in one word: the right that it needs hangs on it. */
export const LOOK_BACK_TARGETS = ['workstream', 'folder', 'memory', 'skill', 'rule', 'service', 'packages', 'ask'] as const
export type LookBackTarget = (typeof LOOK_BACK_TARGETS)[number]
export type OpenProposal = Proposal & { target: LookBackTarget }

/** What the page of a chat shows. */
export interface LookBackView {
  sessionId: string
  /** The workstream that the chat belongs to, by its id. */
  projectId?: string
  numbers: LookBackNumbers
  /** What it cost, as Usage and the card of its thread say it: `chat`, its sub-tasks, and the agents that checked a run in the cloud. Side questions are a line of their own. */
  cost: { chat: number; subtasks: number; checks: number; total: number; aside: number; hasNoPrice: boolean }
  isWorking: boolean
  isMerged: boolean
  words: LookBackWordsView
  proposals: OpenProposal[]
  /** What was taken over from this chat, the last one first; `until`: when it can no longer be taken back. */
  taken: TakenProposal[]
}

export interface LookBackWordsView {
  /** `open`: nobody looked back yet, or the chat went on since. The others: see `WORDS_STATES`. */
  state: 'open' | WordsState
  trouble?: WordsTrouble
  good: string
  detour: string
}

/** What the model did: `asking`: it is asked now; `made`; `plain`: there was nothing to ask about; `small`: the chat cost too little for it; `none`: no model is set up; `failed`. */
export const WORDS_STATES = ['asking', 'made', 'plain', 'small', 'none', 'failed'] as const
export type WordsState = (typeof WORDS_STATES)[number]
/** Why it gave no answer: it has too much to do, it took too long, it answered in another shape, the money is used up, the program ended, or it is away. */
export const WORDS_TROUBLES = ['busy', 'slow', 'shape', 'thought', 'budget', 'ended', 'away'] as const
export type WordsTrouble = (typeof WORDS_TROUBLES)[number]

export interface TakenProposal {
  /** Of the decision. */
  id: string
  at: string
  until: string
  proposal: Proposal
  target: LookBackTarget
}

/** The proposals of the chats of a workstream together. */
export interface WorkstreamLookBack {
  projectId: string
  /** Chats and threads that were looked back at. */
  chats: number
  /** `names`: of the chats that a proposal came from. */
  proposals: (JoinedProposal & { target: LookBackTarget; names: Record<string, string> })[]
  taken: TakenProposal[]
}

/** What holds for the workspace, and for whoever asks. */
export interface LookBackState {
  /** Every chat is looked back at when it ended. */
  isForAll: boolean
  /** Better ways to ask that this person took over. */
  asks: { id: string; text: string; part?: PromptPart }[]
}
