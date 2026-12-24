/**
 * THR-12 (#153): which of a thread's messages offer **Rewind to here**, and how.
 */

import { describe, expect, it } from 'bun:test'
import {
  noteDoneWhenTurn, REWIND_REFUSALS, rewindOptions, rewindPointsByMessage, rewindRefusalNow, takeBackAsked, threadPointRef, threadRewindRef, type RewindMessage,
} from '../rewind.ts'
import { needsYouKeys } from '../overview.ts'
import { orderProjectChat, threadState } from '../state.ts'
import { threadStateLabelKey } from '../waits.ts'
import { threadRecordSchema, type ProjectChatEntry, type ThreadRecord } from '../types.ts'

const at = (min: number) => Date.UTC(2026, 10, 10, 10, min)
const iso = (min: number) => new Date(at(min)).toISOString()

const messages: RewindMessage[] = [
  { id: 'task', role: 'user', timestamp: at(0) + 10 },
  { id: 'a1', role: 'assistant', timestamp: at(1) },
  { id: 'second', role: 'user', timestamp: at(5) + 10 },
  { id: 'steer', role: 'user', timestamp: at(6) },
  { id: 'a2', role: 'assistant', timestamp: at(7) },
  { id: 'retry', role: 'user', timestamp: at(10) + 10, hidden: true },
  { id: 'third', role: 'user', timestamp: at(20) + 10 },
]
const points = [
  { at: iso(0), commit: 'c0' },
  { at: iso(5), commit: 'c5' },
  { at: iso(10), commit: 'c10' },
  { at: iso(15), commit: 'orphan' },
  { at: iso(20), commit: 'c20' },
]

const idle: Pick<ThreadRecord, 'running' | 'needsYou' | 'resolvedAt' | 'sessionId' | 'budget' | 'asks' | 'worktree' | 'worktreeRemovedAt' | 'rewindPoints'> = {
  sessionId: 's1', worktree: '/wt', rewindPoints: points,
}

describe('rewindPointsByMessage', () => {
  it('gives each message the checkpoint taken just before it arrived', () => {
    const byMessage = rewindPointsByMessage(messages, points)
    expect(byMessage.get('task')?.commit).toBe('c0')
    expect(byMessage.get('second')?.commit).toBe('c5')
    // The latest checkpoint before it wins, so one whose message never went is passed over.
    expect(byMessage.get('third')?.commit).toBe('c20')
  })

  it('a message that arrived mid-turn and a hidden one have none', () => {
    const byMessage = rewindPointsByMessage(messages, points)
    expect(byMessage.has('steer')).toBe(false)
    expect(byMessage.has('retry')).toBe(false)
    expect(byMessage.has('a1')).toBe(false)
  })

  it('no checkpoints, none', () => {
    expect(rewindPointsByMessage(messages, undefined).size).toBe(0)
    expect(rewindPointsByMessage(messages, []).size).toBe(0)
  })
})

describe('rewindOptions', () => {
  const checkpoints = new Set(['task', 'second', 'steer', 'third'])

  it('never the first message; Files and conversation where a worktree checkpoint was kept', () => {
    expect(rewindOptions({ thread: idle, messages, checkpoints })).toEqual({
      second: ['files', 'conversation'],
      steer: ['conversation'],
      third: ['files', 'conversation'],
    })
  })

  it('only a message the session kept a checkpoint for', () => {
    expect(rewindOptions({ thread: idle, messages, checkpoints: new Set(['third']) })).toEqual({ third: ['files', 'conversation'] })
  })

  it('Conversation only in the folder, across several repositories, or once the worktree was removed', () => {
    const folder = { ...idle, worktree: undefined }
    expect(rewindOptions({ thread: folder, messages, checkpoints })).toEqual({ second: ['conversation'], steer: ['conversation'], third: ['conversation'] })
    const several = { ...idle, repos: [{ folder: '/other', worktree: '/wt-other', branch: 'b' }] as never }
    expect(rewindOptions({ thread: several, messages, checkpoints }).second).toEqual(['conversation'])
    const removed = { ...idle, worktreeRemovedAt: iso(30) }
    expect(rewindOptions({ thread: removed, messages, checkpoints }).second).toEqual(['conversation'])
  })

  it('nothing while it works, waits on the person or is resolved', () => {
    expect(rewindOptions({ thread: { ...idle, running: { at: iso(30) } as never }, messages, checkpoints })).toEqual({})
    expect(rewindOptions({ thread: { ...idle, needsYou: { reason: 'x', at: iso(30) } as never }, messages, checkpoints })).toEqual({})
    expect(rewindOptions({ thread: { ...idle, asks: [{ id: 'r', at: iso(30), kind: 'bash', tool: 'Bash' }] }, messages, checkpoints })).toEqual({})
    expect(rewindOptions({ thread: { ...idle, resolvedAt: iso(30) }, messages, checkpoints })).toEqual({})
  })
})

describe('rewindRefusalNow', () => {
  it('names why a thread cannot be rewound now', () => {
    expect(rewindRefusalNow(idle)).toBeUndefined()
    expect(rewindRefusalNow({ ...idle, sessionId: undefined })).toBe('no_session')
    expect(rewindRefusalNow({ ...idle, running: { at: iso(1) } as never })).toBe('working')
    expect(rewindRefusalNow({ ...idle, budget: { ask: true } as never })).toBe('waiting')
    expect(rewindRefusalNow({ ...idle, resolvedAt: iso(1), running: { at: iso(1) } as never })).toBe('resolved')
    for (const code of ['working', 'waiting', 'resolved', 'no_session']) expect(REWIND_REFUSALS).toContain(code as never)
  })
})

describe('a rewound thread', () => {
  const rewound = threadRecordSchema.parse({
    id: 'thr_abcdef123456', title: 'T', task: 't', createdAt: iso(0), sessionId: 's1', folder: '/f', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [],
    stopped: { reason: 'rewound', at: iso(30) },
    rewound: { at: iso(30), messageAt: iso(5), mode: 'files', ref: threadRewindRef('thr_abcdef123456') },
    rewindPoints: [{ at: iso(0), commit: 'c0' }],
  })

  it('is idle: Stopped as Rewound, not Needs you', () => {
    expect(rewound.rewound?.mode).toBe('files')
    expect(threadState(rewound)).toBe('stopped')
    expect(threadStateLabelKey(rewound)).toBe('threads.state.rewound')
    expect(needsYouKeys(rewound)).toEqual([])
  })

  it('keeps its refs under its own name', () => {
    expect(threadPointRef('thr_abcdef123456', 'c0')).toBe('refs/nexgile/points/abcdef12/c0')
    expect(threadRewindRef('thr_abcdef123456')).toBe('refs/nexgile/rewind/abcdef12')
  })
})

describe('the project chat after a rewind', () => {
  it('leaves out the reports written after the message the thread went back to', () => {
    const report = (id: string, min: number, threadId = 'thr_1') => ({ id, at: iso(min), kind: 'thread_report', threadId, report: { outcome: 'finished', summary: id } }) as unknown as ProjectChatEntry
    const chat = [
      { id: 'card', at: iso(0), kind: 'thread_card', threadId: 'thr_1', title: 'T' },
      report('before', 3),
      report('after', 8),
      report('other', 8, 'thr_2'),
      { id: 'ev', at: iso(9), kind: 'event', event: 'rewound', threadId: 'thr_1', detail: iso(5), mode: 'files' },
      report('later', 12),
    ] as unknown as ProjectChatEntry[]
    expect(orderProjectChat(chat).map(e => e.id)).toEqual(['card', 'before', 'later', 'other', 'ev'])
  })
})

describe('what was asked of a thread, through a rewind (#1112)', () => {
  type Asked = Parameters<typeof noteDoneWhenTurn>[0]

  it('notes the lines as a turn begins, once until they change', () => {
    const th: Asked = { doneWhen: ['a'] }
    noteDoneWhenTurn(th, iso(0))
    noteDoneWhenTurn(th, iso(5))
    th.doneWhenProgress = { met: ['a'], at: iso(6) }
    noteDoneWhenTurn(th, iso(10))
    expect(th.doneWhenTurns).toEqual([{ at: iso(0), lines: ['a'], met: [] }, { at: iso(10), lines: ['a'], met: ['a'] }])
  })

  it('goes back to the lines of that moment; without a note of it (the person edited them) they stay', () => {
    const said = [{ text: 'first', at: iso(4) }, { text: 'second', at: iso(9) }]
    const th: Asked = { doneWhen: ['a', 'b'], doneWhenProgress: { met: ['a'], at: iso(11) }, doneWhenTurns: [{ at: iso(10), lines: ['a'], met: [] }, { at: iso(15), lines: ['a', 'b'], met: [] }], personSaid: said }
    const edited: Asked = { ...structuredClone(th), doneWhenTurns: undefined }
    const before = takeBackAsked(th, iso(12), iso(5))
    expect(th).toEqual({ doneWhen: ['a'], doneWhenProgress: undefined, doneWhenTurns: [{ at: iso(10), lines: ['a'], met: [] }], personSaid: [said[0]!] })
    expect(before).toMatchObject({ doneWhen: ['a', 'b'], personSaid: said })
    takeBackAsked(edited, iso(11), iso(5))
    expect(edited).toMatchObject({ doneWhen: ['a', 'b'], doneWhenProgress: undefined })
  })
})
