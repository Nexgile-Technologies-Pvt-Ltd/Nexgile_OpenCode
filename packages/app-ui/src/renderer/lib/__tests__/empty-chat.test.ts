import { describe, expect, it } from 'bun:test'
import { awaitDictation, awaitsDictation, chatsMadeHere, discardsWhenLeft, holdsDraft } from '../empty-chat'

describe('leaving an empty chat', () => {
  const createdHere = new Set(['mine'])

  it('deletes only the window\'s own chat where several people share the workspace', () => {
    expect(discardsWhenLeft('mine', { shared: true, createdHere })).toBe(true)
    expect(discardsWhenLeft('of-a-colleague', { shared: true, createdHere })).toBe(false)
  })

  it('deletes every empty chat on the desktop, also one from before the last start', () => {
    expect(discardsWhenLeft('from-yesterday', { shared: false, createdHere })).toBe(true)
  })

  it('still knows its own chats after the page was loaded again, and only those of this tab', () => {
    const tab = new Map<string, string>()
    const storage = () => ({ getItem: (key: string) => tab.get(key) ?? null, setItem: (key: string, value: string) => void tab.set(key, value) })
    chatsMadeHere(storage).add('mine')
    const again = chatsMadeHere(storage)
    expect(discardsWhenLeft('mine', { shared: true, createdHere: again })).toBe(true)
    expect(discardsWhenLeft('of-a-colleague', { shared: true, createdHere: again })).toBe(false)
    again.add('second')
    expect(['mine', 'second'].map(id => chatsMadeHere(storage).has(id))).toEqual([true, true])
    const otherTab = chatsMadeHere(() => ({ getItem: () => null, setItem: () => {} }))
    expect(otherTab.has('mine')).toBe(false)
  })

  it('remembers the newest 200 chats', () => {
    let kept = ''
    const storage = () => ({ getItem: () => kept || null, setItem: (_: string, value: string) => { kept = value } })
    const made = chatsMadeHere(storage)
    for (let n = 0; n < 201; n++) made.add(`chat-${n}`)
    expect(chatsMadeHere(storage).has('chat-0')).toBe(false)
    expect(chatsMadeHere(storage).has('chat-1')).toBe(true)
    expect(chatsMadeHere(storage).has('chat-200')).toBe(true)
  })

  it('knows its chats until the next load where the browser refuses the storage, and reads nothing from broken entries', () => {
    const refused = chatsMadeHere(() => { throw new Error('refused') })
    refused.add('mine')
    expect(refused.has('mine')).toBe(true)
    for (const kept of ['{', '"mine"', '[1, null]']) {
      const made = chatsMadeHere(() => ({ getItem: () => kept, setItem: () => {} }))
      expect(made.has('mine')).toBe(false)
    }
  })

  it('keeps a chat whose box holds words, or only files', () => {
    expect(holdsDraft('  \n', [])).toBe(false)
    expect(holdsDraft('hello', [])).toBe(true)
    expect(holdsDraft('', [{ name: 'prices.csv' }])).toBe(true)
  })

  it('keeps a chat whose dictated words are still being transcribed, until the last of them are there', () => {
    const first = awaitDictation('dictated')
    const second = awaitDictation('dictated')
    expect(awaitsDictation('dictated')).toBe(true)
    expect(awaitsDictation('another')).toBe(false)
    first()
    first()
    expect(awaitsDictation('dictated')).toBe(true)
    second()
    expect(awaitsDictation('dictated')).toBe(false)
  })
})
