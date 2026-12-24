/** The runner's answer to `codebaseIndex:apiCalls` (IMP-4, `@nexgile/protocol`'s api-calls.ts), checked: an entry that does not read is left out, and an answer that does not read at all is null. */
import { API_CALL_WAYS } from '@nexgile/platform-client'
import { API_CALLS_LIMITS } from '@nexgile/shared/protocol'
import { z } from 'zod'
import { countOfAnswer as count, fileOfAnswer as file, listOf } from '../code-uses/answer.ts'
import type { StoredCall, StoredReader } from './store.ts'

const L = API_CALLS_LIMITS
const line = z.number().int().min(1).max(2 ** 31 - 1)
const word = z.string().min(1).max(400).regex(/^[^\p{Cc}]*$/u)
const Call = z.object({
  route: count,
  file,
  line,
  routine: word.nullable().catch(null),
  how: z.enum(API_CALL_WAYS),
  isSure: z.boolean(),
  through: z.object({ key: word, file: file.nullable(), line: line.nullable() }).nullable().catch(null),
  isTest: z.boolean(),
  readers: z.array(count).max(100).catch([]),
})
// a reader that does not read keeps its place, which the calls count by
const Reader = z.object({ file, names: listOf(z.object({ name: word, line }), L.readNames) }).nullable().catch(null)
const Answer = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/),
    files: count,
    isCut: z.boolean(),
    newer: z.boolean(),
    calls: listOf(Call, L.calls),
    more: count,
    readers: z.array(Reader).max(L.readers),
  }),
  z.object({ state: z.literal('building') }),
  z.object({ state: z.literal('failed') }),
])

/** `fetch_failed`: the agent's machine could not get the code from the Git host. */
export type CallsAnswer = { state: 'building' | 'fetch_failed' } | { state: 'answered'; commit: string; files: number; isCut: boolean; calls: StoredCall[]; readers: StoredReader[]; more: number }

/** `routes`: the keys of the routes that were asked for, in their order; a call of another one is none. */
export function callsAnswer(raw: unknown, routes: readonly string[]): CallsAnswer | null {
  const read = Answer.safeParse(raw)
  if (!read.success) return null
  if (read.data.state === 'building') return { state: 'building' }
  if (read.data.state === 'failed') return { state: 'fetch_failed' }
  const { commit, files, isCut, calls, more, readers } = read.data
  return {
    state: 'answered',
    commit,
    files,
    isCut,
    more,
    calls: calls.flatMap((c) => (routes[c.route] === undefined ? [] : [{ ...c, route: routes[c.route]!, readers: c.readers.filter((r) => readers[r]) }])),
    readers: readers.map((r) => r ?? { file: '', names: [] }),
  }
}
