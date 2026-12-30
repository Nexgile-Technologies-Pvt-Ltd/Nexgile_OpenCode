/** What the record of a comment or a suggestion says of where it came from (`source_ref`). */
import type { SuggestionSourceRef } from '@nexgile/platform-client'
import type { SpecsSource } from './authz.ts'

/** SGN-3.3: a comment or a change that a person brought back from a Word file. */
export interface WordWritten {
  /** The name the file gives: a text, never an account; empty when it gives none. */
  author: string
  /** The time the file gives. */
  at: string | null
  /** Says the same comment or change again when its file is read once more. */
  key: string
}

/** The badge details of a source, as stored: null for what a person wrote here by themselves. */
export function sourceRefOf(actor: { source: SpecsSource; sourceDetails?: SuggestionSourceRef; word?: WordWritten }): SuggestionSourceRef | null {
  const out: Record<string, string | true> = {}
  for (const [k, v] of Object.entries(actor.source === 'person' ? {} : (actor.sourceDetails ?? {}))) {
    if (typeof v === 'string' && v) out[k] = v.slice(0, 200)
    else if (v === true) out[k] = true // AUTO-3's `testRun`
  }
  // paths as they are: the next push compares them with the repository's files
  if (actor.source !== 'person' && actor.sourceDetails?.movedPaths?.length) Object.assign(out, { movedPaths: actor.sourceDetails.movedPaths })
  // DPH-1: the next finish of the change asks which requirements it brought, and with which words
  if (actor.source === 'automation' && actor.sourceDetails?.requirements?.length) Object.assign(out, { requirements: actor.sourceDetails.requirements })
  // DPH-1: which rule of the page it brings to the new form, and what its lines became
  if (actor.source === 'agent' && actor.sourceDetails?.newForm) Object.assign(out, { newForm: actor.sourceDetails.newForm })
  // RVW-4: which side of a finding was taken is also said of one that a person wrote; RVW-5: and the question that it answers
  for (const k of ['offer', 'answerTo', 'answer', 'because'] as const) if (actor.sourceDetails?.[k]) out[k] = actor.sourceDetails[k]
  const { word } = actor
  if (word) Object.assign(out, { wordKey: word.key, wordAuthor: word.author.slice(0, 200) }, word.at === null ? {} : { wordAt: word.at })
  return Object.keys(out).length > 0 ? (out as SuggestionSourceRef) : null
}
