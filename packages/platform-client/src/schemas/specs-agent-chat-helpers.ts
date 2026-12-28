/**
 * LIV-3: the helpers of an Ask the agent answer. The agent gives up to four of them a part each of what it has to look
 * through; they work at the same time, only read, and tell the agent what they found. The answer stays the agent's own.
 *
 * - `id` is the helper's place among the answer's helpers (`h1`, `h2`, …). Its steps are in the answer's list of steps,
 *   each with this id (`AgentChatStep.helper`).
 * - `result` is what the helper told the agent, once it is done. It may quote documents, so it is the chat owner's alone.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'

export const AGENT_CHAT_HELPER_LIMITS = {
  /** Helpers that work at the same time, at most; an organisation may set fewer, and 0 for none. */
  atOnce: 4,
  /** What an organisation has that set nothing. */
  atOnceStart: 3,
  /** Helpers of one answer, all its calls together. */
  perAnswer: 8,
  titleChars: 120,
  /** Words of what a helper tells the agent, and characters of it that are kept. */
  resultWords: 2000,
  resultChars: 20_000,
} as const

/** `waiting`: as many others as may work at once do. `stopped`: ended before it was done, by a person or with the answer. */
export const AGENT_CHAT_HELPER_STATES = ['waiting', 'running', 'done', 'failed', 'stopped'] as const
export type AgentChatHelperState = (typeof AGENT_CHAT_HELPER_STATES)[number]

/**
 * Why a helper ended as it did. `person`: somebody stopped it. `answer`: the answer ended. `cost` and `time`: the answer may
 * not cost or take more (with `done`: it was told to finish early, and did). `memory`: the machine had none for it. `empty`:
 * it said nothing. `error`: it broke off.
 */
export const AGENT_CHAT_HELPER_REASONS = ['person', 'answer', 'cost', 'time', 'memory', 'empty', 'error'] as const
export type AgentChatHelperReason = (typeof AGENT_CHAT_HELPER_REASONS)[number]

export const AgentChatHelperId = z.string().regex(/^h[1-9][0-9]?$/)

export const AgentChatHelper = z.strictObject({
  id: AgentChatHelperId,
  /** What it looks into, in the agent's words. */
  title: z.string().min(1).max(AGENT_CHAT_HELPER_LIMITS.titleChars),
  state: z.enum(AGENT_CHAT_HELPER_STATES),
  /** Null while it works, and when it simply finished. */
  reason: z.enum(AGENT_CHAT_HELPER_REASONS).nullable(),
  /** Who stopped it (`reason: 'person'`). */
  stoppedBy: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
  /** Null while it waits. */
  startedAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  /** What it cost, as part of the answer's cost. */
  costUsd: z.number().min(0),
  /** What it told the agent; null while it works, and when it told nothing. */
  result: z.string().max(AGENT_CHAT_HELPER_LIMITS.resultChars).nullable(),
})
export type AgentChatHelper = z.infer<typeof AgentChatHelper>

/** The event `helper` of `specs.agentChats.events`: the helper as it is now, when it is asked, begins, ends or costs more. */
export const AgentChatHelperEvent = z.strictObject({ messageId: Id, seq: z.number().int().min(0), helper: AgentChatHelper })
export type AgentChatHelperEvent = z.infer<typeof AgentChatHelperEvent>
