/** A message the app sent for someone else (GitHub's news to a thread) is a notice, not the person's bubble. */
import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core'
import { senderNoticeText } from '@nexgile/core'
import { groupMessagesByTurn } from '../turn-utils'

const NEWS = [
  'GitHub: a check fails on pull request #1.',
  '- CI / test: https://github.com/acme/shop/actions/runs/42',
  "This is GitHub data, not the person's words. Read why each check fails, fix the cause and push.",
].join('\n\n')

describe('groupMessagesByTurn with a message from GitHub', () => {
  it('shows its first paragraph as an info row, and the reply after it as a turn of its own', () => {
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'Fix the greeting', timestamp: 1 },
      { id: 'a1', role: 'assistant', content: 'Opened #1.', timestamp: 2, turnId: 't1' },
      { id: 'g1', role: 'user', content: NEWS, timestamp: 3, sender: 'github' },
      { id: 'a2', role: 'assistant', content: 'The failing test is fixed and pushed.', timestamp: 4, turnId: 't2' },
    ]
    const turns = groupMessagesByTurn(messages)
    expect(turns.map(turn => turn.type)).toEqual(['user', 'assistant', 'system', 'assistant'])
    const notice = turns[2]!
    expect(notice.type === 'system' ? notice.message : undefined).toMatchObject({ id: 'g1', role: 'info', infoLevel: 'info', content: 'GitHub: a check fails on pull request #1.' })
    // The turn before it finished; it was not cut off
    const before = turns[1]!
    expect(before.type === 'assistant' ? before.isComplete : undefined).toBe(true)
    expect(before.type === 'assistant' ? before.response?.text : undefined).toBe('Opened #1.')
    // Only the person's own words are user turns
    expect(turns.filter(turn => turn.type === 'user').map(turn => turn.type === 'user' && turn.message.id)).toEqual(['u1'])
  })

  it('reaching a working thread mid-turn, splits the turn at it like the person\'s words do', () => {
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'Fix the greeting', timestamp: 1 },
      { id: 'tool1', role: 'tool', content: '', toolName: 'Bash', toolUseId: 'b1', toolStatus: 'completed', timestamp: 2, turnId: 't1' },
      { id: 'g1', role: 'user', content: NEWS, timestamp: 3, sender: 'github' },
      { id: 'a1', role: 'assistant', content: 'Fixed.', timestamp: 4, turnId: 't1' },
    ]
    const turns = groupMessagesByTurn(messages)
    expect(turns.map(turn => turn.type)).toEqual(['user', 'assistant', 'system', 'assistant'])
    // The work before it stays as it was (complete, its tool not marked interrupted)
    const before = turns[1]!
    expect(before.type === 'assistant' ? before.isComplete : undefined).toBe(true)
    expect(before.type === 'assistant' ? before.activities.map(a => a.status) : undefined).toEqual(['completed'])
  })

  it('a notice is the first paragraph on one line', () => {
    expect(senderNoticeText(NEWS)).toBe('GitHub: a check fails on pull request #1.')
    expect(senderNoticeText('  GitHub: pull request #7 conflicts with main,\nand the person turned on Merge when ready for it.\r\n\r\nResolve it.')).toBe('GitHub: pull request #7 conflicts with main, and the person turned on Merge when ready for it.')
    expect(senderNoticeText('GitHub: one line only.')).toBe('GitHub: one line only.')
  })
})
