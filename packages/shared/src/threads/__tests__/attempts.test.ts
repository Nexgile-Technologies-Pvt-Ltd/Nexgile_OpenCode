/**
 * THR-17 (#158): the attempts card's estimates and words, and where attempts sit in the chat.
 */

import { describe, expect, it } from 'bun:test'
import {
  attemptTitle,
  attemptTaskNote,
  attemptsCardChatLine,
  attemptsTotal,
  compareAttemptsIds,
  costSamples,
  sideBySideCandidates,
  sideBySideIds,
  expectedCost,
  TYPICAL_THREAD,
  typicalUsage,
  type AttemptsCard,
  type UsageSample,
} from '../attempts.ts'
import { orderProjectChat } from '../state.ts'
import { projectChatEntrySchema, threadRecordSchema, type ProjectChatEntry, type ThreadRecord } from '../types.ts'

const sample = (over: Partial<UsageSample>): UsageSample => ({ at: 1, costUsd: 1, inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, ...over })

const card: AttemptsCard = {
  id: 'card', at: '2026-11-10T10:00:00Z', kind: 'attempts_card', title: 'Add CSV export', task: 'Add it.', folder: '/code/shop', replyTo: 'm1',
  attempts: [
    { index: 1, connection: 'work', connectionName: 'Work', modelId: 'claude-sonnet-4-6', effort: 'high', expectedCostUsd: 0.42 },
    { index: 2, connection: 'local', connectionName: 'Local' },
  ],
  basis: { kind: 'typical', count: 0 },
}

describe('expected cost (THR-17)', () => {
  it('takes the project\'s threads, else the person\'s chats, else a typical thread', () => {
    const empty = sample({ costUsd: 0, inputTokens: 0, outputTokens: 0 })
    expect(costSamples([sample({ at: 1 }), empty], [sample({})]).basis).toEqual({ kind: 'threads', count: 1 })
    expect(costSamples([empty], [sample({}), sample({})]).basis).toEqual({ kind: 'chats', count: 2 })
    expect(costSamples([], [empty])).toEqual({ basis: { kind: 'typical', count: 0 }, items: [] })
    // The newest 20 at most.
    const many = Array.from({ length: 25 }, (_, i) => sample({ at: i }))
    const taken = costSamples(many, []).items
    expect(taken).toHaveLength(20)
    expect(taken[0]!.at).toBe(24)
    expect(typicalUsage([])).toEqual(TYPICAL_THREAD)
    expect(typicalUsage([sample({ inputTokens: 1 }), sample({ inputTokens: 3 }), sample({ inputTokens: 100 })]).inputTokens).toBe(3)
  })

  it('uses what threads on the same profile cost, else prices a typical thread, else "cost not known"', () => {
    const items = [sample({ connection: 'a', costUsd: 1 }), sample({ connection: 'a', costUsd: 2 }), sample({ connection: 'a', costUsd: 9 }), sample({ connection: 'b' })]
    const samples = { basis: { kind: 'threads' as const, count: 4 }, items }
    expect(expectedCost(samples, { connection: 'a' })).toBe(2)
    expect(expectedCost(samples, { connection: 'b' })).toBeUndefined()
    expect(expectedCost({ basis: { kind: 'typical', count: 0 }, items: [] }, { pricing: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 } })).toBe(0.78)
    // Chats on a model without a known price cost nothing in the app's books: that is not "$0.00" (#1112)
    const unpriced = { ...samples, items: samples.items.map(item => ({ ...item, costUsd: 0 })) }
    expect(expectedCost(unpriced, { connection: 'a' })).toBeUndefined()
    expect(expectedCost(unpriced, { connection: 'a', pricing: { input: 0, output: 0 } })).toBe(0)
    // Never "$0.00" for something that costs anything.
    expect(expectedCost(samples, { connection: 'b', pricing: { input: 0.01, output: 0.01 } })).toBe(0.01)
    expect(attemptsTotal(card.attempts)).toBeUndefined()
    expect(attemptsTotal([{ index: 1, expectedCostUsd: 0.42 }, { index: 2, expectedCostUsd: 0.1 }])).toBe(0.52)
  })
})

describe('attempts (THR-17)', () => {
  it('titles each attempt "title (attempt N of M)" within 80 characters, and tells it to leave its work uncommitted', () => {
    expect(attemptTitle('Add CSV export', 2, 3)).toBe('Add CSV export (attempt 2 of 3)')
    const long = attemptTitle('x'.repeat(80), 1, 4)
    expect(long.length).toBeLessThanOrEqual(80)
    expect(long.endsWith('… (attempt 1 of 4)')).toBe(true)
    expect(attemptTaskNote(1, 2)).toContain('1 other attempt works on the same task')
    expect(attemptTaskNote(1, 3)).toContain('2 other attempts work')
    expect(attemptTaskNote(1, 3)).toContain('Do not push or open a pull request unless the person asks')
  })

  it('reads the card and records, and shows the card under the message, Keep under the kept card', () => {
    expect(projectChatEntrySchema.parse(card)).toEqual(card)
    expect(() => projectChatEntrySchema.parse({ ...card, attempts: [card.attempts[0]] })).toThrow()
    const record = { id: 't1', title: 'A', task: 'b', createdAt: 'x', folder: '/f', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], attempt: { group: 'card', index: 9, of: 2 } }
    expect(threadRecordSchema.parse(record).attempt).toBeUndefined()
    expect(threadRecordSchema.parse({ ...record, attempt: { group: 'card', index: 1, of: 2 } }).attempt).toEqual({ group: 'card', index: 1, of: 2 })

    expect(attemptsCardChatLine(card)).toBe('your attempts card (id=card) “Add CSV export”, waiting for the person to Start: attempt 1: Work (claude-sonnet-4-6), high effort, about $0.42; attempt 2: Local, cost not known')
    expect(attemptsCardChatLine(card, [{ id: 'd', at: 'x', kind: 'decision', cardId: 'card', action: 'start_attempts', threadIds: ['t1', 't2'] }])).toContain('started by the person as t1, t2')

    const chat: ProjectChatEntry[] = [
      { id: 'm1', at: '1', kind: 'user_message', text: 'Try two ways', files: [] },
      { id: 'm2', at: '2', kind: 'user_message', text: 'Later', files: [] },
      { ...card, at: '3' },
      { id: 'c1', at: '4', kind: 'thread_card', threadId: 't1', title: 'A', replyTo: 'm1' },
      { id: 'k', at: '5', kind: 'event', event: 'attempt_kept', threadId: 't1', others: 1 },
    ]
    expect(orderProjectChat(chat).map(e => e.id)).toEqual(['m1', 'card', 'c1', 'k', 'm2'])
  })
})

describe('side by side from the Overview (G30)', () => {
  const th = (id: string, over: Partial<ThreadRecord> = {}): ThreadRecord => ({
    id, title: id, task: 't', createdAt: '2026-11-10T09:00:00.000Z', folder: '/repo', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...over,
  } as ThreadRecord)
  const a2 = th('a2', { attempt: { group: 'card', index: 2, of: 3 } })
  const a1 = th('a1', { attempt: { group: 'card', index: 1, of: 3 } })
  const a3 = th('a3', { attempt: { group: 'card', index: 3, of: 3 } })
  const other = th('o', { lastActivityAt: '2026-11-10T12:00:00.000Z' })
  const older = th('old', { lastActivityAt: '2026-11-10T10:00:00.000Z' })
  const all = [a2, other, a1, older, a3]

  it('Compare attempts side by side shows its attempts in order; Show side by side the thread alone', () => {
    expect(compareAttemptsIds(a3, all)).toEqual(['a1', 'a2', 'a3'])
    expect(compareAttemptsIds(other, all)).toEqual(['o'])
  })

  it('keeps each thread once and at most four', () => {
    expect(sideBySideIds(['a', 'b', 'a', 'c', 'd', 'e'])).toEqual(['a', 'b', 'c', 'd'])
  })

  it('Add a thread offers the others, most recently active first, and nothing once four are shown', () => {
    expect(sideBySideCandidates(['a1', 'a2'], all).map(t => t.id)).toEqual(['o', 'old', 'a3'])
    expect(sideBySideCandidates(['a1', 'a2', 'a3', 'o'], all)).toEqual([])
  })
})
