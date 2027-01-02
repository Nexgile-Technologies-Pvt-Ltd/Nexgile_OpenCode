import { describe, expect, test } from 'bun:test'
import type { GraphEntry } from '@nexgile/agent-ontology/graph'
import { changedBetween } from '../use-said-changes'

const entry = (id: string, over: Partial<GraphEntry> = {}): GraphEntry => ({ kind: 'number', id, title: id.toUpperCase(), state: 'approved', sources: ['ERP'], ...over })
const titles = (before: GraphEntry[], after: GraphEntry[], mine: string[] = []): string[] => [...changedBetween(before, after, new Set(mine)).values()]

describe('what others changed', () => {
  const [a, b, c] = [entry('a'), entry('b'), entry('c')]
  test('is what is new, other than before, or gone', () => expect(titles([a, b], [{ ...a, state: 'draft' }, c])).toEqual(['A', 'C', 'B']))
  test('is nothing when the same was read once more', () => expect(titles([a, b], [{ ...a }, { ...b }])).toEqual([]))
  test('is not what somebody did themselves', () => expect(titles([a, b], [{ ...a, title: 'Other' }, { ...b, title: 'New' }], ['number/a'])).toEqual(['New']))
  test('and what they took out themselves is not said either', () => expect(titles([a, b], [], ['number/b'])).toEqual(['A']))
})
