/** THR-01 (#142): one pure function says where a thread is, for the card, the list and the Overview. */

import { describe, expect, it } from 'bun:test'
import { countThreadStates, orderProjectChat, projectLineParts, summarizeProjectThreads, takesPlace, threadState } from '../state.ts'
import type { ProjectChatEntry, ThreadReport } from '../types.ts'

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
    // It had asked somebody when its workspace stopped: it still needs them
    expect(threadState({ sessionId: 's', stopped: { reason: 'app_closed', at: 'now', waited: true }, lastReport: report('stopped') })).toBe('needs_you')
    expect(threadState({ sessionId: 's', stopped: { reason: 'app_closed', at: 'now', waited: true }, running: true })).toBe('working')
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

describe('orderProjectChat (THR-03)', () => {
  const at = '2026-11-10T10:00:00.000Z'
  const msg = (id: string): ProjectChatEntry => ({ id, at, kind: 'user_message', text: id, files: [] })
  const answer = (id: string, replyTo?: string): ProjectChatEntry => ({ id, at, kind: 'coordinator_message', text: id, ...(replyTo ? { replyTo } : {}) })
  const card = (id: string, threadId: string, replyTo?: string): ProjectChatEntry => ({ id, at, kind: 'thread_card', threadId, title: threadId, ...(replyTo ? { replyTo } : {}) })
  const done = (id: string, threadId: string): ProjectChatEntry => ({ id, at, kind: 'thread_report', threadId, report: report('finished').report })
  const ids = (entries: ProjectChatEntry[]) => orderProjectChat(entries).map(e => e.id)

  // As Claude Code shows a turn: the coordinator's words, then the threads it started (a card is
  // written mid-turn, the words when the turn ends, so the words used to show under the card)
  it('puts each answer, then each card, under the message it answers, and each report under its card', () => {
    expect(ids([
      msg('m1'),
      msg('m2'),
      card('c1', 'thr_1', 'm1'),
      answer('a2', 'm2'),
      done('r1', 'thr_1'),
      answer('a1', 'm1'),
    ])).toEqual(['m1', 'a1', 'c1', 'r1', 'm2', 'a2'])
  })

  it('keeps the words and the threads of one message each in the order they were written', () => {
    expect(ids([
      msg('m1'),
      card('c1', 'thr_1', 'm1'),
      card('c2', 'thr_2', 'm1'),
      answer('a1', 'm1'),
      answer('a1b', 'm1'),
    ])).toEqual(['m1', 'a1', 'a1b', 'c1', 'c2'])
  })

  // Live, "Logic and interface start next" (written after the first report) showed at the end,
  // under every later report, and read as news once all four threads had finished
  it('shows what the coordinator wrote about a thread after its report, while that group is the latest', () => {
    const about = (id: string, threadId: string): ProjectChatEntry => ({ id, at, kind: 'coordinator_message', text: id, aboutThread: threadId })
    expect(ids([
      msg('m1'),
      card('c1', 'thr_1', 'm1'),
      card('c2', 'thr_2', 'm1'),
      answer('a1', 'm1'),
      done('r1', 'thr_1'),
      about('p1', 'thr_1'),
      done('r2', 'thr_2'),
      about('p2', 'thr_2'),
    ])).toEqual(['m1', 'a1', 'c1', 'r1', 'p1', 'c2', 'r2', 'p2'])
    // Once the person wrote again, it stays at the end, where it is seen
    expect(ids([
      msg('m1'),
      card('c1', 'thr_1', 'm1'),
      msg('m2'),
      done('r1', 'thr_1'),
      about('p1', 'thr_1'),
    ])).toEqual(['m1', 'c1', 'r1', 'm2', 'p1'])
    // A thread with no card in the chat: as written
    expect(ids([msg('m1'), about('p9', 'thr_9')])).toEqual(['m1', 'p9'])
  })

  // Live: a stopped reply, the message edited, and "The coordinator's reply was stopped" stood under the new answer
  it('keeps a stopped or failed reply, or one that waited for money, before the answer that came after it', () => {
    const cut = (id: string, event: 'coordinator_stopped' | 'coordinator_failed' | 'budget_end', replyTo?: string): ProjectChatEntry => ({ id, at, kind: 'event', event, ...(replyTo ? { replyTo } : {}) })
    expect(ids([msg('m1'), cut('s1', 'coordinator_stopped', 'm1'), answer('a1', 'm1')])).toEqual(['m1', 's1', 'a1'])
    expect(ids([msg('m1'), card('c1', 'thr_1', 'm1'), cut('f1', 'coordinator_failed', 'm1'), msg('m2'), answer('a1', 'm1')])).toEqual(['m1', 'f1', 'a1', 'c1', 'm2'])
    // Live: the budget was raised, and "Your budget for today is used" stood under the answer
    expect(ids([msg('m1'), cut('b1', 'budget_end', 'm1'), answer('a1', 'm1')])).toEqual(['m1', 'b1', 'a1'])
    // Written before lines knew their message, or a turn no message started
    expect(ids([msg('m1'), cut('s1', 'coordinator_stopped')])).toEqual(['m1', 's1'])
  })

  it('leaves entries whose message is gone where they were written', () => {
    expect(ids([answer('a0'), card('c1', 'thr_1', 'gone'), msg('m1'), done('r9', 'thr_9')])).toEqual(['a0', 'c1', 'm1', 'r9'])
  })
})
