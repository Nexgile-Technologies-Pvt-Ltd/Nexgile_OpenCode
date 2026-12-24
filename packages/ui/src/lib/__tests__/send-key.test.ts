import { describe, expect, it } from 'bun:test'
import { sendsMessage } from '../send-key'

const press = (over: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; isComposing?: boolean; key?: string } = {}) => ({
  key: over.key ?? 'Enter', shiftKey: !!over.shiftKey, ctrlKey: !!over.ctrlKey, metaKey: !!over.metaKey, nativeEvent: { isComposing: !!over.isComposing },
})

describe('sendsMessage (Settings > Input > Send message with)', () => {
  it('Enter: Enter sends and Shift+Enter starts a line; Ctrl or ⌘ with it sends as well', () => {
    expect(sendsMessage(press())).toBe(true)
    expect(sendsMessage(press({ shiftKey: true }), 'enter')).toBe(false)
    expect(sendsMessage(press({ ctrlKey: true }), 'enter')).toBe(true)
  })

  it('Ctrl/⌘+Enter: Enter alone starts a line', () => {
    expect(sendsMessage(press(), 'cmd-enter')).toBe(false)
    expect(sendsMessage(press({ shiftKey: true }), 'cmd-enter')).toBe(false)
    expect(sendsMessage(press({ ctrlKey: true }), 'cmd-enter')).toBe(true)
    expect(sendsMessage(press({ metaKey: true }), 'cmd-enter')).toBe(true)
  })

  it('never sends while an input method composes, nor on another key', () => {
    expect(sendsMessage(press({ isComposing: true }))).toBe(false)
    expect(sendsMessage(press({ key: 'a', ctrlKey: true }), 'cmd-enter')).toBe(false)
  })
})
