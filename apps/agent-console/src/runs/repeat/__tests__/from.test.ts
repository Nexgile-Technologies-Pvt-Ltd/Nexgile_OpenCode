/** From which place a run is repeated, for a step that somebody has chosen on its picture. */
import { describe, expect, test } from 'bun:test'
import { picture, type Told, toCompare, type ToldRun } from '../../picture/__tests__/told.ts'
import { fromStep, lookupBefore } from '../from.ts'

const PICTURE = picture([
  { id: 'read', title: 'Read the letter', kind: 'read' },
  { id: 'rule', title: 'Decide', kind: 'rule' },
  { id: 'lines', title: 'For each line', kind: 'each', steps: [{ id: 'check', title: 'Check', kind: 'read' }, { id: 'put', title: 'Put aside', kind: 'action' }] },
  { id: 'book', title: 'Book', kind: 'action' },
  { id: 'after', title: 'After it', kind: 'data' },
])
const stepOf = (id: string) => PICTURE.steps.find((step) => step.id === id)!
const round = (number: number): Told[] => [{ key: `check/${number}`, kind: 'read' }, { key: `put/${number}`, kind: 'action' }]
const RUN: ToldRun = { steps: [{ key: 'read', kind: 'read' }, { key: 'rule', kind: 'rule' }, { key: 'lines', kind: 'each', inside: [...round(1), ...round(2)] }, { key: 'book', kind: 'action', result: 'failed' }], end: 'failed' }
const from = (told: ToldRun, id: string, chosen: ReadonlyMap<string, number> = new Map()) => {
  const found = fromStep(toCompare(PICTURE, told).on, stepOf(id), chosen)
  return found.kind === 'step' ? [found.key, found.step.id] : found.kind
}

describe('the place', () => {
  test('is the step itself when it has ended, whether it was done or failed', () => {
    expect(['read', 'lines', 'book'].map((id) => from(RUN, id))).toEqual([['read', 'read'], ['lines', 'lines'], ['book', 'book']])
  })

  test('is one round of a loop, as soon as somebody has chosen it', () => {
    expect(from(RUN, 'put')).toBe('round')
    expect(from(RUN, 'put', new Map([[stepOf('lines').key, 2]]))).toEqual(['put/2', 'put'])
  })

  test('is nowhere in a step to which the run did not come, or that is still at work', () => {
    expect(from(RUN, 'after')).toBe('not_there')
    expect(from({ steps: [{ key: 'read', kind: 'read', isOpen: true }], end: null }, 'read')).toBe('not_there')
  })

  test('is a step that the run has from the one before, and for a step in a loop that was taken over the loop', () => {
    const again: ToldRun = { taken: [{ key: 'read', kind: 'read' }, { key: 'rule', kind: 'rule' }, { key: 'lines', kind: 'each' }], steps: [{ key: 'book', kind: 'action' }] }
    expect(from(again, 'read')).toEqual(['read', 'read'])
    expect(from(again, 'put')).toEqual(['lines', 'lines'])
  })
})

describe('the lookup before a step', () => {
  const before = (told: ToldRun, id: string): string | undefined => lookupBefore(toCompare(PICTURE, told).on, PICTURE, stepOf(id))?.key
  test('is the last one outside of the loops', () => {
    expect([before(RUN, 'book'), before(RUN, 'rule')]).toEqual(['read', 'read'])
  })
  test('is none when there is none, or when it was left out', () => {
    expect(before(RUN, 'read')).toBeUndefined()
    expect(before({ steps: [{ key: 'read', kind: 'read', result: 'skipped' }, { key: 'rule', kind: 'rule' }] }, 'rule')).toBeUndefined()
  })
})
