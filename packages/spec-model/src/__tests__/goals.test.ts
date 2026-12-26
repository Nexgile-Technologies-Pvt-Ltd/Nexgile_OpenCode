import { describe, expect, test } from 'bun:test'
import { goalId, goalNumberOf, goalsOf, GOAL_LIMITS, projectGoals, sameGoal } from '../goals.ts'

const words = (markdown: string) => goalsOf(markdown).map((g) => [g.number, g.words])

describe('goals in a document (SCP-14)', () => {
  test('a list item, a paragraph and a heading that begin with an ID are goals', () => {
    const text = `---
inclusion: manual
note: GOAL-9 is no goal here
---
# Problem and goals

## Goals for this release

- GOAL-1: Shops order without a phone call
- [ ] **GOAL-2:** Returns take less than a day
* **GOAL-3**: Every shop sees its own prices
4. goal-4 – Half as many calls

GOAL-5: One paragraph
that goes on in the next line.

### GOAL-6: Sell in France

In every department.

- Paris first

### Something else
`
    expect(words(text)).toEqual([
      [1, 'Shops order without a phone call'],
      [2, 'Returns take less than a day'],
      [3, 'Every shop sees its own prices'],
      [4, 'Half as many calls'],
      [5, 'One paragraph that goes on in the next line.'],
      [6, 'Sell in France In every department. Paris first'],
    ])
    expect(goalsOf(text).map((g) => text.split('\n')[g.line - 1]!.toUpperCase().includes(`GOAL-${g.number}`))).not.toContain(false)
  })

  test('what stands under an item belongs to it, the next item and the next goal do not', () => {
    expect(words('- GOAL-1: Fast\n  - in the shop\n\n  and at home\n  - GOAL-2: Cheap\n- Another line\n\nText')).toEqual([
      [1, 'Fast in the shop and at home'],
      [2, 'Cheap'],
    ])
    expect(words('- GOAL-1: Fast\n\nA paragraph after the list.')).toEqual([[1, 'Fast']])
    expect(words('> - GOAL-1: Quoted\n>   more\n\nText')).toEqual([[1, 'Quoted more']])
  })

  test('a mention is no goal', () => {
    for (const text of [
      'See GOAL-3 for the reason.',
      'A paragraph\nGOAL-3 stands in its second line.',
      '- Serves GOAL-3',
      '```\nGOAL-3: in code\n```',
      '| GOAL-3 | 10 % |',
      '- ~~GOAL-3: Sell to shops~~',
      '- GOAL-3:',
      '- GOAL-0: none',
      '- GOAL-3a: no number',
      '- GOAL-3-1: another scheme',
      '- MYGOAL-3: another word',
      '- GOALS-3: another word',
    ])
      expect([text, words(text)]).toEqual([text, []])
  })

  test('other scripts, emoji and marks in the words are kept; a long goal is cut', () => {
    expect(words('- GOAL-1: 病院 🏥 can _order_ `by phone`')).toEqual([[1, '病院 🏥 can order by phone']])
    const [long] = goalsOf(`- GOAL-1: ${'🏥'.repeat(GOAL_LIMITS.wordsChars + 5)}`)
    expect(Array.from(long!.words)).toHaveLength(GOAL_LIMITS.wordsChars)
    // Cut, and it says so
    expect(long!.words.endsWith('🏥…')).toBe(true)
    const [whole] = goalsOf(`- GOAL-1: ${'🏥'.repeat(GOAL_LIMITS.wordsChars)}`)
    expect(whole!.words).toBe('🏥'.repeat(GOAL_LIMITS.wordsChars))
    expect(words('- GOAL-1: a\r\n- GOAL-2: b\r\n')).toEqual([[1, 'a'], [2, 'b']])
  })

  test('only another meaning is a change', () => {
    expect(sameGoal('Sell to  Shops', 'sell to **shops**')).toBe(true)
    expect(sameGoal('Sell to shops', 'Sell to hospitals')).toBe(false)
    expect(sameGoal('Under 10 seconds', 'Under 20 seconds')).toBe(false)
  })

  test('an ID is read as people write it', () => {
    expect(['GOAL-3', ' goal-12 ', '7', 'GOAL-0', '0', '-3', 'GOAL-', 'GOAL-1234567', 'three'].map(goalNumberOf)).toEqual([3, 12, 7, null, null, null, null, null, null])
    expect(goalId(3)).toBe('GOAL-3')
  })
})

describe('the goals of a project (SCP-14)', () => {
  const doc = (name: string, markdown: string) => ({ id: `id-${name}`, name, markdown })

  test('come from every product document, by number; the first of two with one ID counts', () => {
    const goals = projectGoals([
      doc('constraints', '- GOAL-2: From the constraints\n- GOAL-7: Only here'),
      doc('product', '- GOAL-2: From the product\n- GOAL-1: One'),
      doc('problem', '- GOAL-3: Three\n- GOAL-2: From the problem\n- GOAL-3: Three again'),
    ])
    expect(goals.map((g) => [g.number, g.words, g.documentId, g.isRepeated])).toEqual([
      [1, 'One', 'id-product', false],
      [2, 'From the problem', 'id-problem', true],
      [3, 'Three', 'id-problem', true],
      [7, 'Only here', 'id-constraints', false],
    ])
  })

  test('are at most so many', () => {
    const goals = projectGoals([doc('problem', Array.from({ length: GOAL_LIMITS.goals + 3 }, (_, i) => `- GOAL-${i + 1}: Goal ${i}`).join('\n'))])
    expect(goals).toHaveLength(GOAL_LIMITS.goals)
    expect(goals.at(-1)!.number).toBe(GOAL_LIMITS.goals)
  })
})
