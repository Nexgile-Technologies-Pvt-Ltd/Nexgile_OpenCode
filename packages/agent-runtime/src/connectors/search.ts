/** A search in documents as the package writes it, for every system that has documents. */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { SearchReadCallSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/index.ts'
import { wordsOf } from '../documents/index.ts'
import { CallFailure } from './failure.ts'

const MOST_WORDS = 24
const MOST_LETTERS = 60

/** The words that are searched, each once and in small letters. */
export function searchWords(question: string): string[] {
  const words = wordsOf(question).flatMap((word) => word.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
  return [...new Set(words)].slice(0, MOST_WORDS).map((word) => [...word].slice(0, MOST_LETTERS).join(''))
}

export function operationOf(operation: JsonObject): { search: string; limit: number } {
  const result = SearchReadCallSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no search in documents: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

/** What is searched, out of the input of a call. */
export function questionOf(search: string, input: JsonObject): string {
  const filled = fillFromInput(search, input)
  if (!filled.ok) throw new CallFailure('refused', 'bad_input', `What is searched cannot be made from this input: ${filled.message}`)
  return typeof filled.value === 'string' ? filled.value : JSON.stringify(filled.value)
}
