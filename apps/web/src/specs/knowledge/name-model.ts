/**
 * KB-3: the name of a file or a note, as people change it on its row (**Rename**). The ending of a file (".pdf") says what kind of
 * file it is, and it stays: whoever downloads the file could not open it without one. A note has none.
 */
import { knowledgeNameProblem, knowledgeTypeOfName, type KnowledgeFile } from '@nexgile/platform-client'
import { recordingTypeOf } from './recordings-model'

/** Whether a person gives it another name here: one of a source, and one that came in an email, have the name they have there. */
export const canRename = (file: Pick<KnowledgeFile, 'source' | 'attachedTo'>): boolean => file.source === null && !file.attachedTo

/** A name in its two parts: what people change, and the ending that stays ('' for a note, and for a name that says no type). */
export function nameParts(file: Pick<KnowledgeFile, 'name' | 'kind'>): { stem: string; ending: string } {
  const at = file.name.lastIndexOf('.')
  if (file.kind === 'note' || at < 1 || (knowledgeTypeOfName(file.name) === null && recordingTypeOf({ name: file.name, type: '' }) === null)) return { stem: file.name, ending: '' }
  return { stem: file.name.slice(0, at), ending: file.name.slice(at) }
}

/** The whole name somebody typed, or null when no file can be called so. The ending may be typed too. */
export function nameOf(typed: string, ending: string): string | null {
  const text = typed.trim()
  const stem = ending !== '' && text.toLowerCase().endsWith(ending.toLowerCase()) ? text.slice(0, -ending.length).trim() : text
  if (stem === '') return null
  const name = `${stem}${ending}`
  return knowledgeNameProblem(name) === null ? name : null
}
