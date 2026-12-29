/** QAL-1: what is asked or agreed in the agent's panel shows on the page whose chat it is, with one read for each thing. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import type { ChatState, ChatStore } from '../../agent/chat/store'
import { followPanel } from '../follow-panel'

type Shown = Pick<ChatState, 'chatId' | 'messages' | 'opening' | 'busy'>
const message = (id: string, role: 'person' | 'agent', status: AgentChatMessage['status'] = 'done', isApplied?: boolean) =>
  ({ id, role, status, text: '', proposals: isApplied === undefined ? [] : [{ id: `${id}:p`, ...(isApplied ? { applied: {} } : {}) }] }) as unknown as AgentChatMessage
const ASKED = [message('q1', 'person'), message('a1', 'agent')]

function scene(shown: Partial<Shown> = {}) {
  const own: Shown = { chatId: 'chat', messages: ASKED, opening: false, busy: false, ...shown }
  const panel = { chatId: 'chat', messages: ASKED as AgentChatMessage[] }
  const listeners = { own: new Set<() => void>(), panel: new Set<() => void>() }
  const opened: string[] = []
  const tell = (whose: 'own' | 'panel') => listeners[whose].forEach((one) => one())
  const on = (whose: 'own' | 'panel') => (listener: () => void) => (listeners[whose].add(listener), () => void listeners[whose].delete(listener))
  const store = { snapshot: () => own as ChatState, subscribe: on('own'), open: async (chatId: string | null) => void opened.push(chatId ?? '') } satisfies Pick<ChatStore, 'snapshot' | 'subscribe' | 'open'>
  const stop = followPanel(store, { messages: (chatId) => (chatId === panel.chatId ? panel.messages : null), subscribe: on('panel') })
  return {
    opened, stop, listeners,
    inPanel(messages: AgentChatMessage[]) { panel.messages = messages; tell('panel') },
    showsOther() { panel.chatId = 'other' },
    onPage(next: Partial<Shown>) { Object.assign(own, next); tell('own') },
  }
}

describe('the page follows its chat in the panel', () => {
  test('a question, its answer and a yes in the panel are each read once', () => {
    const { opened, inPanel, onPage } = scene()
    expect(opened).toEqual([])
    const asked = [...ASKED, message('q2', 'person'), message('a2', 'agent', 'streaming')]
    inPanel(asked)
    // each piece of the answer's text tells the panel's listeners again
    inPanel([...asked])
    inPanel([...asked])
    expect(opened).toEqual(['chat'])
    onPage({ messages: asked })
    const done = [...ASKED, message('q2', 'person'), message('a2', 'agent', 'done', false)]
    // the page reads this answer itself, as the panel does
    inPanel(done)
    expect(opened).toHaveLength(1)
    onPage({ messages: done })
    expect(opened).toHaveLength(1)
    inPanel([...ASKED, message('q2', 'person'), message('a2', 'agent', 'done', true)])
    expect(opened).toHaveLength(2)
  })
  test('what came while the page read or asked is read when it is through, and a read that failed is not repeated for ever', () => {
    for (const state of [{ opening: true }, { busy: true }]) {
      const { opened, inPanel, onPage } = scene(state)
      inPanel([...ASKED, message('q2', 'person')])
      expect(opened).toEqual([])
      onPage({ opening: false, busy: false })
      expect(opened).toEqual(['chat'])
      onPage({})
      onPage({})
      expect(opened).toEqual(['chat'])
    }
  })
  test('another chat in the panel, none on the page, and a page that is gone read nothing', () => {
    const other = scene()
    other.showsOther()
    other.inPanel([message('x', 'person')])
    expect(other.opened).toEqual([])
    const none = scene({ chatId: null, messages: [] })
    none.inPanel([message('x', 'person')])
    expect(none.opened).toEqual([])
    const gone = scene()
    gone.stop()
    expect([gone.listeners.own.size, gone.listeners.panel.size]).toEqual([0, 0])
    gone.inPanel([message('x', 'person')])
    expect(gone.opened).toEqual([])
  })
})
