import { describe, expect, it } from 'bun:test'
import { windowsVisibleTo } from './browser-window-scope'

describe('windowsVisibleTo (RUN-06)', () => {
  const windows = [
    { id: 'a', ownerSessionId: 'chat-1', boundSessionId: 'chat-1' },
    { id: 'b', ownerSessionId: 'chat-2', boundSessionId: null },
    { id: 'c', ownerSessionId: 'chat-2', boundSessionId: 'chat-1' },
    { id: 'd', ownerSessionId: null, boundSessionId: null },
  ]

  it('lists every browser on the desktop', () => {
    expect(windowsVisibleTo(windows, 'chat-1', undefined).map(w => w.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(windowsVisibleTo(windows, 'chat-1', false).map(w => w.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('lists only the chat\'s own on a chat-scoped manager, never another chat\'s unbound one', () => {
    expect(windowsVisibleTo(windows, 'chat-1', true).map(w => w.id)).toEqual(['a', 'c'])
    expect(windowsVisibleTo(windows, 'chat-2', true).map(w => w.id)).toEqual(['b', 'c'])
    expect(windowsVisibleTo(windows, 'chat-3', true)).toEqual([])
  })
})
