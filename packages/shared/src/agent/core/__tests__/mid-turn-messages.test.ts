import { describe, expect, it } from 'bun:test'
import { midTurnMessagesText } from '../mid-turn-messages.ts'
import { PendingSteers } from '../../backend/claude/pending-steers.ts'

// "How much time will it take?" sent mid-task was read as a new request: the agent answered
// and stopped ("Want me to continue?"). Claude Code has it answer and carry on.
describe('midTurnMessagesText', () => {
  it("tells the agent to answer the person's message and carry on with its task", () => {
    const text = midTurnMessagesText([{ message: 'How much time will it take?' }])
    expect(text).toStartWith('The user sent the following message while you were working.')
    expect(text).toContain('then carry on with your task, unless it tells you to stop')
    expect(text.endsWith('How much time will it take?')).toBe(true)
  })

  it('numbers several messages and keeps their order', () => {
    const text = midTurnMessagesText([{ message: 'first' }, { message: 'second' }])
    expect(text).toContain('The user sent the following messages while you were working.')
    expect(text.indexOf('Message 1:\nfirst')).toBeLessThan(text.indexOf('Message 2:\nsecond'))
  })

  it('does not call a message from the coordinator or GitHub the user\'s', () => {
    const text = midTurnMessagesText([{ message: 'GitHub: a check failed', sender: 'github' }])
    expect(text).toStartWith('The following message arrived while you were working.')
    expect(text).not.toContain('The user sent')
  })

  it('tells beside each message where it came from, when it came from outside the app (DOR-1)', () => {
    expect(midTurnMessagesText([{ message: 'Use the staging key', note: 'From Slack' }])).toEndWith('\n\n(From Slack)\nUse the staging key')
    const text = midTurnMessagesText([{ message: 'first' }, { message: 'second', note: 'From Slack' }])
    expect(text).toContain('Message 1:\nfirst\n\nMessage 2:\n(From Slack)\nsecond')
  })

  it('is what Claude adds to the next tool call', async () => {
    const steers = new PendingSteers()
    steers.begin()
    steers.enqueue({ message: 'How much time will it take?' })
    const hook = steers.wrapHook(async () => ({ continue: true }))
    const result = await hook({ hook_event_name: 'PreToolUse' } as never, 'tool-1', { signal: new AbortController().signal } as never) as {
      hookSpecificOutput?: { additionalContext?: string }
    }
    expect(result.hookSpecificOutput?.additionalContext).toBe(midTurnMessagesText([{ message: 'How much time will it take?' }]))
  })
})
