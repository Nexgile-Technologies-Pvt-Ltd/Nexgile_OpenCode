/** PAS-1: what a runner answers to `codeHistory:merged`, read as data of its size and shape: anything else is no answer. */
import type { MergedWorkAnswer } from '@nexgile/shared/protocol'
import { z } from 'zod'

const Count = z.number().int().min(0)
const Commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const At = z.iso.datetime({ offset: true })

const Answer: z.ZodType<MergedWorkAnswer> = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    head: Commit.nullable(),
    works: z
      .array(
        z.object({
          commit: Commit,
          writtenAt: At,
          at: At,
          message: z.string().max(20_000),
          request: z.number().int().min(1).max(999_999_999).nullable(),
          isMerge: z.boolean(),
          joins: Count,
          commits: Count,
          subjects: z.array(z.string().max(2_000)).max(100),
          files: z.array(z.string().min(1).max(4_096)).max(200),
          fileCount: Count.nullable(),
          isHidden: z.boolean(),
        }),
      )
      .max(1_000),
    next: z.object({ commit: Commit, skip: Count }).nullable(),
    releases: z.array(z.object({ name: z.string().min(1).max(1_000), at: At })).max(10_000),
    people: z.array(z.string().max(400)).max(10_000),
  }),
  z.object({ state: z.literal('none'), code: z.enum(['empty', 'time', 'unreachable', 'not_opened', 'commit_not_found', 'off']) }),
])

export function mergedAnswer(raw: unknown): MergedWorkAnswer | null {
  const read = Answer.safeParse(raw)
  return read.success ? read.data : null
}
