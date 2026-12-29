import { describe, expect, test } from 'bun:test'
import { answersToo, sentenceAnswer, type OpenPointSideKind } from '../src/index.ts'

describe('what an answer says of a sentence', () => {
  const sides = [{ id: 'handbook', kind: 'knowledge' }, { id: 'design', kind: 'document' }, { id: 'ticket', kind: 'ticket' }] as Array<{ id: string; kind: OpenPointSideKind }>
  const of = (answer: { outcome: string; sideId?: string | null }, side = 'handbook') => sentenceAnswer(answer, side, sides)

  test('of a rule: kept, fixed; of two sources: the document, the sentence itself, another source, a third answer', () => {
    expect([of({ outcome: 'keep' }), of({ outcome: 'fix' }), of({ outcome: 'dismissed' })]).toEqual(['stays', 'right', 'dismissed'])
    expect([of({ outcome: 'decided', sideId: 'design' }), of({ outcome: 'decided', sideId: 'handbook' }), of({ outcome: 'decided', sideId: 'ticket' }), of({ outcome: 'decided', sideId: null }), of({ outcome: 'decided' })]).toEqual(['stays', 'right', 'other', 'other', 'other'])
    expect(of({ outcome: 'decided', sideId: 'handbook' }, 'ticket')).toBe('other')
    // a side that is gone
    expect(of({ outcome: 'decided', sideId: 'nowhere' })).toBe('other')
  })

  test('what decides nothing says nothing of it', () => {
    for (const outcome of ['accepted', 'unknown', 'reopened', 'confirmed', 'wrong']) expect(of({ outcome })).toBeNull()
  })

  test('which other points it answers', () => {
    const rule = { kind: 'behaviour', rule: 'x' } as const
    const gone = { kind: 'behaviour', rule: null } as const
    const two = { kind: 'contradiction', rule: null } as const
    const table = (['stays', 'right', 'other', 'dismissed'] as const).map((a) => [rule, gone, two, { kind: 'assumption', rule: null } as const, { kind: 'oddity', rule: null } as const].map((o) => answersToo(a, o)))
    expect(table).toEqual([
      [true, false, true, false, false],
      [true, false, true, false, false],
      [false, false, true, false, false],
      [true, true, true, true, true],
    ])
  })
})
