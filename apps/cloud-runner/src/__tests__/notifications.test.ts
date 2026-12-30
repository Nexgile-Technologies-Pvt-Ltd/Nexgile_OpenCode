/**
 * RUN-08 step 8: thread notifications become runner events: one per notice, the type from the notice kind, the
 * thread's title (plain text, cut at 200 characters), never the notice's text, and PLT-15's schema for each.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { runnerEventRejection, THREAD_NOTICE_EVENT_TYPES } from '@nexgile/platform-client/internal'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { setLogWriters } from '../log.ts'
import { notificationEvent, threadNotifier, threadWaitOverNotifier, type ThreadNotification } from '../notifications.ts'

const lines: string[] = []
let restore = () => {}
beforeAll(() => { restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restore())

const notice = (extra: Partial<ThreadNotification> = {}): ThreadNotification => ({
  workspaceId: 'ws-1', projectId: 'proj-1', projectSlug: 'shop', kind: 'needs_you', title: 'Shop', body: 'Secret body: the API key is in config.ts', threadId: 'th-1', ...extra,
})

describe('RUN-08 thread notifications', () => {
  it('maps every notice kind to its event type, each valid for PLT-15', () => {
    expect(Object.keys(THREAD_NOTICE_EVENT_TYPES).sort()).toEqual(['coordinator', 'error', 'finished', 'needs_you', 'reminder', 'turn'])
    for (const [kind, type] of Object.entries(THREAD_NOTICE_EVENT_TYPES)) {
      const event = notificationEvent(notice({ kind }), { threadTitle: () => 'Fix the checkout' })
      // The thread rides in the envelope; data holds only what PLT-15's schema lists (nothing here)
      expect(event).toMatchObject({ type, projectSlug: 'shop', threadId: 'th-1', title: 'Fix the checkout', data: {} })
      expect(runnerEventRejection(event)).toBeNull()
    }
    expect(THREAD_NOTICE_EVENT_TYPES.error).toBe('thread.failed')
    expect(THREAD_NOTICE_EVENT_TYPES.turn).toBe('thread.turn_finished')
  })

  it('names the project its notification opens; a slug that no address takes is left out, and the event still goes', () => {
    expect(notificationEvent(notice({ projectSlug: 'deathstar-bench' }))!.projectSlug).toBe('deathstar-bench')
    const odd = notificationEvent(notice({ projectSlug: '../other' }))!
    expect('projectSlug' in odd).toBe(false)
    expect(runnerEventRejection(odd)).toBeNull()
  })

  it('thread.needs_you says why (permission, question or other), only for a thread, and a failed lookup sends none', () => {
    for (const reason of ['permission', 'question', 'other'] as const) {
      const event = notificationEvent(notice(), { threadTitle: () => 'T', needsYouReason: () => reason })!
      expect(event.data).toEqual({ reason })
      expect(runnerEventRejection(event)).toBeNull()
    }
    expect(notificationEvent(notice(), { needsYouReason: () => undefined })!.data).toEqual({})
    expect(notificationEvent(notice(), { needsYouReason: () => { throw new Error('gone') } })!.data).toEqual({})
    // Only needs_you carries a reason
    expect(notificationEvent(notice({ kind: 'finished' }), { needsYouReason: () => 'question' })!.data).toEqual({})
    expect(notificationEvent(notice({ threadId: undefined }), { needsYouReason: () => 'question' })!.data).toEqual({})
  })

  it('never carries the body; a new UUID id each time (the idempotency key)', () => {
    const a = notificationEvent(notice(), { threadTitle: () => 'T' })!
    const b = notificationEvent(notice(), { threadTitle: () => 'T' })!
    expect(JSON.stringify(a)).not.toContain('Secret body')
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(a.id).not.toBe(b.id)
  })

  it('the title is the thread\'s, flattened to one line and cut at 200; without a thread, the project\'s name', () => {
    const long = notificationEvent(notice(), { threadTitle: () => `Line one\n<b>bold</b>   ${'x'.repeat(300)}` })!
    expect(String(long.title)).toHaveLength(200)
    expect(String(long.title).startsWith('Line one <b>bold</b> x')).toBe(true)
    const coordinator = notificationEvent(notice({ kind: 'coordinator', threadId: undefined }), { threadTitle: () => 'never asked' })!
    expect(coordinator.title).toBe('Shop')
    expect('threadId' in coordinator).toBe(false)
    expect(runnerEventRejection(coordinator)).toBeNull()
    // A title lookup that fails falls back to the project's name
    expect(notificationEvent(notice(), { threadTitle: () => { throw new Error('gone') } })!.title).toBe('Shop')
  })

  it('a kind the platform does not know sends nothing and logs it', () => {
    const sent: RunnerEventEntry[] = []
    const notify = threadNotifier({ emit: list => sent.push(...list), threadTitle: () => 'T' })
    notify(notice({ kind: 'mystery' }))
    expect(sent).toEqual([])
    expect(lines.some(l => l.includes('notice_not_sent') && l.includes('mystery'))).toBe(true)
    notify(notice())
    expect(sent).toHaveLength(1)
    expect(sent[0]!.type).toBe('thread.needs_you')
  })
})

describe('EVR-1: a thread that waits on nobody any more', () => {
  it('is one event with the thread and its project, and no word of what was asked', () => {
    const sent: RunnerEventEntry[][] = []
    const over = threadWaitOverNotifier((events) => sent.push([...events] as RunnerEventEntry[]), () => Date.parse('2026-12-30T09:41:00.000Z'))
    over({ projectSlug: 'shop', threadId: 'th-1' })
    over({ projectSlug: '../other', threadId: 'x'.repeat(300) })
    expect(sent).toHaveLength(2)
    expect(sent[0]).toEqual([{ id: expect.any(String), type: 'thread.wait_over', at: '2026-12-30T09:41:00.000Z', threadId: 'th-1', projectSlug: 'shop', data: {} }] as never)
    expect(runnerEventRejection(sent[0]![0]!)).toBeNull()
    // a slug that no address takes is left out, and a long id is cut, so that the platform takes the event
    expect(sent[1]![0]).toMatchObject({ threadId: 'x'.repeat(200) })
    expect('projectSlug' in sent[1]![0]!).toBe(false)
    expect(runnerEventRejection(sent[1]![0]!)).toBeNull()
    expect(sent[0]![0]!.id).not.toBe(sent[1]![0]!.id)
  })
})
