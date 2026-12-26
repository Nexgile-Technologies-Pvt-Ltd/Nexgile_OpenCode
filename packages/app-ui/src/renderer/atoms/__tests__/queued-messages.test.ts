import { describe, expect, it } from 'bun:test'
import { changedQueues, draftWithQueued, enqueueMessage, takeAllQueuedText, takeQueuedMessage, withoutQueuedMessage, type QueuedMessage } from '../queued-messages'

const item = (id: string, text: string): QueuedMessage => ({ id, text })

// Ctrl+Enter while the agent works queues a message for after the turn, as in Claude Code
describe('queued messages', () => {
  it('sends them oldest first, one per completed turn, per chat', () => {
    let state = enqueueMessage({}, 's1', item('a', 'first'))
    state = enqueueMessage(state, 's1', item('b', 'second'))
    state = enqueueMessage(state, 's2', item('c', 'other chat'))
    const first = takeQueuedMessage(state, 's1')
    expect(first.message?.text).toBe('first')
    const second = takeQueuedMessage(first.state, 's1')
    expect(second.message?.text).toBe('second')
    expect(takeQueuedMessage(second.state, 's1').message).toBeUndefined()
    expect(second.state.s2?.map(m => m.text)).toEqual(['other chat'])
  })

  it('removes one by id (Remove, Edit, Send now)', () => {
    const state = enqueueMessage(enqueueMessage({}, 's1', item('a', 'one')), 's1', item('b', 'two'))
    expect(withoutQueuedMessage(state, 's1', 'a').s1?.map(m => m.id)).toEqual(['b'])
    expect(withoutQueuedMessage(withoutQueuedMessage(state, 's1', 'a'), 's1', 'b').s1).toBeUndefined()
    expect(withoutQueuedMessage(state, 's1', 'nope')).toBe(state)
  })

  it('puts them all back in the box on Stop', () => {
    const state = enqueueMessage(enqueueMessage({}, 's1', item('a', 'one')), 's1', { id: 'b', text: 'two', attachments: [{ name: 'x.png' } as never] })
    const taken = takeAllQueuedText(state, 's1')
    expect(taken.text).toBe('one\n\ntwo')
    expect(taken.attachments).toHaveLength(1)
    expect(taken.state.s1).toBeUndefined()
    expect(takeAllQueuedText({}, 's1').text).toBe('')
  })
})

describe('queued replies', () => {
  const reply = (messageId: string) => ({ messageId, role: 'assistant' as const, text: 'quoted' })

  it('a queued message keeps the message it replies to until it is sent', () => {
    const state = enqueueMessage({}, 's1', { id: 'a', text: 'yes, that one', replyTo: reply('m1') })
    expect(takeQueuedMessage(state, 's1').message?.replyTo).toEqual(reply('m1'))
  })

  it('Stop puts the first queued reply back in the box with the words', () => {
    let state = enqueueMessage({}, 's1', item('a', 'first'))
    state = enqueueMessage(state, 's1', { id: 'b', text: 'second', replyTo: reply('m2') })
    state = enqueueMessage(state, 's1', { id: 'c', text: 'third', replyTo: reply('m3') })
    const taken = takeAllQueuedText(state, 's1')
    expect(taken.text).toBe('first\n\nsecond\n\nthird')
    expect(taken.replyTo).toEqual(reply('m2'))
    expect(takeAllQueuedText(enqueueMessage({}, 's1', item('a', 'x')), 's1').replyTo).toBeUndefined()
  })
})

// The queue lives in the page: a reload or a closed tab lost what the person had written
describe('the kept draft of a chat with queued messages', () => {
  const pasted = (name: string) => ({ name, path: name, type: 'text' as const, mimeType: 'text/plain', size: 2, text: 'hi' })

  it('holds them after what the box holds, as a Stop puts them back', () => {
    const queue = [item('a', 'one'), { ...item('b', 'two'), attachments: [pasted('b.txt')] }]
    expect(draftWithQueued({ text: 'half a sentence ', attachments: [{ path: '/x/a.txt', name: 'a.txt' }] }, queue)).toEqual({
      text: 'half a sentence\n\none\n\ntwo',
      attachments: [{ path: '/x/a.txt', name: 'a.txt' }, { path: 'b.txt', name: 'b.txt', content: { type: 'text', mimeType: 'text/plain', size: 2, text: 'hi' } }],
    })
    expect(draftWithQueued(undefined, [item('a', 'one')])).toEqual({ text: 'one' })
  })

  it('is what the box holds once they are sent', () => {
    expect(draftWithQueued({ text: 'next' }, undefined)).toEqual({ text: 'next' })
    expect(draftWithQueued(undefined, [])).toEqual({ text: '' })
  })

  it('is written again for the chats whose queue changed, and only for them', () => {
    const before = enqueueMessage(enqueueMessage({}, 's1', item('a', 'one')), 's2', item('b', 'two'))
    expect(changedQueues(before, withoutQueuedMessage(before, 's1', 'a'))).toEqual(['s1'])
    expect(changedQueues(before, enqueueMessage(before, 's3', item('c', 'three')))).toEqual(['s3'])
    expect(changedQueues(before, before)).toEqual([])
  })
})
