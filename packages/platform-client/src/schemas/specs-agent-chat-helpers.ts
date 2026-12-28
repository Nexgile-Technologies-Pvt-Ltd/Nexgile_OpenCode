/**
 * LIV-3: the helpers of an Ask the agent answer. The agent gives up to four of them a part each of what it has to look
 * through; they work at the same time, only read, and tell the agent what they found. The answer stays the agent's own.
 *
 * - `id` is the helper's place among the answer's helpers (`h1`, `h2`, …). Its steps are in the answer's list of steps,
 *   each with this id (`AgentChatStep.helper`).
 * - What the helper told the agent is read on its own (`specs.agentChats.helper`), and only by the owner of the chat: it may
 *   quote documents. In a copy of the chat (AGT-6) a helper has neither that nor its title.
 * - The owner may stop one helper (`specs.agentChats.stopHelper`); the others and the answer go on.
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
  /** It told the agent something, which `specs.agentChats.helper` gives. */
  hasResult: z.boolean(),
})
export type AgentChatHelper = z.infer<typeof AgentChatHelper>

/** A helper with what it told the agent, in its words (null while it works, and when it told nothing). */
export const AgentChatHelperWithResult = AgentChatHelper.extend({ result: z.string().max(AGENT_CHAT_HELPER_LIMITS.resultChars).nullable() })
export type AgentChatHelperWithResult = z.infer<typeof AgentChatHelperWithResult>

/** `stopped`: the helper worked or waited, and was told to stop. False: it, or the answer, had ended. */
export const StoppedAgentChatHelper = z.strictObject({ stopped: z.boolean(), helper: AgentChatHelper })
export type StoppedAgentChatHelper = z.infer<typeof StoppedAgentChatHelper>

/** A helper in a copy of a chat: without its title and what it told the agent, which are in the agent's words. */
export const SharedAgentChatHelper = AgentChatHelper.pick({ id: true, state: true, startedAt: true, endedAt: true })
export type SharedAgentChatHelper = z.infer<typeof SharedAgentChatHelper>

/** The event `helper` of `specs.agentChats.events`: the helper as it is now, when it is asked, begins, ends or costs more, in the same stream and count (`seq`) as the steps. */
export const AgentChatHelperEvent = z.strictObject({ messageId: Id, seq: z.number().int().min(0), helper: AgentChatHelper })
export type AgentChatHelperEvent = z.infer<typeof AgentChatHelperEvent>

/** How many helpers an answer may have at work at the same time, in the organisation's settings: 0 for none. */
export const AgentHelpersSettings = z.strictObject({ atOnce: z.number().int().min(0).max(AGENT_CHAT_HELPER_LIMITS.atOnce) })
export type AgentHelpersSettings = z.infer<typeof AgentHelpersSettings>
