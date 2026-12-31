/** NXT-2: how a question that several models answer stands, as one line of its chat says it (specs-several-answers.ts has the whole). */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'

/** How many models are asked. */
export const SEVERAL_ANSWERS_MODELS = { least: 2, usual: 3, most: 4 } as const

export const SEVERAL_ANSWERS_STATES = ['waiting', 'working', 'done', 'stopped', 'failed'] as const
export type SeveralAnswersState = (typeof SEVERAL_ANSWERS_STATES)[number]

/** What goes on: each one answers alone; each judges all answers; one of them writes what is left. */
export const SEVERAL_ANSWERS_STEPS = ['answering', 'judging', 'joining'] as const
export type SeveralAnswersStep = (typeof SEVERAL_ANSWERS_STEPS)[number]

/**
 * Why it ended without a result, or why one model said nothing. `cost_limit`: its own limit; `daily_limit`: that of the day or of the work at
 * once; `not_answered`: the model said nothing usable; `refused`: its provider did not take the question; `turned_off`: the switch went off.
 */
export const SEVERAL_ANSWERS_REASONS = ['cost_limit', 'daily_limit', 'no_ai_connection', 'runner_unavailable', 'timeout', 'not_answered', 'refused', 'turned_off', 'error'] as const
export type SeveralAnswersReason = (typeof SEVERAL_ANSWERS_REASONS)[number]

const Models = z.number().int().min(0).max(SEVERAL_ANSWERS_MODELS.most)
const Usd = z.number().min(0)

export const SeveralAnswersLine = z.strictObject({
  id: Id,
  state: z.enum(SEVERAL_ANSWERS_STATES),
  reason: z.enum(SEVERAL_ANSWERS_REASONS).nullable(),
  step: z.enum(SEVERAL_ANSWERS_STEPS),
  /** How many were asked, how many of them answered, and how many did not. */
  models: Models,
  answered: Models,
  failed: Models,
  /** How many put the answers in an order. */
  judged: Models,
  /** What was said before that it would cost about, and what it cost until now, in US dollars; null: no price is known, or nothing was paid yet. */
  namedUsd: Usd.nullable(),
  costUsd: Usd.nullable(),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
})
export type SeveralAnswersLine = z.infer<typeof SeveralAnswersLine>
