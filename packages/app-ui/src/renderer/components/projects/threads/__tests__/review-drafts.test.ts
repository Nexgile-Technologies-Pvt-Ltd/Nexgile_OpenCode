import { describe, expect, test } from 'bun:test'
import { typedCommentsOf } from '../review-drafts'

describe('typedCommentsOf', () => {
  test('keeps what was typed until it is taken away, for each thread of each workspace', () => {
    typedCommentsOf('w1', 'cortex', 't1').set('app.ts', { line: 'app.ts\u0000n3', text: 'half a sent' })
    expect(typedCommentsOf('w1', 'cortex', 't1').get('app.ts')?.text).toBe('half a sent')
    for (const other of [typedCommentsOf('w1', 'cortex', 't2'), typedCommentsOf('w2', 'cortex', 't1')]) expect(other.size).toBe(0)
  })
})
