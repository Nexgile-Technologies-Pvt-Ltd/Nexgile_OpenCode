/** A search in documents as the package writes it, for every system that has documents. */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { dayAsked } from '@nexgile/agent-spec/holding-days'
import { type DocumentCondition, type SearchAge, SearchReadCallSchema, type SearchWay } from '@nexgile/agent-spec/schema'
import type { JsonObject, ToolCall } from '../contracts/index.ts'
import { CallFailure } from './failure.ts'

/** `limit`, `by` and `age`: left out, the settings of a knowledge base say it. `age` and `where` are for these alone. */
export function operationOf(operation: JsonObject): { search: string; by?: SearchWay; where?: DocumentCondition[]; age?: SearchAge; limit?: number } {
  const result = SearchReadCallSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no search in documents: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  // which records the documents name is asked beside the search (`RecordsInSearch`)
  const { things: _things, across: _across, about: _about, holds_on: _holdsOn, ...search } = result.data
  return search
}

/** The number or the name of the record whose documents alone are searched. Null: the package does not ask for one, or whoever asks has named none. */
export function aboutIn({ about }: JsonObject, { input, person }: Pick<ToolCall, 'input' | 'person'>): string | null {
  if (typeof about !== 'string') return null
  const filled = fillFromInput(about, input, { person })
  if (!filled.ok) {
    if (filled.code === 'missing') return null
    throw new CallFailure('refused', 'bad_input', `Whose documents are searched cannot be made from this input: ${filled.message}`)
  }
  const said = (typeof filled.value === 'string' ? filled.value : JSON.stringify(filled.value)).trim()
  return said === '' ? null : said
}

/** The day on which a document has to hold, such as the day of the order. Null: none was named. The gateway writes it into the operation before a connector hears of it. */
export function heldOnIn({ holds_on: written }: JsonObject, { input }: Pick<ToolCall, 'input'>): string | null {
  const day = dayAsked(written, input)
  if (typeof day === 'object' && day !== null) throw new CallFailure('refused', 'bad_input', day.problem)
  return day
}

/** What is searched, out of the input of a call. */
export function questionOf(search: string, { input, person }: Pick<ToolCall, 'input' | 'person'>): string {
  const filled = fillFromInput(search, input, { person })
  if (!filled.ok) throw new CallFailure('refused', 'bad_input', `What is searched cannot be made from this input: ${filled.message}`)
  return typeof filled.value === 'string' ? filled.value : JSON.stringify(filled.value)
}
