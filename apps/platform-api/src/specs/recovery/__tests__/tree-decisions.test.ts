/** #2421: what a person said about the tree of a product without code, and what it does to the features that it asks for. Pure parts. */
import { describe, expect, test } from 'bun:test'
import type { ProductFeature } from '@nexgile/spec-model/product-tree'
import { answerLine, answerOf, decisionOf, rowsAsDecided, toldAgent } from '../tree-decisions.ts'
import type { TreeQuestionRow } from '../tree-store.ts'

const row = (id: string, over: Partial<ProductFeature> = {}): ProductFeature => ({ id, parentId: null, position: 1, code: id.toUpperCase(), name: `Feature ${id}`, sentence: '', places: [], sources: [], differences: [], files: 0, requirements: null, state: 'in', reason: null, leftWith: null, documentId: null, changed: [], changedBy: null, approvedAt: '2027-01-01T00:00:00.000Z', version: 1, ...over })
const question = (answer: { option: number | null; text: string } | null, over: Partial<TreeQuestionRow> = {}): TreeQuestionRow => ({
  id: 'q1', text: 'Should people see who did what?', why: '', options: [{ label: 'Yes', pro: '', con: '', wants: ['log'] }, { label: 'No', pro: '', con: '' }], recommended: 0,
  answer: answer && { ...answer, userId: 'u1', at: '2027-01-02T00:00:00.000Z', askId: null }, ...over,
})

describe('an answer', () => {
  test('in words, and what it asks for; one in own words asks for nobody knows what', () => {
    expect([answerOf(question(null)), decisionOf(question(null))]).toEqual([null, null])
    expect(decisionOf(question({ option: 0, text: 'Yes' }))).toEqual({ source: { kind: 'decision', fileId: null, title: 'Should people see who did what?', at: 'Yes' }, wants: ['log'] })
    // a tree that was made before the answers named their features
    expect(decisionOf(question({ option: 1, text: 'No' }))!.wants).toEqual([])
    expect(decisionOf(question({ option: null, text: 'Only the head' }))).toMatchObject({ source: { at: 'Only the head' }, wants: null })
    // an option that is gone: its words are kept with the answer
    expect(answerOf(question({ option: 7, text: 'Maybe' }))).toBe('Maybe')
  })
  test('one line is what a page quotes: the question with its answer', () => {
    expect(answerLine('Should people\nsee it?', ' Yes ')).toBe('Should people see it? → Yes')
    expect(toldAgent(`We need  the\nlist ${'x'.repeat(400)}`)).toMatchObject({ kind: 'decision', title: expect.stringMatching(/^We need the list x+$/), at: null })
    expect(toldAgent('x'.repeat(400)).title).toHaveLength(300)
  })
})

describe('the features that pages are written from', () => {
  const rows = [row('log', { idea: 'An auditor asks for it' }), row('und', { idea: 'People press the wrong button' })]
  const seen = (questions: TreeQuestionRow[]) => rowsAsDecided(rows, questions).map((f) => [f.id, f.idea ?? null, f.sources.map((s) => s.at)])
  test('an answer that came after the approval counts for them too', () => {
    expect(seen([question({ option: 0, text: 'Yes' })])).toEqual([['log', null, ['Yes']], ['und', 'People press the wrong button', []]])
  })
  test('without an answer, and with one that asks for nothing, they are as they were', () => {
    const as = [['log', 'An auditor asks for it', []], ['und', 'People press the wrong button', []]]
    expect([seen([]), seen([question(null)]), seen([question({ option: 1, text: 'No' })])]).toEqual([as, as, as])
  })
})
