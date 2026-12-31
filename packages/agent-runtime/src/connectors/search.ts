/** A search in documents as the package writes it, for every system that has documents. */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { type DocumentCondition, type SearchAge, SearchReadCallSchema, type SearchWay } from '@nexgile/agent-spec/schema'
import type { JsonObject, ToolCall } from '../contracts/index.ts'
import { CallFailure } from './failure.ts'

/** `limit`, `by` and `age`: left out, the settings of a knowledge base say it. `age` and `where` are for these alone. */
export function operationOf(operation: JsonObject): { search: string; by?: SearchWay; where?: DocumentCondition[]; age?: SearchAge; limit?: number } {
  const result = SearchReadCallSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no search in documents: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

/** What is searched, out of the input of a call. */
export function questionOf(search: string, { input, person }: Pick<ToolCall, 'input' | 'person'>): string {
  const filled = fillFromInput(search, input, { person })
  if (!filled.ok) throw new CallFailure('refused', 'bad_input', `What is searched cannot be made from this input: ${filled.message}`)
  return typeof filled.value === 'string' ? filled.value : JSON.stringify(filled.value)
}
