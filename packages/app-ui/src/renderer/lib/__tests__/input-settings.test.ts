import { describe, expect, it } from 'bun:test'
import type { InputSettings } from '@nexgile/shared/protocol'
import { subscribeInputSettings } from '../input-settings'

function fixture() {
  let push: (value: InputSettings) => void = () => {}
  let finish!: (value: boolean) => void
  let unsubscribed = false
  const values: InputSettings[] = []
  const stop = subscribeInputSettings({
    getAutoCapitalisation: () => new Promise(resolve => { finish = resolve }),
    getSpellCheck: async () => false,
    getSendMessageKey: async () => 'enter',
    getPromptHints: async () => true,
    onInputSettingsChanged: callback => { push = callback; return () => { unsubscribed = true } },
  }, value => values.push(value))
  return { values, stop, push: (value: InputSettings) => push(value), finish: () => finish(false), unsubscribed: () => unsubscribed }
}

const changed: InputSettings = { autoCapitalisation: true, spellCheck: true, sendMessageKey: 'cmd-enter', promptHints: false }
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

describe('live input preferences', () => {
  it('loads preferences then applies changes without remounting', async () => {
    const f = fixture()
    f.finish(); await settle()
    expect(f.values).toEqual([{ autoCapitalisation: false, spellCheck: false, sendMessageKey: 'enter', promptHints: true }])
    f.push(changed)
    expect(f.values.at(-1)).toEqual(changed)
    f.stop()
    expect(f.unsubscribed()).toBe(true)
  })
  it('does not overwrite a live change with a late initial response', async () => {
    const f = fixture()
    f.push(changed); f.finish(); await settle()
    expect(f.values).toEqual([changed])
    f.stop()
  })
  it('ignores pending reads and events after unmount', async () => {
    const f = fixture()
    f.stop(); f.push(changed); f.finish(); await settle()
    expect(f.values).toEqual([])
  })
})
