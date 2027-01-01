/**
 * TIM-1: work of Ask the agent that takes longer than one turn: a request to write. Its answer goes on over several parts, one after the
 * other, until the work is done or a limit is reached, and everything it wrote is kept the moment it is made
 * (docs/specs/ask-the-agent.md, "Longer work").
 *
 * - `AgentChatMessage.work` is there for such an answer, while it is written and after it ended; `endedWhy` says how it ended.
 * - `pages` are the pages that it writes: how many requirements (or parts) the agent planned, and how many are there. A page that exists has
 *   its `documentId`; one that waits for the person on a card has the card's `proposalId`.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'

export const ANSWER_WORK_LIMITS = {
  /** Pages of one answer whose progress is shown. */
  pages: 30,
  /** Titles kept of one page, and characters of one. */
  titles: 200,
  titleChars: 200,
} as const

/**
 * Why the work ended. `done`: nothing is left, or the agent asked the person something. `stopped`: the person stopped it. `time`: the longest
 * time that one request may take. `cost`: what one request may cost. `day`: what the organisation's agents may cost in a day. `plan`: the
 * month's room of the plan. `budget`: a budget in money of the person or the organisation (CTL-1). `rights`: the person may not write here any more. `signed_out`: they signed out everywhere. `stuck`: nothing more
 * came of it, twice. `failed`: the model or the workspace did not answer, several times.
 */
export const AGENT_WORK_ENDS = ['done', 'stopped', 'time', 'cost', 'day', 'plan', 'budget', 'rights', 'signed_out', 'stuck', 'mistakes', 'failed'] as const
export type AgentWorkEnd = (typeof AGENT_WORK_ENDS)[number]

export const AgentWrittenPage = z.strictObject({
  title: z.string().max(300),
  /** The page, when it exists. */
  documentId: Id.nullable(),
  /** The card on which the page waits for the person. */
  proposalId: z.string().max(20).nullable(),
  /** What is counted: numbered requirements, or the parts of any other page. */
  unit: z.enum(['requirements', 'parts']),
  written: z.number().int().min(0),
  /** How many the agent planned; at least `written`. */
  planned: z.number().int().min(0),
  /** What it planned and has not written yet, in its words. */
  left: z.array(z.string().max(ANSWER_WORK_LIMITS.titleChars)).max(ANSWER_WORK_LIMITS.titles),
})
export type AgentWrittenPage = z.infer<typeof AgentWrittenPage>

export const AgentChatWork = z.strictObject({
  /** Which part of the answer runs, from 1. */
  part: z.number().int().min(1),
  startedAt: Timestamp,
  /** Until when it may go on. */
  until: Timestamp,
  /** What it cost so far, and what it may cost at most, in US dollars. Null for a guest, who sees no cost. */
  costUsd: z.number().min(0).nullable(),
  maxCostUsd: z.number().min(0).nullable(),
  /** Something did not answer: the next part begins then. Absent while it works. */
  waitsUntil: Timestamp.optional(),
  endedWhy: z.enum(AGENT_WORK_ENDS).optional(),
  /** What the rest will cost, guessed from what the parts so far did. Absent when nobody can say. */
  needsUsd: z.number().min(0).nullable().optional(),
  pages: z.array(AgentWrittenPage).max(ANSWER_WORK_LIMITS.pages),
})
export type AgentChatWork = z.infer<typeof AgentChatWork>
