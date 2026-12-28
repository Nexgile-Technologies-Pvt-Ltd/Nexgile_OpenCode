import type { ContentAnswer, ContentFinding } from '../contracts/index.ts'

/** Why the rules of an area keep something from a model, for somebody who measures with it. It names the kinds and never a value. */
export function whyNotToModel({ refusedBy, found }: Pick<ContentAnswer, 'refusedBy' | 'found'>): string {
  if (refusedBy) return `The check "${refusedBy.name}" of this area does not let it go to a model: ${refusedBy.reason}`
  return `The rules of this area do not let it go to a model, because of ${kindsOf(found)}.`
}

const kindsOf = (found: readonly ContentFinding[]): string => {
  const kinds = [...new Set(found.filter(({ rule }) => rule === 'refuse' || rule === 'ask').map(({ kind, by }) => by ?? kind.replaceAll('_', ' ')))]
  return kinds.length === 0 ? 'what stands in it' : kinds.map((kind) => `"${kind}"`).join(', ')
}
