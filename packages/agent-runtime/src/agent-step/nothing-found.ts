/**
 * An agent looks once, and a person at a counter tries again: with a dash, without the blank, with zeros in front (docs/agents/written-otherwise.md). So an
 * agent that got nothing for a number or a name hears with the answer how else a system can have it written. It decides, and nothing is asked without it.
 */
import { otherWritings, type OtherWritings, saidOfOthers } from '@nexgile/agent-spec/other-writings'
import type { ActionResult, Json, JsonObject, ToolRef } from '../contracts/index.ts'

/** What is said about, at most: a question with more of them is one over many records. */
const MOST_SAID = 3
/** So deep a condition lies in the input of a search, and so many values are looked at. */
const [DEEPEST, MOST_VALUES] = [4, 40]

/** Such a yes or no alone says whether there is one. */
const WHETHER_THERE = /^(?:found|exists?|is[_ ]?there|is[_ ]?found|is[_ ]?known|known)$/i

/** An empty list, a null, a count of 0, or `found: false`: the system has nothing for what was asked. Another yes or no beside it changes nothing, and alone it is an answer. */
export function holdsNothing(output: Json): boolean {
  if (output === null || output === '' || output === 0 || output === '0') return true
  if (Array.isArray(output)) return output.length === 0 || (output.length === 1 && typeof output[0] === 'object' && holdsNothing(output[0]))
  if (typeof output !== 'object') return false
  const all = Object.entries(output)
  const values = all.filter(([name, value]) => typeof value !== 'boolean' || WHETHER_THERE.test(name))
  return values.length > 0 && values.every(([, value]) => value === false || holdsNothing(value))
}

const NOT_THERE: ReadonlySet<string> = new Set(['not_found', 'not_there'])
export function isNothing({ kind }: Pick<ToolRef, 'kind'>, result: ActionResult): boolean {
  if (kind !== 'read') return false
  return result.kind === 'done' ? holdsNothing(result.output) : (result.kind === 'refused' || result.kind === 'failed') && NOT_THERE.has(result.code)
}

/** Each text of the input with the name of its field. In `{ field: "phone", value: "…" }` the name is the value beside it. A number in JSON can have no zeros in front. */
function textsIn(input: JsonObject): Array<[field: string, text: string]> {
  const found: Array<[string, string]> = []
  const look = (value: Json, field: string, depth: number): void => {
    if (found.length >= MOST_VALUES || depth > DEEPEST) return
    if (typeof value === 'string') found.push([field, value])
    else if (Array.isArray(value)) for (const one of value) look(one, field, depth + 1)
    else if (typeof value === 'object' && value !== null) {
      const named = [value.field, value.property, value.column].find((one) => typeof one === 'string')
      for (const [key, one] of Object.entries(value)) if (one !== named) look(one, typeof named === 'string' ? `${key} ${named}` : key, depth + 1)
    }
  }
  look(input, '', 0)
  return found
}

/** How else a system can have what such a read has looked for. `heard`: of what this was said already, and it is said once. Null: there is nothing to say. */
export function saidOfNothing(input: JsonObject, heard = new Set<string>()): string | null {
  const all: OtherWritings[] = []
  for (const [field, text] of textsIn(input)) {
    for (const one of otherWritings(text, field)) {
      if (heard.has(one.of) || all.length >= MOST_SAID) continue
      // whoever tries one of them hears nothing more about it
      for (const way of [one.of, ...one.ways]) heard.add(way)
      all.push(one)
    }
  }
  return saidOfOthers(all)
}
