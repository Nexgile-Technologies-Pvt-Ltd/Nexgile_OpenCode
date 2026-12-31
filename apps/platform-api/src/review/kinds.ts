/** Whether two names mean the same kind of mistake (PRQ-2). Pure; learning.ts counts them. */
import { reviewKind } from '@nexgile/spec-model/agent-jobs-review'

/** A kind that people of a repository closed again and again. */
export interface UnwantedKind {
  kind: string
  /** What the findings said that people closed: an agent may give the same thing another name. */
  titles: string[]
}

/** One word as two people write it: `functions` and `function`. */
const root = (word: string): string => (word.length > 3 ? word.replace(/(?<!s)s$/, '') : word)
const roots = (kind: string): string => [...new Set((reviewKind(kind) ?? '').split(' ').map(root))].sort().join(' ')

/** The same words, in whatever order and number. */
export const isSameKind = (a: string | null, b: string | null): boolean => a !== null && b !== null && (a === b || (roots(a) !== '' && roots(a) === roots(b)))
