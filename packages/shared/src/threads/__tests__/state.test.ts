/** THR-01 (#142): one pure function says where a thread is, for the card, the list and the Overview. */

import { describe, expect, it } from 'bun:test'
import { countThreadStates, takesPlace, threadState } from '../state.ts'
import type { ThreadReport } from '../types.ts'

const report = (outcome: ThreadReport['outcome']) => ({
  at: 'now',
  report: { outcome, summary: '', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] },
})

describe('threadState', () => {
  it('derives each state', () => {
    expect(threadState({})).toBe('queued')
    expect(threadState({ sessionId: 's' })).toBe('working')
    expect(threadState({ sessionId: 's', running: true })).toBe('working')
    expect(threadState({ sessionId: 's', needsYou: true, running: true })).toBe('needs_you')
    expect(threadState({ sessionId: 's', lastReport: report('finished') })).toBe('finished')
    expect(threadState({ sessionId: 's', lastReport: report('blocked') })).toBe('blocked')
    expect(threadState({ sessionId: 's', lastReport: report('failed') })).toBe('failed')
    expect(threadState({ sessionId: 's', stopped: { reason: 'person', at: 'now' } })).toBe('stopped')
    expect(threadState({ sessionId: 's', lastReport: report('finished'), resolvedAt: 'now' })).toBe('resolved')
    // Working again after a report: the new turn shows.
    expect(threadState({ sessionId: 's', lastReport: report('finished'), running: true })).toBe('working')
  })

  it('a thread waiting on you takes no place', () => {
    expect(takesPlace({ sessionId: 's', running: true })).toBe(true)
    expect(takesPlace({ sessionId: 's', needsYou: true })).toBe(false)
    expect(takesPlace({})).toBe(false)
  })

  it('counts threads by state', () => {
    const counts = countThreadStates([{}, { sessionId: 's' }, { sessionId: 's', lastReport: report('failed') }])
    expect(counts.queued).toBe(1)
    expect(counts.working).toBe(1)
    expect(counts.failed).toBe(1)
    expect(counts.finished).toBe(0)
  })
})
