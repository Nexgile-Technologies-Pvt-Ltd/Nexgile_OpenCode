/**
 * SSK-4's **Merge with mine**, as a plan: the newer library version of a skill (`theirs`) merged into a project's edited
 * copy (`mine`), both made from the library version the copy holds (`base`), as the suggestions to offer on the copy.
 * Pure: no database, no clock.
 *
 * - `merge3Chunks(base, mine, theirs)` (`@nexgile/shared/artifacts/merge3`, line based): a region only the library
 *   changed takes the library's text, one only the project changed keeps the project's, one both changed the same way
 *   is taken once. A region both changed differently is a conflict: the plan's text takes the library's there, so a
 *   suggestion offers it, and the conflict is kept to say so (a comment on that passage, and the suggestion's note).
 * - The plan's text against the copy's is split into SAG-01's block suggestions (`planSuggestions`, the copy's text as
 *   the base). A suggestion touches a conflict when the blocks it replaces hold a line of the project's side of it, or
 *   the blocks it inserts hold a line of the library's side.
 */
import { merge3Chunks } from '@nexgile/shared/artifacts/merge3'
import { planSuggestions, type PlannedSuggestion } from './agent-jobs/block-diff.ts'

/** A passage both the library and the project changed, each in its own way. */
export interface MergeConflict {
  /** The project's text of the passage (empty when the project deleted it). */
  mine: string
  /** The library's text (empty when the library deleted it). */
  theirs: string
}

export interface LibraryMergePlan {
  /** The copy's text with every change of the library's, the library's text where both changed a passage. */
  text: string
  conflicts: MergeConflict[]
  /** In document order; `conflict` is the index in `conflicts` of the passage a suggestion touches, or null. */
  suggestions: Array<PlannedSuggestion & { conflict: number | null }>
  /** The copy's block keys, for `placeHunk`. */
  baseKeys: string[]
}

const linesOf = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '---')

/** Whether some line of `passage` is a line of `blocks` (both trimmed; blank lines and front matter fences left out). */
function shares(passage: string, blocks: string): boolean {
  const lines = new Set(linesOf(blocks))
  return linesOf(passage).some((line) => lines.has(line))
}

/** The suggestions that bring the library's newer version into the copy (see the file comment). */
export function planLibraryMerge(input: { base: string; mine: string; theirs: string }): LibraryMergePlan {
  const conflicts: MergeConflict[] = []
  let text = ''
  for (const chunk of merge3Chunks(input.base, input.mine, input.theirs)) {
    if (chunk.kind === 'merged') {
      text += chunk.text
      continue
    }
    conflicts.push({ mine: chunk.mine, theirs: chunk.theirs })
    text += chunk.theirs
  }
  if (text === input.mine) return { text, conflicts, suggestions: [], baseKeys: [] }
  const plan = planSuggestions({ base: input.mine, reply: text, kind: 'skill' })
  const suggestions = plan.suggestions.map((s) => {
    const removed = plan.baseKeys.slice(s.hunk.baseFrom, s.hunk.baseTo).join('\n')
    const index = conflicts.findIndex((c) => shares(c.mine, removed) || shares(c.theirs, s.markdown))
    return { ...s, conflict: index < 0 ? null : index }
  })
  return { text, conflicts, suggestions, baseKeys: plan.baseKeys }
}
