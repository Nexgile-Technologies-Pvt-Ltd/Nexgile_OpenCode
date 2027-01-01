import { describe, expect, it } from 'bun:test'
import { groupMessagesByTurn } from '@nexgile/ui/chat/turn-utils'
import { handleUserMessage } from '../session'
import { handleTextComplete, handleTextDelta } from '../text'
import { timestampAtEnd } from '../../helpers'
import type { Message } from '../../../../shared/types'
import type { SessionState, UserMessageEvent } from '../../types'

function makeState(messages: any[]): SessionState {
  return {
    session: {
      id: 'session-1',
      messages,
      lastMessageAt: 0,
      isProcessing: true,
    } as any,
    streaming: null,
  }
}

function processingEvent(timestamp: number): UserMessageEvent {
  return {
    type: 'user_message',
    sessionId: 'session-1',
    message: {
      id: 'backend-follow-up',
      role: 'user',
      content: 'follow up',
      timestamp,
    },
    status: 'processing',
    optimisticMessageId: 'optimistic-follow-up',
  }
}

describe('handleUserMessage queued replay', () => {
  it('applies the canonical replay timestamp without replacing the optimistic id', () => {
    const state = makeState([
      {
        id: 'optimistic-follow-up',
        role: 'user',
        content: 'follow up',
        timestamp: 200,
        isPending: false,
        isQueued: true,
      },
    ])

    const next = handleUserMessage(state, processingEvent(300))
    const message = next.state.session.messages[0]

    expect(message.id).toBe('optimistic-follow-up')
    expect(message.timestamp).toBe(300)
    expect(message.isPending).toBe(false)
    expect(message.isQueued).toBe(false)
  })

  it('keeps the completed prior answer above the replayed message in live grouping', () => {
    const state = makeState([
      { id: 'initial-user', role: 'user', content: 'question', timestamp: 100 },
      {
        id: 'optimistic-follow-up',
        role: 'user',
        content: 'follow up',
        timestamp: 200,
        isQueued: true,
      },
      {
        id: 'prior-answer',
        role: 'assistant',
        content: 'complete answer',
        timestamp: 250,
      },
    ])

    const next = handleUserMessage(state, processingEvent(300))
    const turns = groupMessagesByTurn(next.state.session.messages)

    expect(turns.map(turn => turn.type)).toEqual(['user', 'assistant', 'user'])
    const assistantTurn = turns[1]
    expect(assistantTurn?.type).toBe('assistant')
    if (assistantTurn?.type === 'assistant') {
      expect(assistantTurn.response?.text).toBe('complete answer')
    }
  })

  it('keeps the chat working while a message waits in the queue', () => {
    // A reply, a file or a skill sent mid-turn waits for the running turn: Stop must stay
    const result = handleUserMessage(makeState([
      { id: 'u1', role: 'user', content: 'first', timestamp: 1 },
      { id: 'optimistic-follow-up', role: 'user', content: 'follow up', timestamp: 2, isPending: true, isQueued: true },
    ]), { ...processingEvent(2), status: 'queued' })
    expect(result.state.session.isProcessing).toBe(true)
    expect(result.state.session.messages.at(-1)?.isQueued).toBe(true)
  })

  it('ignores a late queued event after the message is already processing', () => {
    const state = makeState([
      {
        id: 'optimistic-follow-up',
        role: 'user',
        content: 'follow up',
        timestamp: 300,
        isQueued: false,
      },
    ])
    const lateQueuedEvent: UserMessageEvent = {
      ...processingEvent(200),
      status: 'queued',
    }

    const next = handleUserMessage(state, lateQueuedEvent)

    expect(next.state).toBe(state)
    expect(next.state.session.messages[0]?.timestamp).toBe(300)
    expect(next.state.session.messages[0]?.isQueued).toBe(false)
  })
})

// A person's computer and the workspace's machine have a clock each. The chat is sorted by its messages' times.
describe('a computer whose clock differs from the server\'s', () => {
  const MINUTES = 60_000
  const typesOf = (messages: Message[]) => groupMessagesByTurn(messages).map(turn => turn.type)
  const accepted = (timestamp: number): UserMessageEvent => ({ ...processingEvent(timestamp), status: 'accepted' })

  it('shows the answer below its question when the clock is ahead', () => {
    const server = 1_000_000
    const sent = makeState([
      { id: 'u1', role: 'user', content: 'question', timestamp: server - 5000 },
      { id: 'a1', role: 'assistant', content: 'answer', timestamp: server - 1000 },
      { id: 'optimistic-follow-up', role: 'user', content: 'follow up', timestamp: server + 3 * MINUTES, seenAt: server + 3 * MINUTES, isPending: true, isQueued: false },
    ])
    const { state } = handleUserMessage(sent, accepted(server))
    expect(state.session.messages.at(-1)).toMatchObject({ id: 'optimistic-follow-up', timestamp: server, isPending: false })
    // What counts the seconds of the turn keeps this page's own time
    expect(state.session.messages.at(-1)?.seenAt).toBe(server + 3 * MINUTES)
    const answered = handleTextComplete(state, { type: 'text_complete', sessionId: 'session-1', text: 'complete answer', turnId: 't2', timestamp: server + 2000 })
    expect(typesOf(answered.session.messages)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  it('shows a reply that streams below everything the chat holds when the clock is behind', () => {
    const ahead = Date.now() + 3 * MINUTES
    const { state } = handleUserMessage(makeState([
      { id: 'u1', role: 'user', content: 'question', timestamp: ahead - 5000 },
      { id: 'a1', role: 'assistant', content: 'answer', timestamp: ahead - 1000 },
      { id: 'optimistic-follow-up', role: 'user', content: 'follow up', timestamp: ahead, isPending: true, isQueued: false },
    ]), accepted(ahead))
    const streaming = handleTextDelta(state, { type: 'text_delta', sessionId: 'session-1', delta: 'comp', turnId: 't2' })
    expect(typesOf(streaming.session.messages)).toEqual(['user', 'assistant', 'user', 'assistant'])
    // Its first words are held back a moment: by this page's own time, not for the minutes between the clocks
    const reply = { ...streaming.session.messages.at(-1)!, isPending: false }
    expect(reply.seenAt).toBeLessThanOrEqual(Date.now())
    const turn = groupMessagesByTurn([reply])[0]
    expect(turn?.type === 'assistant' ? turn.response?.streamStartTime : 'no reply').toBe(reply.seenAt!)
  })

  it('puts a message of this page after the newest one, whatever this computer\'s clock says', () => {
    expect(timestampAtEnd([], 100)).toBe(100)
    expect(timestampAtEnd([{ id: 'a', role: 'user', content: '', timestamp: 500 }, { id: 'b', role: 'user', content: '', timestamp: 300 }], 100)).toBe(501)
    expect(timestampAtEnd([{ id: 'a', role: 'user', content: '', timestamp: 500 }], 900)).toBe(900)
  })
})

describe('two people who send in the same moment', () => {
  it('shows the message that waits as waiting, below the one that got there first', () => {
    // This page saw an idle chat when it sent: its message was not marked as waiting
    let { state } = handleUserMessage(makeState([
      { id: 'optimistic-follow-up', role: 'user', content: 'follow up', timestamp: 100, isPending: true, isQueued: false },
    ]), { type: 'user_message', sessionId: 'session-1', status: 'accepted', message: { id: 'theirs', role: 'user', content: 'first', timestamp: 101 }, optimisticMessageId: 'made-on-another-page' })
    state = handleUserMessage(state, { ...processingEvent(102), status: 'queued' }).state
    expect(state.session.messages.map(message => [message.id, message.isQueued])).toEqual([['theirs', false], ['optimistic-follow-up', true]])
    expect(groupMessagesByTurn(state.session.messages).map(turn => turn.type === 'user' && turn.message.id)).toEqual(['theirs', 'optimistic-follow-up'])
    // Its turn comes
    state = handleUserMessage(state, processingEvent(500)).state
    expect(state.session.messages.at(-1)).toMatchObject({ isQueued: false, timestamp: 500 })
  })
  it('shows both messages when they sent the same words', () => {
    const mine = { id: 'optimistic-follow-up', role: 'user', content: 'follow up', timestamp: 100, isPending: true, isQueued: false }
    const theirs: UserMessageEvent = { type: 'user_message', sessionId: 'session-1', status: 'accepted', message: { id: 'theirs', role: 'user', content: 'follow up', timestamp: 101 }, optimisticMessageId: 'made-on-another-page' }
    let { state } = handleUserMessage(makeState([mine]), theirs)
    state = handleUserMessage(state, { ...processingEvent(102), status: 'queued' }).state
    expect(state.session.messages.map(message => [message.id, message.serverId])).toEqual([['theirs', undefined], ['optimistic-follow-up', 'backend-follow-up']])
    // A later event that names the server's message alone finds the bubble of this page
    state = handleUserMessage(state, { ...processingEvent(500), optimisticMessageId: undefined }).state
    expect(state.session.messages).toHaveLength(2)
    // A message that no page named is still recognised by its words
    expect(handleUserMessage(makeState([mine]), { ...theirs, optimisticMessageId: undefined }).state.session.messages).toHaveLength(1)
  })
})

describe('a message under the rules of the organisation (CTL-13)', () => {
  const typed = { id: 'optimistic-follow-up', role: 'user', content: 'mail anna@example.test', timestamp: 200, isPending: true, badges: [{ start: 5, end: 22 }] }
  const event = (more: object): UserMessageEvent => ({ ...processingEvent(300), message: { id: 'b', role: 'user', content: 'mail [email 1 kfzqt]', timestamp: 300, ...more } })

  it('stands in the chat as the server keeps it, and once more as it went on', () => {
    const hid = handleUserMessage(makeState([typed]), event({ underRules: { did: 'asks', rules: ['Mail'] } })).state
    expect(hid.session.messages).toHaveLength(1)
    expect(hid.session.messages[0]).toMatchObject({ id: 'optimistic-follow-up', content: 'mail [email 1 kfzqt]', badges: undefined, underRules: { did: 'asks' } })
    const through = handleUserMessage(hid, event({ content: 'mail anna@example.test', underRules: { did: 'let_through', rules: ['Mail'] } })).state
    expect(through.session.messages[0]).toMatchObject({ content: 'mail anna@example.test', underRules: { did: 'let_through' } })
  })

  it('any other message stays as this page has it', () => {
    expect(handleUserMessage(makeState([typed]), event({})).state.session.messages[0]).toMatchObject({ content: typed.content, badges: typed.badges })
  })
})
