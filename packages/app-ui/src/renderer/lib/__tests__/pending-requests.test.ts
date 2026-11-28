import { describe, expect, it } from 'bun:test'
import { withoutRequest } from '../pending-requests'

type Request = { requestId: string; file: string }

// Three files written at once queued three approval cards. Answering the first removed it
// (the server's "answered" event), then removed "the first card" again, which was the second
// one: the run waited half an hour on test/math.test.js with no card to answer.
describe('withoutRequest drops only the answered card', () => {
  const queue = (): Map<string, Request[]> => new Map([
    ['s1', [
      { requestId: 'r1', file: 'package.json' },
      { requestId: 'r2', file: 'test/math.test.js' },
      { requestId: 'r3', file: 'src/math.js' },
    ]],
  ])

  it('keeps the next card when the answered one was already dropped by the answered event', () => {
    const afterEvent = withoutRequest(queue(), 's1', 'r1')
    const afterResponse = withoutRequest(afterEvent, 's1', 'r1')
    expect(afterResponse.get('s1')!.map(r => r.file)).toEqual(['test/math.test.js', 'src/math.js'])
  })

  it('drops a card answered out of order and empties the session queue at the end', () => {
    let state = withoutRequest(queue(), 's1', 'r3')
    expect(state.get('s1')!.map(r => r.requestId)).toEqual(['r1', 'r2'])
    state = withoutRequest(withoutRequest(state, 's1', 'r1'), 's1', 'r2')
    expect(state.has('s1')).toBe(false)
  })

  it('returns the same map when there is nothing to drop', () => {
    const state = queue()
    expect(withoutRequest(state, 's1', 'nope')).toBe(state)
    expect(withoutRequest(state, 'other', 'r1')).toBe(state)
  })
})
