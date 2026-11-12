/**
 * A finished compaction stays visible in the chat, live and after a reload: between turns
 * (/compact) as the "Conversation compacted" divider, inside a running turn as a finished step.
 * It used to be dropped whenever no "Compacting…" line was left to update, which was always:
 * that line is turned into the message itself, and status lines are never saved.
 */
import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core'
import { groupMessagesByTurn } from '../turn-utils'

const user = (id: string, timestamp: number, content = 'hi'): Message =>
  ({ id, role: 'user', content, timestamp }) as Message
const reply = (id: string, timestamp: number, content = 'Done.'): Message =>
  ({ id, role: 'assistant', content, timestamp, isIntermediate: false }) as Message
const compacted = (id: string, timestamp: number): Message =>
  ({ id, role: 'info', content: 'Compacted context to fit within limits (from ~54,039 tokens)', timestamp, statusType: 'compaction_complete' }) as Message

describe('compaction marker', () => {
  it('shows a /compact between turns as its own system turn (the divider)', () => {
    const turns = groupMessagesByTurn([user('u1', 1), reply('a1', 2), user('u2', 3, '/compact'), compacted('c1', 4)])
    expect(turns.map(t => t.type)).toEqual(['user', 'assistant', 'user', 'system'])
    const last = turns.at(-1)
    expect(last?.type === 'system' && last.message.id).toBe('c1')
  })

  it('keeps it after a reload, when only the saved message is left', () => {
    const turns = groupMessagesByTurn([user('u2', 3, '/compact'), compacted('c1', 4), user('u3', 5), reply('a3', 6)])
    expect(turns.map(t => t.type)).toEqual(['user', 'system', 'user', 'assistant'])
  })

  it('shows an automatic compaction inside a running turn as a finished step, without ending the turn', () => {
    const tool = { id: 't1', role: 'tool', content: '', timestamp: 2, toolName: 'Read', toolUseId: 'tu1', toolStatus: 'completed', toolResult: 'ok' } as Message
    const turns = groupMessagesByTurn([user('u1', 1), tool, compacted('c1', 3), reply('a1', 4)])
    expect(turns.map(t => t.type)).toEqual(['user', 'assistant'])
    const turn = turns[1]
    if (turn?.type !== 'assistant') throw new Error('expected an assistant turn')
    const step = turn.activities.find(a => a.id === 'c1')
    expect(step).toMatchObject({ type: 'status', status: 'completed', statusType: 'compaction_complete' })
    // The turn was not cut short: no step is marked interrupted and its reply is kept
    expect(turn.activities.some(a => a.status === 'error')).toBe(false)
    expect(turn.response?.text).toBe('Done.')
  })

  it('still completes the "Compacting…" step when one is there', () => {
    const compacting = { id: 's1', role: 'status', content: 'Compacting conversation...', timestamp: 2, statusType: 'compacting' } as Message
    const turns = groupMessagesByTurn([user('u1', 1), compacting, compacted('c1', 3)])
    const turn = turns[1]
    if (turn?.type !== 'assistant') throw new Error('expected an assistant turn')
    expect(turn.activities).toHaveLength(1)
    expect(turn.activities[0]).toMatchObject({ id: 's1', status: 'completed', content: 'Compacted context to fit within limits (from ~54,039 tokens)' })
  })
})
