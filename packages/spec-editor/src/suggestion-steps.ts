/**
 * A suggestion that the app wrote as a whole, sent to the server (SPC-04): where nobody may write in the document, as in
 * an approved one, a suggestion reaches it only through platform-api. Words that somebody types are sent as an anchor and
 * a text. What a dialog writes (a line for whom a rule is, a section with quality targets) is more than that: blocks,
 * lines and words at several places. It is sent as the steps of the change, and both sides ask this module.
 *
 * The steps are read, not trusted: they must make one new suggestion with the id they name, and rejecting it must give
 * back the document as it was. So nothing gets into the text that a person has not accepted.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { Step } from '@tiptap/pm/transform'
import { decideSuggestion, suggestionsIn } from './suggestions.ts'

export interface SuggestionSteps {
  /** The document the steps were made on (`documentSign`). */
  on: string
  steps: unknown[]
}

/** A short sign of a document (its size, and FNV-1a of its text): in two documents with the same one, a place is the same place. */
export function documentSign(doc: ProseMirrorNode): string {
  const { size } = doc.content
  const text = doc.textBetween(0, size, '\n', '\ufffc')
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
  return `${size.toString(36)}.${h.toString(36)}`
}

export const suggestionSteps = (tr: Transaction): SuggestionSteps => ({ on: documentSign(tr.before), steps: tr.steps.map((step) => step.toJSON() as unknown) })

/** `changed`: the document is another one by now; `no_suggestion`: the steps do more, or something else, than make the suggestion. */
export type SuggestionStepsRefusal = 'changed' | 'no_suggestion'

/** Writes the steps into `tr`. After a refusal `tr` may hold some of them and is not to be applied. */
export function applySuggestionSteps(tr: Transaction, id: string, sent: SuggestionSteps): SuggestionStepsRefusal | null {
  const before = tr.doc
  if (documentSign(before) !== sent.on) return 'changed'
  const known = [...suggestionsIn(before).keys()]
  try {
    for (const step of sent.steps) tr.step(Step.fromJSON(before.type.schema, step))
    tr.doc.check()
  } catch {
    return 'no_suggestion'
  }
  const now = suggestionsIn(tr.doc)
  if (known.includes(id) || !now.has(id) || now.size !== known.length + 1 || !known.every((k) => now.has(k))) return 'no_suggestion'
  const rejected = EditorState.create({ doc: tr.doc }).tr
  decideSuggestion(rejected, id, 'reject')
  return rejected.doc.eq(before) ? null : 'no_suggestion'
}
