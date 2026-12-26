/** The words of `list_tracker_items` for a ticket that becomes a feature: an epic only where every such ticket is one. */
import { describe, expect, test } from 'bun:test'
import { groupWord, numbersLine } from '../tools/list-tracker-items.ts'
import type { ResolvedMapping } from '../../trackers/mapping.ts'

const types = (...all: Array<[name: string, to: ResolvedMapping['types'][number]['to']]>) => ({
  types: all.map(([name, to], i) => ({ id: String(i), name, level: name === 'Epic' ? ('epic' as const) : ('item' as const), to, decided: true })),
})
const NUMBERS = { read: 9, propose: 2, imported: 0, done: 1, features: 4, leftOut: { type: 2, old: 0, dropped: 0 } }

describe('what a ticket is called that becomes a feature', () => {
  test('an epic, where only epics become features', () => {
    expect(groupWord(types(['Epic', 'feature'], ['Story', 'story'], ['Bug', 'bug']))).toBe('epic')
    expect(groupWord(types(['Story', 'story']))).toBe('epic')
    expect(numbersLine(NUMBERS, null, 'epic')).toBe('9 read = 2 to propose + 0 imported before + 1 done + 4 epics + 2 left out (2 of a type that is left out)')
    expect(numbersLine({ ...NUMBERS, features: 1 }, null, 'epic')).toContain('+ 1 epic +')
  })

  test('a feature, where a person chose stories for that too, or the tracker has features of its own', () => {
    expect(groupWord(types(['Epic', 'feature'], ['Story', 'feature'], ['Bug', 'bug']))).toBe('feature')
    expect(groupWord(types(['Epic', 'feature'], ['Feature', 'feature']))).toBe('feature')
    expect(numbersLine(NUMBERS, null, 'feature')).toContain('+ 4 features +')
    expect(numbersLine({ ...NUMBERS, features: 1 }, null, 'feature')).toContain('+ 1 feature +')
  })
})
