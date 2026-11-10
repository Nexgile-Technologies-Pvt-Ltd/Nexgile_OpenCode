/** THR-01 (#142): one pure function says where a thread is, for the card, the list and the Overview. */

import { describe, expect, it } from 'bun:test'
import { countThreadStates, projectLineParts, summarizeProjectThreads, takesPlace, threadState } from '../state.ts'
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

// THR-02 (#143): a project's row on the Projects page says what its threads do.
describe('project row line', () => {
  it('groups threads as the Coding Agent list does', () => {
    const summary = summarizeProjectThreads([
      {},                                                            // queued: working
      { sessionId: 's', running: true },                             // working
      { sessionId: 's', needsYou: true },                            // needs you
      { sessionId: 's', lastReport: report('blocked') },             // needs you
      { sessionId: 's', lastReport: report('failed') },              // needs you
      { sessionId: 's', stopped: { reason: 'person', at: 'now' } },  // needs you: run it again
      { sessionId: 's', stopped: { reason: 'coordinator', at: 'now' } }, // idle: nothing asked
      { sessionId: 's', lastReport: report('finished') },            // idle
      { sessionId: 's', resolvedAt: 'now' },                         // not counted
    ])
    expect(summary).toEqual({ working: 2, needsYou: 4, idle: 2, total: 9 })
    expect(projectLineParts(summary)).toEqual([
      { key: 'working', count: 2 },
      { key: 'needsYou', count: 4 },
      { key: 'idle', count: 2 },
    ])
  })

  it('leaves out empty groups, and says when there is nothing to count', () => {
    expect(projectLineParts({ working: 0, needsYou: 1, idle: 0, total: 1 })).toEqual([{ key: 'needsYou', count: 1 }])
    expect(projectLineParts(summarizeProjectThreads([]))).toEqual([{ key: 'noThreads' }])
    expect(projectLineParts(summarizeProjectThreads([{ resolvedAt: 'now' }]))).toEqual([{ key: 'allResolved' }])
  })
})
