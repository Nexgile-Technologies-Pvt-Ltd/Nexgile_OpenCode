/**
 * RVW-2: the open findings of a document (the comment threads with a kind), without React: how many there are of each kind,
 * which of its kind one is, the heaviest of several, and the order of a list.
 */
import { FINDING_KINDS, type FindingKind, type SpecCommentThread } from '@nexgile/platform-client'
import { inDocumentOrder } from './model'

export type Finding = SpecCommentThread & { kind: FindingKind }
type Positions = ReadonlyMap<string, number>
type Ordered = Pick<SpecCommentThread, 'id' | 'createdAt'>

export const isOpenFinding = (thread: SpecCommentThread): thread is Finding => thread.status === 'open' && thread.kind !== null

/**
 * QAL-2: a person said which side of its difference is right. Nobody has to decide anything any more: what is left is that the words are
 * written, or that the code changes.
 */
export const isDecided = ({ difference }: Pick<SpecCommentThread, 'difference'>): boolean => difference?.state === 'text_wrong' || difference?.state === 'code_wrong'

export type KindCounts = Record<FindingKind, number>

export function countKinds(threads: readonly SpecCommentThread[]): KindCounts {
  const counts = Object.fromEntries(FINDING_KINDS.map((kind) => [kind, 0])) as KindCounts
  for (const thread of threads) if (isOpenFinding(thread)) counts[thread.kind]++
  return counts
}

export const allOf = (counts: KindCounts): number => FINDING_KINDS.reduce((sum, kind) => sum + counts[kind], 0)

const weight = (kind: FindingKind) => FINDING_KINDS.indexOf(kind)

/** The kinds of a line without repeats, the heaviest first. */
export const heaviestFirst = (kinds: readonly FindingKind[]): FindingKind[] => [...new Set(kinds)].sort((a, b) => weight(a) - weight(b))

/** Which of the open findings of its kind each one is, in the order of the text; those whose place is not in the text come last. */
export function numberKinds(threads: readonly SpecCommentThread[], positions: Positions): Map<string, { n: number; of: number }> {
  const counts = countKinds(threads)
  const seen = countKinds([])
  return new Map(inDocumentOrder(threads.filter(isOpenFinding), positions).map((t) => [t.id, { n: ++seen[t.kind], of: counts[t.kind] }]))
}

export type FindingOrder = 'weight' | 'text'

/** By weight, the heaviest kind first and each kind in the order of the text, or in the order of the text alone. */
export function inOrder<T extends Ordered & { kind: FindingKind }>(findings: readonly T[], positions: Positions, order: FindingOrder): T[] {
  const inText = inDocumentOrder(findings, positions)
  return order === 'text' ? inText : inText.sort((a, b) => weight(a.kind) - weight(b.kind))
}
