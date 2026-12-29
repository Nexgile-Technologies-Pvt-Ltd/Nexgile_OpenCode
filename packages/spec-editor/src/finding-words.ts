/**
 * Whether the words that a finding is about are still those that were read. An analysis (SAG-08) names a criterion, a requirement or
 * a line and stays beside the document until the next one, while people go on writing: a finding about criterion 1.2 is not about
 * what 1.2 says a week later. The server keeps the key of the words with each finding, and the page compares it with the document as
 * it is now. The same code in both, so that the same text always has the same key.
 */
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { specHash } from './hash.ts'

/** What a finding is about: the criterion, else the requirement, else the line (0-based). */
export interface FindingPlace {
  criterionId?: string | undefined
  requirementId?: string | undefined
  line?: number | undefined
}

export interface FindingWords {
  /** The key of the words at a place; null when the document has no such place, or a finding names none. */
  keyOf(place: FindingPlace): string | null
  /** The line that has these words now, the nearest to `near`; null when none has. */
  lineOf(key: string, near: number): number | null
}

const key = (...words: string[]): string => specHash(words.map((w) => w.replace(/\s+/g, ' ').trim()).join('\n'))

/** Reads a requirements or bugfix document once for all of an analysis's findings. */
export function findingWords(markdown: string): FindingWords {
  const criteria = new Map<string, string>()
  const requirements = new Map<string, string>()
  for (const r of parseRequirementsMd(markdown).requirements) {
    for (const c of r.criteria) if (!criteria.has(c.id)) criteria.set(c.id, key(c.text))
    if (!requirements.has(r.id)) requirements.set(r.id, key(r.title, r.userStory ?? '', ...r.criteria.map((c) => c.text), ...r.notes))
  }
  let keys: string[] | null = null
  const lines = () => (keys ??= markdown.split('\n').map((line) => key(line)))
  return {
    keyOf({ criterionId, requirementId, line }) {
      if (criterionId) return criteria.get(criterionId) ?? null
      if (requirementId) return requirements.get(requirementId) ?? null
      return line === undefined ? null : (lines()[line] ?? null)
    },
    lineOf(words, near) {
      let found: number | null = null
      for (const [i, k] of lines().entries()) if (k === words && (found === null || Math.abs(i - near) < Math.abs(found - near))) found = i
      return found
    },
  }
}
