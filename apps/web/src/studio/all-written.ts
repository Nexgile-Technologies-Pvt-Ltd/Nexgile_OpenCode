import { written } from '@nexgile/agent-spec/signs'

/** What was told of a case, of a file or of a page outside, with each sign that nobody sees written out in every text of it: `[U+202E]`. */
export function allWritten<T>(told: T): T
export function allWritten(told: unknown): unknown {
  if (typeof told === 'string') return written(told)
  if (Array.isArray(told)) return told.map((one) => allWritten(one))
  if (typeof told !== 'object' || told === null) return told
  return Object.fromEntries(Object.entries(told).map(([name, one]) => [name, allWritten(one)]))
}
