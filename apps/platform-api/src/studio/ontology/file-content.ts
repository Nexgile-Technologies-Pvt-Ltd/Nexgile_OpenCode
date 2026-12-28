/** What the file of an entry says about it. Pure, for the threads that read packages too (`../reading`). */
import type { EntryContent } from '@nexgile/agent-ontology/entry'

export const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a file says about its entry, without `state` and `approved`. A half-written file has at least the id, which is its name. */
export function contentOfFile(value: unknown, id: string): EntryContent {
  const { state: _state, approved: _approved, ...content } = isGroup(value) ? value : {}
  return { ...content, id, title: typeof content.title === 'string' ? content.title : '' }
}
