/** What a runner answers to `codeHistory:lines`, read as data of its size and shape: anything else is no answer. */
import type { CodeHistoryAnswer } from '@nexgile/shared/protocol'
import { z } from 'zod'

const Line = z.number().int().min(1)
const Commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const File = z.string().min(1).max(4_096)

const Answer: z.ZodType<CodeHistoryAnswer> = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    changes: z
      .array(z.object({ commit: Commit, date: z.iso.datetime({ offset: true }), how: z.enum(['changed', 'added']), file: File, from: Line, to: Line, message: z.string().max(20_000), difference: z.string().max(200_000) }))
      .max(100),
    total: z.number().int().min(0),
    passedOver: z.number().int().min(0),
    end: z.enum(['first', 'time', 'size', 'shallow', 'hidden', 'unreachable', 'unreadable']),
    comments: z.array(z.object({ line: Line, text: z.string().max(20_000) })).max(100),
    commentsCommit: Commit.nullable(),
    people: z.array(z.string().max(200)).max(1_000),
  }),
  z.object({ state: z.literal('none'), code: z.enum(['commit_not_found', 'not_found', 'lines_outside', 'hidden', 'not_text', 'too_large', 'time', 'unreachable', 'not_opened', 'off']) }),
])

export function historyAnswer(raw: unknown): CodeHistoryAnswer | null {
  const read = Answer.safeParse(raw)
  return read.success ? read.data : null
}
