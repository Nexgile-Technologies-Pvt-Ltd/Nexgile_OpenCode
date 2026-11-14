import { describe, expect, it } from 'bun:test'
import { enqueueMessage, takeAllQueuedText, takeQueuedMessage, withoutQueuedMessage, type QueuedMessage } from '../queued-messages'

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
