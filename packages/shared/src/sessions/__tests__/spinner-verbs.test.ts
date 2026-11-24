import { describe, expect, it } from 'bun:test'
import {
  DEFAULT_SPINNER_VERBS,
  SPINNER_VERBS_MAX,
  normalizeSpinnerVerbs,
  pickSpinnerVerb,
  spinnerVerbList,
  withEllipsis,
} from '../spinner-verbs.ts'

describe("the live line's words (Claude Code's spinner verbs)", () => {
  it("are Claude Code's list, without its brand word", () => {
    expect(DEFAULT_SPINNER_VERBS.length).toBeGreaterThan(150)
    for (const word of ['Thinking', 'Cogitating', 'Noodling', 'Reticulating', 'Flambéing', 'Sautéing', 'Working']) {
      expect(DEFAULT_SPINNER_VERBS).toContain(word)
    }
    expect(DEFAULT_SPINNER_VERBS).not.toContain('Clauding')
    expect(new Set(DEFAULT_SPINNER_VERBS).size).toBe(DEFAULT_SPINNER_VERBS.length)
  })

  it('append adds the person\'s words to the defaults; replace uses only theirs (as Claude Code\'s spinnerVerbs)', () => {
    expect(spinnerVerbList()).toBe(DEFAULT_SPINNER_VERBS)
    const appended = spinnerVerbList({ mode: 'append', verbs: ['Brainstorming', 'thinking'] })
    expect(appended).toContain('Brainstorming')
    expect(appended.length).toBe(DEFAULT_SPINNER_VERBS.length + 1) // "thinking" is already there
    expect(spinnerVerbList({ mode: 'replace', verbs: ['Shipping', 'Testing'] })).toEqual(['Shipping', 'Testing'])
    // Replace with no words keeps the defaults rather than an empty line
    expect(spinnerVerbList({ mode: 'replace', verbs: [] })).toBe(DEFAULT_SPINNER_VERBS)
  })

  it('stores a known mode and clean words: trimmed, one line each, no blanks or repeats, bounded', () => {
    expect(normalizeSpinnerVerbs({ mode: 'append', verbs: ['  Brain   storming ', '', 'brain storming', 42, 'Shipping'] }))
      .toEqual({ mode: 'append', verbs: ['Brain storming', 'Shipping'] })
    expect(normalizeSpinnerVerbs({ mode: 'other', verbs: [] })).toBeUndefined()
    expect(normalizeSpinnerVerbs(null)).toBeUndefined()
    const many = normalizeSpinnerVerbs({ mode: 'replace', verbs: Array.from({ length: 500 }, (_, i) => `Word${i}`) })!
    expect(many.verbs.length).toBe(SPINNER_VERBS_MAX)
  })

  it('picks one word at random, and writes it with an ellipsis', () => {
    expect(pickSpinnerVerb(['A', 'B', 'C'], () => 0)).toBe('A')
    expect(pickSpinnerVerb(['A', 'B', 'C'], () => 0.99)).toBe('C')
    expect(pickSpinnerVerb([], () => 0.5)).toBe('')
    expect(withEllipsis('Pondering')).toBe('Pondering…')
    expect(withEllipsis('Running the tests...')).toBe('Running the tests...')
    expect(withEllipsis('Done…')).toBe('Done…')
  })
})
