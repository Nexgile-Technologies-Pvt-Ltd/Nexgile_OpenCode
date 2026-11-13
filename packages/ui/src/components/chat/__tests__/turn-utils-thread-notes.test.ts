/**
 * A thread's chat: what the coordinator, another thread or the app tells the thread is for the
 * thread's model and is not drawn at all; a hidden brief with `shownAs` is drawn as the person's
 * own words (the first thread started for their message).
 */
import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core'
import { groupMessagesByTurn } from '../turn-utils'

describe('groupMessagesByTurn in a thread\'s chat', () => {
  it('draws no bubble for the coordinator\'s, a thread\'s or the app\'s words', () => {
    const messages: Message[] = [
      { id: 'u1', role: 'user', content: 'Build the frontend', timestamp: 1 },
      { id: 'a1', role: 'assistant', content: 'Started.', timestamp: 2, turnId: 't1' },
      { id: 'c1', role: 'user', content: 'A message from the project\'s coordinator: <thread_message>…</thread_message>', timestamp: 3, sender: 'coordinator' },
      { id: 'th1', role: 'user', content: 'A message from thread "Backend": the API is ready.', timestamp: 4, sender: 'thread' },
      { id: 'r1', role: 'user', content: 'Your "Done when" checklist still shows no line started or met.', timestamp: 5, sender: 'app' },
      { id: 'a2', role: 'assistant', content: 'Done.', timestamp: 6, turnId: 't2' },
    ]
    const turns = groupMessagesByTurn(messages)
    const users = turns.filter(turn => turn.type === 'user').map(turn => turn.type === 'user' && turn.message.id)
    expect(users).toEqual(['u1'])
    expect(JSON.stringify(turns)).not.toContain('coordinator: <thread_message>')
    expect(JSON.stringify(turns)).not.toContain('Done when')
  })

  it('draws a hidden brief with shownAs as the person\'s words, and other hidden messages not at all', () => {
    const messages: Message[] = [
      { id: 'b1', role: 'user', content: 'You are a thread of the project…\n<person_message>Make a calculator</person_message>', timestamp: 1, hidden: true, shownAs: 'Make a calculator' },
      { id: 'a1', role: 'assistant', content: 'On it.', timestamp: 2, turnId: 't1' },
      { id: 'h1', role: 'user', content: 'retry', timestamp: 3, hidden: true },
    ]
    const turns = groupMessagesByTurn(messages)
    const users = turns.flatMap(turn => turn.type === 'user' ? [turn.message] : [])
    expect(users.map(m => [m.id, m.content])).toEqual([['b1', 'Make a calculator']])
    expect(JSON.stringify(turns)).not.toContain('You are a thread')
  })

  it('a hidden brief without shownAs (the other threads) shows nothing', () => {
    const turns = groupMessagesByTurn([{ id: 'b1', role: 'user', content: 'brief', timestamp: 1, hidden: true }])
    expect(turns.filter(turn => turn.type === 'user')).toEqual([])
  })
})
