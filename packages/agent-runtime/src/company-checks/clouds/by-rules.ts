/**
 * What a service finds that holds nothing back itself (`CloudService.byRules`) counts as if our own check had found it: a kind that the area lets through goes
 * through, and so do the words that the area wants to read, such as the name of its own company.
 */
import { CONTENT_RULES, type ContentShape } from '../../contracts/index.ts'
import type { OutsideCheckRequest } from '../../content-checks/index.ts'
import { Readable } from '../../content-checks/readable.ts'
import type { CloudFinds, CloudValue } from './finds.ts'
import type { Part } from './parts.ts'

export function withRules(parts: readonly Part[], finds: readonly CloudFinds[], { policy, place, letsThrough }: Pick<OutsideCheckRequest, 'policy' | 'place' | 'letsThrough'>): CloudFinds[] {
  const readable = new Readable(policy.readable)
  const rules = policy.places[place]
  const isOff = (kind: ContentShape): boolean =>
    // of a link only the part with somebody is hidden, and our own check knows where that is
    letsThrough(kind) || (kind === 'link' && policy.hiddenAs.link === 'person')
  /** The strictest of what it can be. Null: nothing is to follow. */
  const kindOf = ({ kind, also = [] }: CloudValue): ContentShape | 'own' | null =>
    kind === null ? 'own' : ([kind, ...also].filter((one) => !isOff(one)).toSorted((a, b) => CONTENT_RULES.indexOf(rules[b]) - CONTENT_RULES.indexOf(rules[a]))[0] ?? null)
  return finds.map((one, i) => ({
    ...one,
    values: one.values.flatMap((value): CloudValue[] => {
      const kind = kindOf(value)
      if (kind === null) return []
      if (kind === 'own') return [value]
      const { also: _, ...rest } = value
      return readable.restOf(parts[i]!.text, { ...rest, kind }).map(({ start, end }) => ({ ...rest, kind, start, end }))
    }),
  }))
}
