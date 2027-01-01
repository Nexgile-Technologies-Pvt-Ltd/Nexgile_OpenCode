/**
 * What judges could look at in the last runs of a draft's tests (EVA-5), so that somebody in Studio can try a judge on them. A Runtime sends it beside the report when the order asks for it
 * and its settings take `try` too: then its administrator has said already that Studio may see what a draft does with test data. Never of a locked case.
 */
import { z } from 'zod'
import type { JudgedRun } from '../judges/run.ts'
import { ID_PATTERN } from '../schema/text.ts'

export const JUDGED_RUNS = {
  /** Those of the tests that ended last. */
  most: 20,
  /** One as JSON. A longer one is left out, because a judge that sees only a part of it would say something else. */
  bytes: 200 * 1024,
} as const

const Json = z.unknown()
const Words = z.string()
const Id = z.string().max(100).regex(ID_PATTERN)
const Call = z.object({
  tool: Words, title: Words.optional(), kind: z.enum(['read', 'action', 'rule', 'search', 'other']).optional(), agent: Words.optional(), step: Words.optional(), input: Json, output: Json,
  state: z.enum(['done', 'failed', 'refused', 'unknown']), message: z.int().min(1).optional(), event: z.int().min(0).optional(), run: Words.optional(),
})
const Message = z.object({ by: z.enum(['person', 'agent']), text: Words, did: z.array(Words).optional(), event: z.int().min(0).optional(), run: Words.optional() })
const Tool = z.object({ name: Words, title: Words.optional(), kind: z.enum(['read', 'action', 'rule', 'search', 'other']), about: Words.optional() })
export const JudgedRunSchema = z.object({
  answer: Json.optional(), output: Json, steps: z.record(z.string(), Json), named: z.array(z.object({ judge: Words, of: Words.optional(), known: Words.optional() })),
  input: Json, instructions: Words, sources: z.array(z.object({ source: Words, text: Words })),
  work: z.object({ tools: z.array(Tool).optional(), calls: z.array(Call).optional(), talk: z.array(Message).optional(), facts: z.array(z.object({ name: Words, text: Words })).optional(), answerTo: z.int().min(1).optional() }),
}) as unknown as z.ZodType<JudgedRun>

export const StudioLinkJudgedRuns = z.object({
  /** The last one first. */
  runs: z.array(z.object({ test: Id, title: z.string().max(300), run: JudgedRunSchema })).max(JUDGED_RUNS.most),
  /** Runs that were too long. */
  leftOut: z.int().min(0),
})
export type StudioLinkJudgedRuns = z.infer<typeof StudioLinkJudgedRuns>
