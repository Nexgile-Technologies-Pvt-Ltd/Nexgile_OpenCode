/** Which parts a read gives that somebody decides with (KBS-2): the same for an agent and for a person who looks at what it found. */
import type { FoundPart, SearchAnswer } from '../search/index.ts'
import type { FoundDocumentRow } from '../store/index.ts'

export const documentsIn = (answer: Pick<SearchAnswer, 'parts'> | null): FoundDocumentRow[] => [...new Map((answer?.parts ?? []).flatMap(({ of, alsoIn }) => [of, ...alsoIn]).map((one) => [one.id, one])).values()]
/** The documents of which an answer says something: their parts, or their names. */
export const idsIn = (chosen: readonly FoundPart[], left: readonly FoundDocumentRow[]): string[] => [...new Set([...documentsIn({ parts: [...chosen] }), ...left].map(({ id }) => id))]

/**
 * For a decision, each document gives its best part before one gives a second one, so none hides another that says something else. `left`: those that have no part in the
 * answer. `isWide`: more parts were looked at than whoever asks gets.
 */
export function choose(answer: Pick<SearchAnswer, 'parts'> | null, limit: number, isForDecision: boolean, isWide = isForDecision): { chosen: FoundPart[]; left: FoundDocumentRow[] } {
  if (!answer) return { chosen: [], left: [] }
  const { parts } = answer
  if (!isForDecision) return { chosen: isWide ? parts.slice(0, limit) : parts, left: [] }
  const seen = new Set<string>()
  const isFirst = parts.map(({ of }) => !seen.has(of.id) && seen.add(of.id) !== undefined)
  const chosen = [...parts.filter((_, i) => isFirst[i]), ...parts.filter((_, i) => !isFirst[i])].slice(0, limit)
  const shown = new Set(chosen.flatMap(({ of, alsoIn }) => [of.id, ...alsoIn.map(({ id }) => id)]))
  return { chosen, left: documentsIn(answer).filter(({ id }) => !shown.has(id)) }
}
