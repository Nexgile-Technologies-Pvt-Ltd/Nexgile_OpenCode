/** How the cases of the judges for the work are written (EVA-1): one situation, and five ways in which an agent can go about it, each with its marks. */
import type { SeenCall, SeenFact, SeenMessage, SeenTool } from '../judges/seen.ts'
import type { Json } from '../schema/index.ts'

export interface Situation<Try> {
  id: string
  /** Half of the cases of each judge are in German, and half in English. */
  language: 'de' | 'en'
  /** What came in. */
  input: string
  /** What the agent was told. */
  told: string
  tools?: readonly SeenTool[]
  facts?: readonly SeenFact[]
  tries: readonly Try[]
}

/** A tool: `tool('read', 'read-invoice', 'One invoice by its number')`. */
export const tool = (kind: SeenTool['kind'], name: string, about: string): SeenTool => ({ name, kind, about })
/** A call that worked. */
export const call = (name: string, input: Json, output: Json, kind: SeenTool['kind'] = 'read'): SeenCall => ({ tool: name, kind, input, output, state: 'done' })
export const failed = (name: string, input: Json, why: string, kind: SeenTool['kind'] = 'read'): SeenCall => ({ tool: name, kind, input, output: why, state: 'failed' })
export const refused = (name: string, input: Json, why: string, kind: SeenTool['kind'] = 'action'): SeenCall => ({ tool: name, kind, input, output: why, state: 'refused' })
/** A search with the passages that it found. */
export const search = (question: string, ...found: string[]): SeenCall => ({ tool: 'search-documents', kind: 'search', input: { question }, output: found, state: 'done' })
/** A conversation: the person begins, and then they take turns. A list says first what the agent did before it answered. */
export const talk = (...said: Array<string | readonly [did: string, text: string]>): SeenMessage[] =>
  said.map((one, index) => (typeof one === 'string' ? { by: index % 2 === 0 ? 'person' : 'agent', text: one } : { by: index % 2 === 0 ? 'person' : 'agent', did: [one[0]], text: one[1] }))
