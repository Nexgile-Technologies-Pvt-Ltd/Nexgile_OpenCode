/**
 * A step that waits for a yes at the person's own computer (CLI-7): the chat says so as long as it waits, and the step stays a step under way. Afterwards, and after a
 * reload, nothing says that something waits.
 */
import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core'
import { groupMessagesByTurn, waitsAtComputer, type AssistantTurn } from '../turn-utils'

const user = { id: 'u1', role: 'user', content: 'count them', timestamp: 1 } as Message
const run = (more: Partial<Message> = {}) => ({ id: 't1', role: 'tool', content: '', timestamp: 2, toolName: 'mcp__session__computer_run', toolUseId: 'tu1', toolStatus: 'executing', ...more }) as Message
const waits = { id: 'w1', role: 'info', infoLevel: 'info', content: 'A command waits for a yes at the computer “desk”', timestamp: 3, statusType: 'computer_waits' } as Message
const reply = { id: 'a1', role: 'assistant', content: 'Four.', timestamp: 4, isIntermediate: false } as Message
const only = (messages: Message[], options = {}): AssistantTurn => {
  const turns = groupMessagesByTurn(messages, options)
  expect(turns.map(({ type }) => type)).toEqual(['user', 'assistant'])
  return turns[1] as AssistantTurn
}

describe('a step that waits at the own computer', () => {
  it('stays under way, and the turn has the words', () => {
    const { activities } = only([user, run(), waits], { isSessionProcessing: true })
    expect(activities.map(({ type, status }) => [type, status])).toEqual([['tool', 'running'], ['status', 'running']])
    expect(waitsAtComputer(activities)).toBe(waits.content)
  })

  it('after the yes the step goes on, and nothing waits any more; another one still does', () => {
    const answered = { ...waits, id: 'w2', content: 'Answered at the computer “desk”', timestamp: 5, statusType: 'computer_answered' } as Message
    expect(only([user, run(), waits, answered], { isSessionProcessing: true }).activities.map(({ type, status }) => [type, status])).toEqual([['tool', 'running']])
    const two = only([user, run(), run({ id: 't2', toolUseId: 'tu2' }), waits, { ...waits, id: 'w3', timestamp: 4 }, answered], { isSessionProcessing: true })
    expect(two.activities.map(({ id }) => id)).toEqual(['t1', 't2', 'w3'])
  })

  it('after the answer nothing waits any more, and the turn is one with its reply', () => {
    for (const ended of [run({ toolStatus: 'completed', toolResult: 'It ended with 0.' }), run({ toolStatus: 'error', toolResult: 'The person said no at the computer.', isError: true })]) {
      const turn = only([user, ended, waits, reply])
      expect([turn.activities.map(({ type }) => type), waitsAtComputer(turn.activities), turn.response?.text]).toEqual([['tool'], undefined, 'Four.'])
    }
  })

  it('a chat that was stopped meanwhile does not wait', () => {
    const turns = groupMessagesByTurn([user, run(), waits, { id: 'i1', role: 'info', content: 'Stopped', timestamp: 4 } as Message])
    const { activities } = turns[1] as AssistantTurn
    expect([activities.map(({ type, status }) => [type, status]), waitsAtComputer(activities)]).toEqual([[['tool', 'error']], undefined])
  })

  it('without the step it belongs to it is not shown', () => {
    expect(groupMessagesByTurn([user, waits, reply]).map(({ type }) => type)).toEqual(['user', 'assistant'])
    expect(only([user, run({ toolName: 'Bash' }), waits]).activities.map(({ type }) => type)).toEqual(['tool'])
  })
})
