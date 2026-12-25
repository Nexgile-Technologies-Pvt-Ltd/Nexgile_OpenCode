/**
 * RUL-7: two wordings of one rule stand under each other, and often one number differs in five lines. The words that the
 * other one does not have are marked, underlined too, so that nobody needs the colour to find them. Neither wording is
 * struck out: which of them is right is what the person is asked.
 */
import { changedWords, type WordsPart } from '../sources/model'

const PLAIN = (text: string): readonly WordsPart[] => [{ text, changed: false }]

/** The marked parts of both, or the texts as they are when one is missing or both have nothing in common. */
export function wordings(before: string | null, after: string | null): { before: readonly WordsPart[]; after: readonly WordsPart[] } {
  const plain = { before: before === null ? [] : PLAIN(before), after: after === null ? [] : PLAIN(after) }
  if (before === null || after === null) return plain
  const marked = changedWords(before, after)
  // marks on everything help nobody
  return marked.before.some((p) => !p.changed && p.text.trim()) ? marked : plain
}

export function ChangedWords({ parts, removed = false }: { parts: readonly WordsPart[]; removed?: boolean }) {
  return <>{parts.map((part, i) => (part.changed ? <mark key={i} className={`rounded-sm ${removed ? 'bg-destructive/20' : 'bg-accent/15'} text-inherit underline decoration-2 underline-offset-4`}>{part.text}</mark> : <span key={i}>{part.text}</span>))}</>
}
