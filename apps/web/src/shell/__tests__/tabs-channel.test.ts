import { afterEach, expect, test } from 'bun:test'
import { tabsChannel } from '../tabs-channel'

const before = { window: globalThis.window, channel: globalThis.BroadcastChannel }
afterEach(() => { Object.assign(globalThis, { window: before.window, BroadcastChannel: before.channel }) })

test('a browser that refuses, or knows no words between tabs, gives none, and nothing breaks', () => {
  Object.assign(globalThis, { window: {} })
  const channel = tabsChannel('nexgile.test')
  expect(channel?.name).toBe('nexgile.test')
  channel?.close()
  Object.assign(globalThis, { BroadcastChannel: class { constructor() { throw new DOMException('The operation is insecure.', 'SecurityError') } } })
  expect(tabsChannel('nexgile.test')).toBeNull()
  Object.assign(globalThis, { BroadcastChannel: undefined })
  expect(tabsChannel('nexgile.test')).toBeNull()
})
